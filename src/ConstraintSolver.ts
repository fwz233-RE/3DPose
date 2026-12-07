import * as THREE from 'three'
import { CCDIKSolver } from './CCDIKSolver'
import { measureActorBounds, type LoadedActor } from './RigLoader'
import { aimBoneInActorSpace } from './Retargeter'
import type { ConstraintSpec, FootwearSpec, IKConfig, StandardBoneName } from './types'

/**
 * Generic parametric footwear & surface grounding solver.
 * Handles arbitrary heel_height_cm (0 = flat/barefoot, 3 = boot, 7-12 = stiletto/high heel),
 * sole_thickness_cm, natural ankle plantar-flexion + toe counter-flexion, and floor snapping.
 */
export function applyFootwearAndGrounding(actor: LoadedActor, footwear?: FootwearSpec): void {
  const spec: FootwearSpec = footwear || { heel_height_cm: 0, sole_thickness_cm: 0, ground_snap: 'floor' }
  const heelCm = spec.heel_height_cm ?? 0
  const soleCm = spec.sole_thickness_cm ?? 0
  const netDropCm = Math.max(0, heelCm - soleCm)

  // Approximate foot arch length (ankle to ball of foot ~ 9.5% of standing height, e.g. ~16.2 cm at 170cm)
  const archLenCm = Math.max(actor.heightCm * 0.095, 10)
  const computedPitchRad =
    spec.ankle_pitch_deg !== undefined
      ? THREE.MathUtils.degToRad(spec.ankle_pitch_deg)
      : netDropCm > 0.1
        ? Math.asin(Math.min(0.88, netDropCm / archLenCm))
        : 0

  if (Math.abs(computedPitchRad) > 1e-3) {
    for (const side of ['Left', 'Right'] as const) {
      const footBone = actor.bones.get(`${side}Foot` as StandardBoneName)
      const toeBone = actor.bones.get(`${side}ToeBase` as StandardBoneName)
      if (!footBone || !footBone.parent) continue

      // Determine foot's current forward horizontal direction in world space to pitch cleanly downward
      footBone.updateMatrixWorld(true)
      const anklePos = new THREE.Vector3()
      footBone.getWorldPosition(anklePos)

      const forwardWorld = new THREE.Vector3()
      if (toeBone) {
        const toePos = new THREE.Vector3()
        toeBone.getWorldPosition(toePos)
        forwardWorld.subVectors(toePos, anklePos)
      } else {
        const rootQuat = new THREE.Quaternion()
        actor.root.getWorldQuaternion(rootQuat)
        forwardWorld.set(0, -0.35, 0.93).applyQuaternion(rootQuat)
      }

      if (forwardWorld.lengthSq() > 1e-6) {
        forwardWorld.normalize()
        const upWorld = new THREE.Vector3(0, 1, 0)
        // Lateral axis (+X for character left): rotating by +computedPitchRad pitches toes DOWN relative to heel!
        const lateralAxis = new THREE.Vector3().crossVectors(upWorld, forwardWorld)
        if (lateralAxis.lengthSq() > 1e-6) {
          lateralAxis.normalize()
          // cross(Up, Forward(+Z)) = +X; rotating +Z around +X by +angle sends +Z toward -Y (downward plantar-flexion)!
          const pitchQuatWorld = new THREE.Quaternion().setFromAxisAngle(lateralAxis, computedPitchRad)
          const curFootWorld = new THREE.Quaternion()
          footBone.getWorldQuaternion(curFootWorld)
          const parentWorld = new THREE.Quaternion()
          footBone.parent.getWorldQuaternion(parentWorld)
          footBone.quaternion.copy(parentWorld.invert().multiply(pitchQuatWorld.multiply(curFootWorld)))
          footBone.updateMatrixWorld(true)

          // Counter-bend ToeBase so toes rest flatter on floor instead of stabbing underground
          if (toeBone && toeBone.parent) {
            const toeBendRad =
              spec.toe_bend_deg !== undefined
                ? THREE.MathUtils.degToRad(spec.toe_bend_deg)
                : -computedPitchRad * 0.75
            const counterWorld = new THREE.Quaternion().setFromAxisAngle(lateralAxis, toeBendRad)
            const curToeWorld = new THREE.Quaternion()
            toeBone.getWorldQuaternion(curToeWorld)
            const toeParentWorld = new THREE.Quaternion()
            toeBone.parent.getWorldQuaternion(toeParentWorld)
            toeBone.quaternion.copy(toeParentWorld.invert().multiply(counterWorld.multiply(curToeWorld)))
            toeBone.updateMatrixWorld(true)
          }
        }
      }
    }
  }

  // Ground snapping
  const snapMode = spec.ground_snap ?? 'floor'
  if (snapMode !== 'none') {
    const surfaceY = snapMode === 'surface' ? (spec.surface_y_cm ?? 0) : 0
    actor.root.updateMatrixWorld(true)
    const bounds = measureActorBounds(actor.modelRoot, actor.bones)
    const desiredMinY = surfaceY + soleCm
    const deltaY = desiredMinY - bounds.min.y
    actor.root.position.y += deltaY
    actor.root.updateMatrixWorld(true)
  }
}

/**
 * Resolve and execute generic multi-actor and actor-prop spatial/IK constraints.
 */
export function solveSceneConstraints(
  actors: Map<string, LoadedActor>,
  props: Map<string, THREE.Object3D>,
  constraints?: ConstraintSpec[]
): void {
  if (!constraints || constraints.length === 0) return

  // Pass 1: Facing constraints first (as they rotate whole actor roots)
  for (const c of constraints) {
    if (c.type === 'face_each_other') {
      const a = actors.get(c.actor_a)
      const b = actors.get(c.actor_b)
      if (!a || !b) continue
      const dx = b.root.position.x - a.root.position.x
      const dz = b.root.position.z - a.root.position.z
      if (Math.hypot(dx, dz) > 1e-3) {
        a.root.rotation.y = Math.atan2(dx, dz)
        b.root.rotation.y = Math.atan2(-dx, -dz)
        a.root.updateMatrixWorld(true)
        b.root.updateMatrixWorld(true)
      }
    }
  }

  // Pass 2: IK Pinning & LookAt constraints
  for (const c of constraints) {
    if (c.type === 'ik_pin') {
      const actor = actors.get(c.actor_id)
      if (!actor) continue
      const targetWorld = resolveConstraintTargetWorld(c, actors, props)
      if (!targetWorld) continue
      solveLimbIKToWorldPoint(actor, c.limb, targetWorld, c.iterations ?? 18)
    } else if (c.type === 'look_at') {
      const actor = actors.get(c.actor_id)
      if (!actor) continue
      const targetWorld = resolveConstraintTargetWorld(c, actors, props)
      if (!targetWorld) continue
      applyLookAtTarget(actor, targetWorld, c.weight ?? 1.0)
    }
  }
}

function resolveConstraintTargetWorld(
  c: Extract<ConstraintSpec, { type: 'ik_pin' | 'look_at' }>,
  actors: Map<string, LoadedActor>,
  props: Map<string, THREE.Object3D>
): THREE.Vector3 | null {
  const offset = c. type === 'ik_pin' && c.offset_cm ? new THREE.Vector3(...c.offset_cm) : new THREE.Vector3()

  if (c.world_target_cm) {
    return new THREE.Vector3(...c.world_target_cm).add(offset)
  }

  if ('target_prop_id' in c && c.target_prop_id) {
    const propObj = props.get(c.target_prop_id)
    if (propObj) {
      propObj.updateMatrixWorld(true)
      const p = new THREE.Vector3()
      propObj.getWorldPosition(p)
      return p.add(offset)
    }
  }

  if (c.target_actor_id) {
    const targetActor = actors.get(c.target_actor_id)
    if (!targetActor) return null
    targetActor.root.updateMatrixWorld(true)
    const boneName = (c.target_bone || 'Head') as StandardBoneName
    const bone =
      targetActor.bones.get(boneName) ||
      targetActor.rawBones.get(String(boneName).toLowerCase())
    const pos = new THREE.Vector3()
    if (bone) {
      bone.getWorldPosition(pos)
    } else {
      targetActor.root.getWorldPosition(pos)
      pos.y += targetActor.heightCm * 0.85
    }
    return pos.add(offset)
  }

  return null
}

function solveLimbIKToWorldPoint(
  actor: LoadedActor,
  limb: 'left_arm' | 'right_arm' | 'left_leg' | 'right_leg',
  targetWorldPos: THREE.Vector3,
  iterations: number
): void {
  const chainMap: Record<typeof limb, [StandardBoneName, StandardBoneName, StandardBoneName]> = {
    left_arm: ['LeftArm', 'LeftForeArm', 'LeftHand'],
    right_arm: ['RightArm', 'RightForeArm', 'RightHand'],
    left_leg: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'],
    right_leg: ['RightUpLeg', 'RightLeg', 'RightFoot'],
  }

  const [upperName, midName, effName] = chainMap[limb]
  const upper = actor.bones.get(upperName)
  const mid = actor.bones.get(midName)
  const eff = actor.bones.get(effName)
  const sm = actor.skinnedMeshes[0]
  if (!upper || !mid || !eff) return

  if (!sm) {
    // Fallback analytic 2-segment aim if model is non-skinned hierarchy
    const uPos = new THREE.Vector3()
    upper.getWorldPosition(uPos)
    const rootQuatInv = new THREE.Quaternion()
    actor.root.getWorldQuaternion(rootQuatInv)
    rootQuatInv.invert()
    const dirInActor = targetWorldPos.clone().sub(uPos).applyQuaternion(rootQuatInv)
    aimBoneInActorSpace(actor, upperName, dirInActor)
    return
  }

  const bones = sm.skeleton.bones
  const idxUpper = bones.indexOf(upper)
  const idxMid = bones.indexOf(mid)
  const idxEff = bones.indexOf(eff)
  if (idxUpper < 0 || idxMid < 0 || idxEff < 0) return

  // Create temporary target bone attached to Hips or modelRoot
  const hips = actor.bones.get('Hips') || bones[0]
  const tempTarget = new THREE.Bone()
  tempTarget.name = '__TempIKTarget'
  hips.updateMatrixWorld(true)
  tempTarget.position.copy(hips.worldToLocal(targetWorldPos.clone()))
  hips.add(tempTarget)
  tempTarget.updateMatrixWorld(true)

  const targetIdx = bones.length
  bones.push(tempTarget)
  if (sm.skeleton.boneInverses) {
    sm.skeleton.boneInverses.push(new THREE.Matrix4())
  }

  const ikCfg: IKConfig = {
    effector: idxEff,
    target: targetIdx,
    links: [{ index: idxMid }, { index: idxUpper }],
    iteration: iterations,
    maxAngle: 0.35,
  }

  const solver = new CCDIKSolver(sm, [ikCfg])
  solver.update()

  // Cleanup temporary bone
  hips.remove(tempTarget)
  bones.pop()
  if (sm.skeleton.boneInverses && sm.skeleton.boneInverses.length > bones.length) {
    sm.skeleton.boneInverses.pop()
  }
  actor.root.updateMatrixWorld(true)
}

function applyLookAtTarget(actor: LoadedActor, targetWorld: THREE.Vector3, weight: number): void {
  const head = actor.bones.get('Head')
  const neck = actor.bones.get('Neck')
  const pivotBone = head || neck
  if (!pivotBone) return

  const headPos = new THREE.Vector3()
  pivotBone.getWorldPosition(headPos)
  const toTarget = targetWorld.clone().sub(headPos)
  if (toTarget.lengthSq() < 1e-4) return

  const rootQuat = new THREE.Quaternion()
  actor.root.getWorldQuaternion(rootQuat)
  const localDir = toTarget.applyQuaternion(rootQuat.clone().invert()).normalize()

  // Convert desired look vector (+Z forward, +Y up) into yaw & pitch
  const yaw = Math.atan2(localDir.x, Math.max(0.15, localDir.z)) * weight
  const pitch = Math.asin(THREE.MathUtils.clamp(localDir.y, -0.7, 0.7)) * weight

  const applyHeadTurn = (boneName: StandardBoneName, factor: number) => {
    const b = actor.bones.get(boneName)
    if (!b || !b.parent) return
    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw * factor)
    const qPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -pitch * factor)
    const deltaActor = qYaw.multiply(qPitch)
    const deltaWorld = rootQuat.clone().multiply(deltaActor).multiply(rootQuat.clone().invert())

    const curW = new THREE.Quaternion()
    b.getWorldQuaternion(curW)
    const parW = new THREE.Quaternion()
    b.parent.getWorldQuaternion(parW)
    b.quaternion.copy(parW.invert().multiply(deltaWorld.multiply(curW)))
    b.updateMatrixWorld(true)
  }

  if (neck && head) {
    applyHeadTurn('Neck', 0.4)
    applyHeadTurn('Head', 0.6)
  } else if (head) {
    applyHeadTurn('Head', 1.0)
  }
}
