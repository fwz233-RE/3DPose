import * as THREE from 'three'
import type { LoadedActor } from './RigLoader'
import { resetActorToRestPose } from './RigLoader'
import type {
  ExtractedPerson3D,
  HandPresetName,
  PosePresetName,
  PoseSourceSpec,
  StandardBoneName,
} from './types'

// COCO-WholeBody 133 indices:
// 0: nose, 1: left_eye, 2: right_eye, 3: left_ear, 4: right_ear
// 5: left_shoulder, 6: right_shoulder, 7: left_elbow, 8: right_elbow, 9: left_wrist, 10: right_wrist
// 11: left_hip, 12: right_hip, 13: left_knee, 14: right_knee, 15: left_ankle, 16: right_ankle
// 17: left_big_toe, 18: left_small_toe, 19: left_heel, 20: right_big_toe, 21: right_small_toe, 22: right_heel
// 91..111: left_hand (0 wrist, 1..4 thumb, 5..8 index, 9..12 middle, 13..16 ring, 17..20 pinky)
// 112..132: right_hand (0 wrist, 1..4 thumb, 5..8 index, 9..12 middle, 13..16 ring, 17..20 pinky)

const SCORE_MIN = 0.25

/** Canonical child bone used to measure a bone's primary aiming direction in world space */
const BONE_CHILD_AIM: Partial<Record<StandardBoneName, StandardBoneName>> = {
  Spine: 'Spine1',
  Spine1: 'Spine2',
  Spine2: 'Neck',
  Neck: 'Head',
  LeftShoulder: 'LeftArm',
  RightShoulder: 'RightArm',
  LeftArm: 'LeftForeArm',
  LeftForeArm: 'LeftHand',
  RightArm: 'RightForeArm',
  RightForeArm: 'RightHand',
  LeftUpLeg: 'LeftLeg',
  LeftLeg: 'LeftFoot',
  LeftFoot: 'LeftToeBase',
  RightUpLeg: 'RightLeg',
  RightLeg: 'RightFoot',
  RightFoot: 'RightToeBase',
  LeftHandThumb1: 'LeftHandThumb2',
  LeftHandThumb2: 'LeftHandThumb3',
  LeftHandIndex1: 'LeftHandIndex2',
  LeftHandIndex2: 'LeftHandIndex3',
  LeftHandMiddle1: 'LeftHandMiddle2',
  LeftHandMiddle2: 'LeftHandMiddle3',
  LeftHandRing1: 'LeftHandRing2',
  LeftHandRing2: 'LeftHandRing3',
  LeftHandPinky1: 'LeftHandPinky2',
  LeftHandPinky2: 'LeftHandPinky3',
  RightHandThumb1: 'RightHandThumb2',
  RightHandThumb2: 'RightHandThumb3',
  RightHandIndex1: 'RightHandIndex2',
  RightHandIndex2: 'RightHandIndex3',
  RightHandMiddle1: 'RightHandMiddle2',
  RightHandMiddle2: 'RightHandMiddle3',
  RightHandRing1: 'RightHandRing2',
  RightHandRing2: 'RightHandRing3',
  RightHandPinky1: 'RightHandPinky2',
  RightHandPinky2: 'RightHandPinky3',
}

/**
 * Rotate `boneName` so the vector from `boneName` to `childBoneName` aligns with `targetWorldDir`
 * (expressed in the actor's root frame before actor.root yaw, or directly in world frame if `inActorLocalFrame=false`).
 * Completely independent of FBX/GLB/VRM internal bone local axis conventions!
 */
export function aimBoneInActorSpace(
  actor: LoadedActor,
  boneName: StandardBoneName,
  targetDirInActor: THREE.Vector3,
  childOverride?: StandardBoneName
): void {
  const bone = actor.bones.get(boneName)
  const restState = actor.rest.get(boneName)
  if (!bone || !restState || !bone.parent) return

  const targetLen = targetDirInActor.length()
  if (targetLen < 1e-5) return

  // Transform desired direction from actor-root space (+X right, +Y up, +Z forward) into world space
  const rootQuat = new THREE.Quaternion()
  actor.root.getWorldQuaternion(rootQuat)
  const desiredWorldDir = targetDirInActor.clone().normalize().applyQuaternion(rootQuat)

  // Reset bone to its rest local quaternion first so we measure its clean unrotated direction under current parent
  bone.quaternion.copy(restState.localQuat)
  bone.updateMatrixWorld(true)

  const childName = childOverride || BONE_CHILD_AIM[boneName]
  const childBone = childName ? actor.bones.get(childName) : (bone.children.find((c) => (c as THREE.Bone).isBone) as THREE.Bone | undefined)

  const boneWorldPos = new THREE.Vector3()
  bone.getWorldPosition(boneWorldPos)

  const currentWorldDir = new THREE.Vector3()
  if (childBone) {
    const childWorldPos = new THREE.Vector3()
    childBone.getWorldPosition(childWorldPos)
    currentWorldDir.subVectors(childWorldPos, boneWorldPos)
  } else {
    // Distal phalanx without child bone: inherit parent's bone-to-this direction in rest pose
    const parentBone = bone.parent as THREE.Bone
    const pPos = new THREE.Vector3()
    parentBone.getWorldPosition(pPos)
    currentWorldDir.subVectors(boneWorldPos, pPos)
  }

  if (currentWorldDir.lengthSq() < 1e-8) return
  currentWorldDir.normalize()

  const deltaWorld = new THREE.Quaternion().setFromUnitVectors(currentWorldDir, desiredWorldDir)
  const curWorldQuat = new THREE.Quaternion()
  bone.getWorldQuaternion(curWorldQuat)
  const newWorldQuat = deltaWorld.multiply(curWorldQuat)

  const parentWorldQuat = new THREE.Quaternion()
  bone.parent.getWorldQuaternion(parentWorldQuat)
  bone.quaternion.copy(parentWorldQuat.invert().multiply(newWorldQuat))
  bone.updateMatrixWorld(true)
}

/**
 * Align a torso/head bone using a full 3D orthonormal frame (upAxis + rightAxis -> forward = cross(right? wait: right x up = +Z? In Three.js right-handed: +Y x +Z = +X, +X x +Y = +Z!)).
 * Specifically in Three.js (+X = scene right = character's LEFT in front T-pose! Wait:
 * In front T-pose facing +Z:
 *   character's LeftArm extends toward +X! Character's RightArm extends toward -X!
 *   Up is +Y, Forward (face direction) is +Z!
 *   Check right-hand rule: (Left - Right) = +X; Up = +Y; (+X) cross (+Y) = +Z (Forward)!)
 */
function makeActorBasis(leftMinusRight: THREE.Vector3, upVec: THREE.Vector3): THREE.Matrix4 | null {
  if (leftMinusRight.lengthSq() < 1e-6 || upVec.lengthSq() < 1e-6) return null
  const y = upVec.clone().normalize()
  // Project x orthogonal to y
  const x = leftMinusRight.clone().sub(y.clone().multiplyScalar(leftMinusRight.dot(y)))
  if (x.lengthSq() < 1e-6) return null
  x.normalize()
  const z = new THREE.Vector3().crossVectors(x, y).normalize()
  return new THREE.Matrix4().makeBasis(x, y, z)
}

function computeBasisDeltaInActorSpace(
  restLeftMinusRight: THREE.Vector3,
  restUp: THREE.Vector3,
  targetLeftMinusRight: THREE.Vector3,
  targetUp: THREE.Vector3
): THREE.Quaternion | null {
  const mRest = makeActorBasis(restLeftMinusRight, restUp)
  const mTarget = makeActorBasis(targetLeftMinusRight, targetUp)
  if (!mRest || !mTarget) return null
  const qBasisRest = new THREE.Quaternion().setFromRotationMatrix(mRest)
  const qBasisTarget = new THREE.Quaternion().setFromRotationMatrix(mTarget)
  return qBasisTarget.multiply(qBasisRest.invert())
}

function setBoneWorldDeltaFromRest(
  actor: LoadedActor,
  boneName: StandardBoneName,
  deltaInActorSpace: THREE.Quaternion
): void {
  const bone = actor.bones.get(boneName)
  const restState = actor.rest.get(boneName)
  if (!bone || !restState || !bone.parent) return

  const rootQuat = new THREE.Quaternion()
  actor.root.getWorldQuaternion(rootQuat)
  const deltaWorld = rootQuat.clone().multiply(deltaInActorSpace).multiply(rootQuat.clone().invert())

  const newWorldQuat = deltaWorld.multiply(restState.worldQuat.clone().premultiply(rootQuat))
  const parentWorldQuat = new THREE.Quaternion()
  bone.parent.getWorldQuaternion(parentWorldQuat)
  bone.quaternion.copy(parentWorldQuat.invert().multiply(newWorldQuat))
  bone.updateMatrixWorld(true)
}

function applyOrthonormalFrameToBone(
  actor: LoadedActor,
  boneName: StandardBoneName,
  restLeftMinusRight: THREE.Vector3,
  restUp: THREE.Vector3,
  targetLeftMinusRight: THREE.Vector3,
  targetUp: THREE.Vector3,
  blend = 1.0
): void {
  const delta = computeBasisDeltaInActorSpace(restLeftMinusRight, restUp, targetLeftMinusRight, targetUp)
  if (!delta) return
  const blended = new THREE.Quaternion().slerp(delta, blend)
  setBoneWorldDeltaFromRest(actor, boneName, blended)
}

export function retargetExtractedPerson(
  actor: LoadedActor,
  person: ExtractedPerson3D,
  options: { usePosition?: boolean; useRootRotation?: boolean } = {}
): void {
  resetActorToRestPose(actor)

  const pts = person.points_world_cm
  const sc = person.scores
  if (!pts || pts.length < 17) return

  const ok = (...indices: number[]) => indices.every((idx) => idx < sc.length && (sc[idx] ?? 0) >= SCORE_MIN)
  const pt = (idx: number) => new THREE.Vector3(pts[idx][0], pts[idx][1], pts[idx][2])

  if (options.usePosition && person.pelvis_world_cm) {
    actor.root.position.set(person.pelvis_world_cm[0], 0, person.pelvis_world_cm[2])
    actor.root.updateMatrixWorld(true)
  }

  // Canonical rest basis in actor space (+X = char left, +Y = up, +Z = forward)
  const restX = new THREE.Vector3(1, 0, 0)
  const restY = new THREE.Vector3(0, 1, 0)

  // 1. Hips & Spine / Chest 3D orientation (with side-profile disambiguation & anatomical twist clamping)
  if (ok(5, 6, 11, 12)) {
    const lHip = pt(11)
    const rHip = pt(12)
    const lSh = pt(5)
    const rSh = pt(6)
    const midHip = lHip.clone().add(rHip).multiplyScalar(0.5)
    const midSh = lSh.clone().add(rSh).multiplyScalar(0.5)

    let hipLeftRight = lHip.clone().sub(rHip)
    let shLeftRight = lSh.clone().sub(rSh)
    const torsoUp = midSh.clone().sub(midHip)

    // In strict side-profile views, monocular Z depth noise on hips vs shoulders can flip sign.
    // Use head/face forward direction (ear->nose) when visible to anchor chest left-right sign,
    // and prevent >50 deg anatomical waist tear between hips and shoulders!
    if (ok(0) && (ok(3) || ok(4))) {
      const earRef = ok(3, 4) ? pt(3).add(pt(4)).multiplyScalar(0.5) : ok(3) ? pt(3) : pt(4)
      const faceForward = pt(0).sub(earRef)
      if (faceForward.lengthSq() > 4) {
        // Character Left (+X) = Up (+Y) cross Forward (+Z)
        const impliedLeftRight = new THREE.Vector3().crossVectors(torsoUp, faceForward)
        if (impliedLeftRight.lengthSq() > 1e-4) {
          impliedLeftRight.normalize()
          // Blend noisy monocular shoulder Z-axis toward true face-implied lateral axis in profile views
          if (shLeftRight.normalize().dot(impliedLeftRight) < 0.25) {
            shLeftRight.lerp(impliedLeftRight, 0.7).normalize()
          }
        }
      }
    }

    shLeftRight.normalize()
    hipLeftRight.normalize()
    // Clamp pelvis lateral vector so ribcage-to-pelvis twist never exceeds human ~42 deg limit
    if (hipLeftRight.dot(shLeftRight) < 0.74) {
      hipLeftRight.lerp(shLeftRight, 0.68).normalize()
    }

    const qHipDelta =
      computeBasisDeltaInActorSpace(restX, restY, hipLeftRight, torsoUp) || new THREE.Quaternion()
    const qShDelta =
      computeBasisDeltaInActorSpace(restX, restY, shLeftRight, torsoUp) || qHipDelta.clone()

    if (options.useRootRotation !== false) {
      setBoneWorldDeltaFromRest(actor, 'Hips', qHipDelta)
    }

    // Smoothly interpolate ABSOLUTE torso orientation from qHipDelta -> qShDelta across Spine chain!
    const spineBones: StandardBoneName[] = (['Spine', 'Spine1', 'Spine2'] as StandardBoneName[]).filter((b) =>
      actor.bones.has(b)
    )
    for (let idx = 0; idx < spineBones.length; idx++) {
      const t = (idx + 1) / spineBones.length
      const qSpine = qHipDelta.clone().slerp(qShDelta, t)
      setBoneWorldDeltaFromRest(actor, spineBones[idx], qSpine)
    }
  }

  // 2. Neck & Head 3D orientation (using shoulders, nose, eyes, ears)
  if (ok(0, 5, 6)) {
    const midSh = pt(5).add(pt(6)).multiplyScalar(0.5)
    let headCenter = pt(0)
    let headLeftRight: THREE.Vector3 | null = null

    if (ok(3, 4)) {
      headLeftRight = pt(3).sub(pt(4))
      headCenter = pt(3).add(pt(4)).multiplyScalar(0.5).lerp(pt(0), 0.35)
    } else if (ok(1, 2)) {
      headLeftRight = pt(1).sub(pt(2))
      headCenter = pt(1).add(pt(2)).multiplyScalar(0.5)
    }

    const neckUp = headCenter.clone().sub(midSh)
    if (actor.bones.has('Neck')) {
      aimBoneInActorSpace(actor, 'Neck', neckUp)
    }
    if (headLeftRight && actor.bones.has('Head')) {
      applyOrthonormalFrameToBone(actor, 'Head', restX, restY, headLeftRight, neckUp, 0.9)
    }
  }

  // 3. Arms (Left: 5->7->9, Right: 6->8->10)
  if (ok(5, 7)) aimBoneInActorSpace(actor, 'LeftArm', pt(7).sub(pt(5)))
  if (ok(7, 9)) aimBoneInActorSpace(actor, 'LeftForeArm', pt(9).sub(pt(7)))
  if (ok(6, 8)) aimBoneInActorSpace(actor, 'RightArm', pt(8).sub(pt(6)))
  if (ok(8, 10)) aimBoneInActorSpace(actor, 'RightForeArm', pt(10).sub(pt(8)))

  // 4. Hands & All 30 Finger Bones (COCO-WholeBody 91..111 Left, 112..132 Right)
  if (pts.length >= 133) {
    retargetHandAndFingers(actor, 'Left', 91, pts, sc)
    retargetHandAndFingers(actor, 'Right', 112, pts, sc)
  }

  // 5. Legs & Feet (require higher confidence >= 0.45 so half-body cropped photos keep natural standing legs instead of folding knees!)
  const legOk = (...indices: number[]) => indices.every((idx) => idx < sc.length && (sc[idx] ?? 0) >= 0.45)

  if (legOk(11, 13)) aimBoneInActorSpace(actor, 'LeftUpLeg', pt(13).sub(pt(11)))
  if (legOk(11, 13, 15)) aimBoneInActorSpace(actor, 'LeftLeg', pt(15).sub(pt(13)))
  if (legOk(13, 15, 17)) {
    const toeMid = legOk(18) ? pt(17).add(pt(18)).multiplyScalar(0.5) : pt(17)
    const heel = legOk(19) ? pt(19) : pt(15)
    aimBoneInActorSpace(actor, 'LeftFoot', toeMid.sub(heel))
  }

  if (legOk(12, 14)) aimBoneInActorSpace(actor, 'RightUpLeg', pt(14).sub(pt(12)))
  if (legOk(12, 14, 16)) aimBoneInActorSpace(actor, 'RightLeg', pt(16).sub(pt(14)))
  if (legOk(14, 16, 20)) {
    const toeMid = legOk(21) ? pt(20).add(pt(21)).multiplyScalar(0.5) : pt(20)
    const heel = legOk(22) ? pt(22) : pt(16)
    aimBoneInActorSpace(actor, 'RightFoot', toeMid.sub(heel))
  }

  actor.root.updateMatrixWorld(true)
}

function retargetHandAndFingers(
  actor: LoadedActor,
  side: 'Left' | 'Right',
  baseIdx: number,
  pts: Array<[number, number, number]>,
  sc: number[]
): void {
  const ok = (...offsets: number[]) => offsets.every((o) => (sc[baseIdx + o] ?? 0) >= 0.22)
  const pt = (offset: number) =>
    new THREE.Vector3(pts[baseIdx + offset][0], pts[baseIdx + offset][1], pts[baseIdx + offset][2])

  // Orient wrist/palm using wrist (0) -> middle_mcp (9)
  const handBoneName = `${side}Hand` as StandardBoneName
  if (ok(0, 9)) {
    aimBoneInActorSpace(actor, handBoneName, pt(9).sub(pt(0)), `${side}HandMiddle1` as StandardBoneName)
  }

  const fingerChains: Array<[string, [number, number, number, number]]> = [
    ['Thumb', [1, 2, 3, 4]],
    ['Index', [5, 6, 7, 8]],
    ['Middle', [9, 10, 11, 12]],
    ['Ring', [13, 14, 15, 16]],
    ['Pinky', [17, 18, 19, 20]],
  ]

  for (const [fingerName, [j1, j2, j3, j4]] of fingerChains) {
    const b1 = `${side}Hand${fingerName}1` as StandardBoneName
    const b2 = `${side}Hand${fingerName}2` as StandardBoneName
    const b3 = `${side}Hand${fingerName}3` as StandardBoneName
    if (ok(j1, j2)) aimBoneInActorSpace(actor, b1, pt(j2).sub(pt(j1)), b2)
    if (ok(j2, j3)) aimBoneInActorSpace(actor, b2, pt(j3).sub(pt(j2)), b3)
    if (ok(j3, j4)) aimBoneInActorSpace(actor, b3, pt(j4).sub(pt(j3)))
  }
}

/**
 * Model-agnostic procedural pose presets defined by world-space limb direction vectors
 * in actor space (+X = character left, +Y = up, +Z = forward).
 */
export function applyPosePreset(actor: LoadedActor, preset: PosePresetName): void {
  resetActorToRestPose(actor)
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

  switch (preset) {
    case 't_pose':
      break
    case 'a_pose':
      aimBoneInActorSpace(actor, 'LeftArm', v(0.75, -0.65, 0.05))
      aimBoneInActorSpace(actor, 'LeftForeArm', v(0.65, -0.75, 0.12))
      aimBoneInActorSpace(actor, 'RightArm', v(-0.75, -0.65, 0.05))
      aimBoneInActorSpace(actor, 'RightForeArm', v(-0.65, -0.75, 0.12))
      break
    case 'neutral_stand':
      aimBoneInActorSpace(actor, 'LeftArm', v(0.24, -0.96, -0.04))
      aimBoneInActorSpace(actor, 'LeftForeArm', v(0.12, -0.97, 0.18))
      aimBoneInActorSpace(actor, 'RightArm', v(-0.24, -0.96, -0.04))
      aimBoneInActorSpace(actor, 'RightForeArm', v(-0.12, -0.97, 0.18))
      aimBoneInActorSpace(actor, 'LeftUpLeg', v(0.08, -0.99, 0.02))
      aimBoneInActorSpace(actor, 'RightUpLeg', v(-0.08, -0.99, 0.02))
      break
    case 'walk_stride':
      aimBoneInActorSpace(actor, 'LeftUpLeg', v(0.05, -0.9, 0.42))
      aimBoneInActorSpace(actor, 'LeftLeg', v(0.03, -0.98, 0.1))
      aimBoneInActorSpace(actor, 'RightUpLeg', v(-0.05, -0.92, -0.35))
      aimBoneInActorSpace(actor, 'RightLeg', v(-0.03, -0.88, -0.46))
      aimBoneInActorSpace(actor, 'LeftArm', v(0.22, -0.9, -0.32))
      aimBoneInActorSpace(actor, 'LeftForeArm', v(0.1, -0.85, 0.15))
      aimBoneInActorSpace(actor, 'RightArm', v(-0.22, -0.9, 0.32))
      aimBoneInActorSpace(actor, 'RightForeArm', v(-0.1, -0.75, 0.55))
      break
    case 'combat_guard':
      applyOrthonormalFrameToBone(actor, 'Hips', v(0.82, 0, -0.57), v(0, 1, 0.08), v(0.82, 0, -0.57), v(0, 1, 0.08), 0.7)
      aimBoneInActorSpace(actor, 'LeftUpLeg', v(0.18, -0.88, 0.44))
      aimBoneInActorSpace(actor, 'LeftLeg', v(0.08, -0.98, 0.05))
      aimBoneInActorSpace(actor, 'RightUpLeg', v(-0.26, -0.88, -0.38))
      aimBoneInActorSpace(actor, 'RightLeg', v(-0.15, -0.95, -0.25))
      aimBoneInActorSpace(actor, 'LeftArm', v(0.25, -0.55, 0.78))
      aimBoneInActorSpace(actor, 'LeftForeArm', v(-0.1, 0.72, 0.68))
      aimBoneInActorSpace(actor, 'RightArm', v(-0.28, -0.68, 0.45))
      aimBoneInActorSpace(actor, 'RightForeArm', v(0.18, 0.76, 0.62))
      break
    case 'high_side_kick':
      applyOrthonormalFrameToBone(actor, 'Hips', v(0.65, 0.35, -0.65), v(-0.38, 0.92, 0), v(0.65, 0.35, -0.65), v(-0.38, 0.92, 0), 0.85)
      aimBoneInActorSpace(actor, 'LeftUpLeg', v(-0.12, -0.99, 0.04))
      aimBoneInActorSpace(actor, 'LeftLeg', v(-0.05, -0.99, -0.04))
      aimBoneInActorSpace(actor, 'RightUpLeg', v(-0.35, 0.58, 0.73))
      aimBoneInActorSpace(actor, 'RightLeg', v(-0.28, 0.62, 0.73))
      aimBoneInActorSpace(actor, 'RightFoot', v(-0.25, 0.45, 0.85))
      aimBoneInActorSpace(actor, 'LeftArm', v(0.45, -0.45, 0.55))
      aimBoneInActorSpace(actor, 'LeftForeArm', v(0.1, 0.65, 0.72))
      aimBoneInActorSpace(actor, 'RightArm', v(-0.55, -0.55, -0.25))
      aimBoneInActorSpace(actor, 'RightForeArm', v(-0.2, 0.45, 0.65))
      break
    case 'punch_cross':
      applyOrthonormalFrameToBone(actor, 'Spine1', v(1, 0, 0), v(0, 1, 0), v(0.75, 0, 0.66), v(0, 0.98, 0.18), 0.8)
      aimBoneInActorSpace(actor, 'LeftUpLeg', v(0.18, -0.84, 0.5))
      aimBoneInActorSpace(actor, 'LeftLeg', v(0.08, -0.98, 0.08))
      aimBoneInActorSpace(actor, 'RightUpLeg', v(-0.22, -0.86, -0.45))
      aimBoneInActorSpace(actor, 'RightLeg', v(-0.15, -0.92, -0.35))
      aimBoneInActorSpace(actor, 'RightArm', v(-0.08, 0.05, 0.99))
      aimBoneInActorSpace(actor, 'RightForeArm', v(0.05, 0.04, 0.99))
      aimBoneInActorSpace(actor, 'LeftArm', v(0.32, -0.68, 0.35))
      aimBoneInActorSpace(actor, 'LeftForeArm', v(-0.18, 0.75, 0.62))
      break
    case 'crouch_stealth':
      aimBoneInActorSpace(actor, 'Spine', v(0, 0.82, 0.57))
      aimBoneInActorSpace(actor, 'LeftUpLeg', v(0.22, -0.35, 0.91))
      aimBoneInActorSpace(actor, 'LeftLeg', v(0.08, -0.92, -0.38))
      aimBoneInActorSpace(actor, 'RightUpLeg', v(-0.22, -0.45, 0.86))
      aimBoneInActorSpace(actor, 'RightLeg', v(-0.08, -0.88, -0.46))
      aimBoneInActorSpace(actor, 'LeftArm', v(0.35, -0.75, 0.45))
      aimBoneInActorSpace(actor, 'LeftForeArm', v(0.05, -0.25, 0.95))
      aimBoneInActorSpace(actor, 'RightArm', v(-0.35, -0.75, 0.35))
      aimBoneInActorSpace(actor, 'RightForeArm', v(-0.05, -0.15, 0.95))
      break
    case 'seated_chair':
      aimBoneInActorSpace(actor, 'LeftUpLeg', v(0.08, -0.04, 0.99))
      aimBoneInActorSpace(actor, 'LeftLeg', v(0.02, -0.99, -0.05))
      aimBoneInActorSpace(actor, 'RightUpLeg', v(-0.08, -0.04, 0.99))
      aimBoneInActorSpace(actor, 'RightLeg', v(-0.02, -0.99, -0.05))
      aimBoneInActorSpace(actor, 'LeftArm', v(0.22, -0.92, 0.25))
      aimBoneInActorSpace(actor, 'LeftForeArm', v(-0.18, -0.15, 0.95))
      aimBoneInActorSpace(actor, 'RightArm', v(-0.22, -0.92, 0.25))
      aimBoneInActorSpace(actor, 'RightForeArm', v(0.18, -0.15, 0.95))
      break
    case 'kneel':
      aimBoneInActorSpace(actor, 'LeftUpLeg', v(0.12, -0.1, 0.98))
      aimBoneInActorSpace(actor, 'LeftLeg', v(0.05, -0.99, -0.05))
      aimBoneInActorSpace(actor, 'RightUpLeg', v(-0.12, -0.98, 0.12))
      aimBoneInActorSpace(actor, 'RightLeg', v(-0.05, -0.08, -0.99))
      aimBoneInActorSpace(actor, 'LeftArm', v(0.24, -0.95, 0.15))
      aimBoneInActorSpace(actor, 'RightArm', v(-0.24, -0.95, 0.15))
      break
  }
}

export function applyHandPreset(actor: LoadedActor, side: 'Left' | 'Right', preset: HandPresetName): void {
  const fingers = ['Index', 'Middle', 'Ring', 'Pinky'] as const
  const curlAnglesDeg: Record<HandPresetName, { finger: [number, number, number]; thumb: [number, number, number] }> = {
    open: { finger: [0, 0, 0], thumb: [0, 0, 0] },
    relaxed: { finger: [18, 22, 15], thumb: [12, 15, 10] },
    fist: { finger: [78, 88, 65], thumb: [38, 52, 45] },
    grip: { finger: [62, 72, 50], thumb: [32, 42, 35] },
    point: { finger: [75, 85, 60], thumb: [35, 45, 35] },
    pinch: { finger: [28, 32, 20], thumb: [35, 40, 30] },
  }

  const cfg = curlAnglesDeg[preset] || curlAnglesDeg.relaxed
  // Reset hand fingers to rest first
  for (const f of ['Thumb', ...fingers]) {
    for (const j of [1, 2, 3]) {
      const bn = `${side}Hand${f}${j}` as StandardBoneName
      const bone = actor.bones.get(bn)
      const rs = actor.rest.get(bn)
      if (bone && rs) bone.quaternion.copy(rs.localQuat)
    }
  }

  // Curl fingers around their natural flexion axis (detected from rest palm/finger geometry or local Z/X)
  for (const f of fingers) {
    const isExtended = (preset === 'point' && f === 'Index')
    const angles = isExtended ? [4, 4, 2] : preset === 'pinch' && f === 'Index' ? [45, 50, 35] : cfg.finger
    for (let idx = 0; idx < 3; idx++) {
      const bn = `${side}Hand${f}${idx + 1}` as StandardBoneName
      curlFingerPhalanx(actor, bn, side, angles[idx])
    }
  }
  for (let idx = 0; idx < 3; idx++) {
    const bn = `${side}HandThumb${idx + 1}` as StandardBoneName
    curlFingerPhalanx(actor, bn, side, cfg.thumb[idx], true)
  }
  actor.root.updateMatrixWorld(true)
}

function curlFingerPhalanx(
  actor: LoadedActor,
  boneName: StandardBoneName,
  side: 'Left' | 'Right',
  angleDeg: number,
  isThumb = false
): void {
  if (Math.abs(angleDeg) < 0.5) return
  const bone = actor.bones.get(boneName)
  if (!bone || !bone.parent) return

  // In T-pose rest frame: Left arm extends +X, palm faces down (-Y), fingers extend +X, forward is +Z.
  // Curling fingers toward palm (-Y) rotates around -Z for LeftHand and +Z for RightHand (or thumb toward +Z/-Z).
  const handBone = actor.bones.get(`${side}Hand` as StandardBoneName)
  if (!handBone) return

  const handWorldQuat = new THREE.Quaternion()
  handBone.getWorldQuaternion(handWorldQuat)
  const restHandQuat = actor.rest.get(`${side}Hand` as StandardBoneName)?.worldQuat
  if (!restHandQuat) return

  // Compute rest-space flexion axis and carry it with current hand rotation
  const restAxisActor = isThumb
    ? new THREE.Vector3(0, side === 'Left' ? -1 : 1, 0)
    : new THREE.Vector3(0, 0, side === 'Left' ? -1 : 1)

  const rootQuat = new THREE.Quaternion()
  actor.root.getWorldQuaternion(rootQuat)
  const currentDeltaHand = handWorldQuat.clone().multiply(restHandQuat.clone().premultiply(rootQuat).invert())
  const worldFlexAxis = restAxisActor.applyQuaternion(rootQuat).applyQuaternion(currentDeltaHand).normalize()

  const deltaWorld = new THREE.Quaternion().setFromAxisAngle(worldFlexAxis, THREE.MathUtils.degToRad(angleDeg))
  const curWorld = new THREE.Quaternion()
  bone.getWorldQuaternion(curWorld)
  const parentWorld = new THREE.Quaternion()
  bone.parent.getWorldQuaternion(parentWorld)

  bone.quaternion.copy(parentWorld.invert().multiply(deltaWorld.multiply(curWorld)))
  bone.updateMatrixWorld(true)
}

export async function applyActorPoseSpec(actor: LoadedActor, pose?: PoseSourceSpec): Promise<void> {
  if (!pose) {
    applyPosePreset(actor, 'neutral_stand')
    applyHandPreset(actor, 'Left', 'relaxed')
    applyHandPreset(actor, 'Right', 'relaxed')
    return
  }

  if (pose.type === 'extracted' && pose.extracted_person) {
    retargetExtractedPerson(actor, pose.extracted_person, {
      usePosition: pose.use_extracted_position,
      useRootRotation: pose.use_extracted_root_rotation,
    })
  } else if (pose.type === 'pose_json' && (pose.pose_url || pose.pose_data)) {
    let data = pose.pose_data
    if (!data && pose.pose_url) {
      const resp = await fetch(pose.pose_url)
      data = await resp.json()
    }
    if (data?.bones?.[0]) {
      resetActorToRestPose(actor)
      const mapObj = data.bones[0]
      for (const [k, tf] of Object.entries(mapObj)) {
        const clean = k.toLowerCase().replace(/^mixamorig\d*[:_]?/, '')
        let targetBone: THREE.Bone | undefined
        for (const [rawName, b] of actor.rawBones.entries()) {
          if (rawName.replace(/^mixamorig\d*[:_]?/, '') === clean) {
            targetBone = b
            break
          }
        }
        if (!targetBone) continue
        if (tf.quaternion) {
          if (Array.isArray(tf.quaternion)) {
            targetBone.quaternion.set(tf.quaternion[0], tf.quaternion[1], tf.quaternion[2], tf.quaternion[3])
          } else {
            targetBone.quaternion.set(tf.quaternion.x, tf.quaternion.y, tf.quaternion.z, tf.quaternion.w)
          }
        } else if (tf.rotation) {
          targetBone.rotation.set(tf.rotation.x, tf.rotation.y, tf.rotation.z)
        }
        targetBone.updateMatrixWorld(true)
      }
    }
  } else {
    applyPosePreset(actor, pose.preset || 'neutral_stand')
  }

  // World-space bone direction overrides
  if (pose.world_bone_directions) {
    for (const [boneKey, dir] of Object.entries(pose.world_bone_directions)) {
      aimBoneInActorSpace(actor, boneKey as StandardBoneName, new THREE.Vector3(dir[0], dir[1], dir[2]))
    }
  }

  // Additive local Euler overrides in degrees
  if (pose.bone_overrides_deg) {
    for (const [boneKey, deg] of Object.entries(pose.bone_overrides_deg)) {
      const bone =
        actor.bones.get(boneKey as StandardBoneName) ||
        actor.rawBones.get(boneKey.toLowerCase())
      if (!bone) continue
      const qAdd = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(
          THREE.MathUtils.degToRad(deg[0]),
          THREE.MathUtils.degToRad(deg[1]),
          THREE.MathUtils.degToRad(deg[2]),
          'XYZ'
        )
      )
      bone.quaternion.multiply(qAdd)
      bone.updateMatrixWorld(true)
    }
  }

  // Hand presets
  if (pose.hands?.left) applyHandPreset(actor, 'Left', pose.hands.left)
  if (pose.hands?.right) applyHandPreset(actor, 'Right', pose.hands.right)
}
