import * as THREE from 'three'
import { measureActorBounds, type LoadedActor } from './RigLoader'
import type { ShotDiagnostic, ShotSizePreset, ShotSpec, StandardBoneName } from './types'

const ASPECT_SIZES: Record<NonNullable<ShotSpec['aspect']>, [number, number]> = {
  '16:9': [1280, 720],
  '3:4': [960, 1280],
  '4:3': [1280, 960],
  '9:16': [720, 1280],
  '1:1': [1024, 1024],
  '21:9': [1344, 576],
}

const SHOT_VERTICAL_SPAN_RATIO: Record<ShotSizePreset, number> = {
  ews: 2.5,
  ws: 1.28,
  mls: 0.92,
  ms: 0.64,
  mcu: 0.42,
  cu: 0.26,
  ecu: 0.16,
}

export function resolveShotDimensions(shot: ShotSpec): { width: number; height: number } {
  if (shot.width && shot.height) {
    return { width: Math.round(shot.width), height: Math.round(shot.height) }
  }
  const [w, h] = ASPECT_SIZES[shot.aspect || '16:9'] || [1280, 720]
  return { width: w, height: h }
}

/**
 * Configure a Three.js PerspectiveCamera from either explicit world coordinates or semantic framing,
 * using true 35mm full-frame sensor focal length (`mm`).
 */
export function setupShotCamera(
  shot: ShotSpec,
  actors: Map<string, LoadedActor>
): {
  camera: THREE.PerspectiveCamera
  width: number
  height: number
  focalMm: number
  lookAtPos: THREE.Vector3
} {
  const { width, height } = resolveShotDimensions(shot)
  const focalMm = shot.focal_mm ?? 50

  const camera = new THREE.PerspectiveCamera(45, width / height, 2, 15000)
  camera.filmGauge = 35
  camera.setFocalLength(focalMm)
  camera.updateProjectionMatrix()

  const lookAtPos = new THREE.Vector3(0, 100, 0)

  if (shot.position_cm && shot.look_at_cm) {
    camera.position.set(shot.position_cm[0], shot.position_cm[1], shot.position_cm[2])
    lookAtPos.set(shot.look_at_cm[0], shot.look_at_cm[1], shot.look_at_cm[2])
  } else {
    const framing = shot.framing || {}
    const actorList = Array.from(actors.values())
    const primary =
      (framing.target_actor_id ? actors.get(framing.target_actor_id) : undefined) || actorList[0]

    const shotSize: ShotSizePreset = framing.shot_size || 'ws'
    let verticalSpanCm = 180

    if (framing.include_actors && framing.include_actors.length > 1) {
      const groupBox = new THREE.Box3()
      for (const id of framing.include_actors) {
        const a = actors.get(id)
        if (a) groupBox.union(measureActorBounds(a.modelRoot, a.bones))
      }
      if (!groupBox.isEmpty()) {
        groupBox.getCenter(lookAtPos)
        const sz = new THREE.Vector3()
        groupBox.getSize(sz)
        const aspect = width / height
        verticalSpanCm = Math.max(sz.y * 1.24, (Math.hypot(sz.x, sz.z) / Math.max(aspect, 0.5)) * 1.25, 60)
      }
    } else if (primary) {
      const hCm = primary.heightCm
      verticalSpanCm = hCm * SHOT_VERTICAL_SPAN_RATIO[shotSize]

      if (framing.target_bone) {
        const b =
          primary.bones.get(framing.target_bone as StandardBoneName) ||
          primary.rawBones.get(framing.target_bone.toLowerCase())
        if (b) {
          b.getWorldPosition(lookAtPos)
        }
      } else {
        const bounds = measureActorBounds(primary.modelRoot, primary.bones)
        const headBone = primary.bones.get('Head')
        const chestBone = primary.bones.get('Spine2') || primary.bones.get('Spine1') || primary.bones.get('Spine')
        const hipsBone = primary.bones.get('Hips')

        if (shotSize === 'ecu' || shotSize === 'cu') {
          if (headBone) headBone.getWorldPosition(lookAtPos)
          else lookAtPos.set(primary.root.position.x, bounds.max.y - hCm * 0.1, primary.root.position.z)
        } else if (shotSize === 'mcu' || shotSize === 'ms') {
          if (chestBone && headBone) {
            const p1 = new THREE.Vector3()
            const p2 = new THREE.Vector3()
            chestBone.getWorldPosition(p1)
            headBone.getWorldPosition(p2)
            lookAtPos.lerpVectors(p1, p2, shotSize === 'mcu' ? 0.55 : 0.25)
          } else {
            lookAtPos.set(primary.root.position.x, bounds.min.y + hCm * 0.72, primary.root.position.z)
          }
        } else if (shotSize === 'mls') {
          if (hipsBone && chestBone) {
            const p1 = new THREE.Vector3()
            const p2 = new THREE.Vector3()
            hipsBone.getWorldPosition(p1)
            chestBone.getWorldPosition(p2)
            lookAtPos.lerpVectors(p1, p2, 0.35)
          } else {
            lookAtPos.set(primary.root.position.x, bounds.min.y + hCm * 0.58, primary.root.position.z)
          }
        } else {
          // ws / ews: center vertically on full posed character bounds so head & feet both fit!
          bounds.getCenter(lookAtPos)
          verticalSpanCm = Math.max(verticalSpanCm, (bounds.max.y - bounds.min.y) * 1.22)
        }
      }
    }

    const vFovRad = THREE.MathUtils.degToRad(camera.getEffectiveFOV())
    const distScale = framing.distance_scale ?? 1.0
    const distCm = (verticalSpanCm * 0.5) / Math.max(Math.tan(vFovRad * 0.5), 0.05) * distScale

    const azRad = THREE.MathUtils.degToRad(framing.azimuth_deg ?? 0)
    const elRad = THREE.MathUtils.degToRad(framing.elevation_deg ?? 4)

    const offset = new THREE.Vector3(
      Math.sin(azRad) * Math.cos(elRad) * distCm,
      Math.sin(elRad) * distCm,
      Math.cos(azRad) * Math.cos(elRad) * distCm
    )
    camera.position.copy(lookAtPos).add(offset)

    // Rule-of-thirds horizontal shift
    if (framing.composition === 'thirds_left' || framing.composition === 'thirds_right') {
      const forward = lookAtPos.clone().sub(camera.position).normalize()
      const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize()
      const hSpan = verticalSpanCm * (width / height)
      // To place subject on left third, shift lookAt slightly right (+right); right third -> shift left (-right)
      const sign = framing.composition === 'thirds_left' ? 1 : -1
      lookAtPos.add(right.multiplyScalar(sign * hSpan * 0.16))
    }
  }

  camera.up.set(0, 1, 0)
  camera.lookAt(lookAtPos)

  if (shot.dutch_deg) {
    camera.rotateZ(THREE.MathUtils.degToRad(shot.dutch_deg))
  }
  camera.updateMatrixWorld(true)

  return { camera, width, height, focalMm, lookAtPos }
}

export function evaluateShotDiagnostics(
  shot: ShotSpec,
  camera: THREE.PerspectiveCamera,
  focalMm: number,
  lookAtPos: THREE.Vector3,
  actors: Map<string, LoadedActor>,
  prevCameraSideSign: { value: number | null }
): ShotDiagnostic {
  const actorsInFrame: string[] = []
  const headClippedActors: string[] = []
  const outOfFrameActors: string[] = []
  const groundGapsCm: Record<string, number> = {}

  const actorArray = Array.from(actors.values())
  const shotSize = shot.framing?.shot_size

  for (const actor of actorArray) {
    const bounds = measureActorBounds(actor.modelRoot, actor.bones)
    groundGapsCm[actor.id] = Number(bounds.min.y.toFixed(2))

    const center = new THREE.Vector3()
    bounds.getCenter(center)
    const ndcCenter = center.clone().project(camera)

    const headBone = actor.bones.get('Head')
    const headPos = new THREE.Vector3()
    if (headBone) {
      headBone.getWorldPosition(headPos)
    } else {
      headPos.set(center.x, bounds.max.y - actor.heightCm * 0.08, center.z)
    }
    const headTopPos = headPos.clone().add(new THREE.Vector3(0, actor.heightCm * 0.075, 0))
    const ndcHead = headPos.clone().project(camera)
    const ndcHeadTop = headTopPos.project(camera)

    let anyVisible =
      (Math.abs(ndcCenter.x) <= 1.05 && Math.abs(ndcCenter.y) <= 1.05 && ndcCenter.z > 0 && ndcCenter.z < 1) ||
      (Math.abs(ndcHead.x) <= 1.05 && Math.abs(ndcHead.y) <= 1.05 && ndcHead.z > 0 && ndcHead.z < 1)

    if (!anyVisible) {
      const bonePos = new THREE.Vector3()
      for (const b of actor.bones.values()) {
        b.getWorldPosition(bonePos)
        bonePos.project(camera)
        if (Math.abs(bonePos.x) <= 1.02 && Math.abs(bonePos.y) <= 1.02 && bonePos.z > 0 && bonePos.z < 1) {
          anyVisible = true
          break
        }
      }
    }

    if (anyVisible) {
      actorsInFrame.push(actor.id)
      // Check unintentional head top clipping (ignore if intentional ECU on non-head bone like hand/foot!)
      const targetingNonHeadBone =
        shot.framing?.target_bone &&
        !['head', 'neck'].includes(shot.framing.target_bone.toLowerCase())
      if (!targetingNonHeadBone && shotSize !== 'ecu') {
        if (ndcHead.y < 1.0 && ndcHeadTop.y > 0.99) {
          headClippedActors.push(actor.id)
        }
      }
    } else {
      outOfFrameActors.push(actor.id)
    }
  }

  // Torso interpenetration check across pairs of actors
  const interpenetrationWarnings: string[] = []
  for (let i = 0; i < actorArray.length; i++) {
    for (let j = i + 1; j < actorArray.length; j++) {
      const a = actorArray[i]
      const b = actorArray[j]
      const chestA = a.bones.get('Spine1') || a.bones.get('Hips')
      const chestB = b.bones.get('Spine1') || b.bones.get('Hips')
      if (chestA && chestB) {
        const pA = new THREE.Vector3()
        const pB = new THREE.Vector3()
        chestA.getWorldPosition(pA)
        chestB.getWorldPosition(pB)
        const distCm = pA.distanceTo(pB)
        if (distCm < 18.0) {
          interpenetrationWarnings.push(
            `Actors '${a.id}' and '${b.id}' torso centers are only ${distCm.toFixed(1)}cm apart (severe mesh overlap)`
          )
        }
      }
    }
  }

  // 180-degree line-of-action check when >= 2 actors exist
  let axis180Warning = false
  if (actorArray.length >= 2) {
    const pA = actorArray[0].root.position
    const pB = actorArray[1].root.position
    const lineAB = new THREE.Vector2(pB.x - pA.x, pB.z - pA.z)
    if (lineAB.lengthSq() > 25) {
      const midX = (pA.x + pB.x) * 0.5
      const midZ = (pA.z + pB.z) * 0.5
      const camVec = new THREE.Vector2(camera.position.x - midX, camera.position.z - midZ)
      // 2D cross product sign tells which side of line A->B the camera stands on
      const cross = lineAB.x * camVec.y - lineAB.y * camVec.x
      if (Math.abs(cross) > 100) {
        const sign = Math.sign(cross)
        if (prevCameraSideSign.value !== null && sign !== prevCameraSideSign.value) {
          axis180Warning = true
        }
        prevCameraSideSign.value = sign
      }
    }
  }

  const lensDistortionWarning = focalMm < 24

  const passed =
    actorsInFrame.length > 0 &&
    headClippedActors.length === 0 &&
    interpenetrationWarnings.length === 0 &&
    !lensDistortionWarning

  return {
    shot_id: shot.id,
    focal_mm: focalMm,
    camera_position_cm: [
      Number(camera.position.x.toFixed(1)),
      Number(camera.position.y.toFixed(1)),
      Number(camera.position.z.toFixed(1)),
    ],
    look_at_cm: [
      Number(lookAtPos.x.toFixed(1)),
      Number(lookAtPos.y.toFixed(1)),
      Number(lookAtPos.z.toFixed(1)),
    ],
    actors_in_frame: actorsInFrame,
    head_clipped_actors: headClippedActors,
    out_of_frame_actors: outOfFrameActors,
    ground_gaps_cm: groundGapsCm,
    interpenetration_warnings: interpenetrationWarnings,
    axis_180_warning: axis180Warning,
    lens_distortion_warning: lensDistortionWarning,
    passed,
  }
}
