import * as THREE from 'three'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm'
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js'
import { STANDARD_BONES, type ActorSpec, type ProxyVolumeSpec, type StandardBoneName } from './types'

export interface RestBoneState {
  localPos: THREE.Vector3
  localQuat: THREE.Quaternion
  localScale: THREE.Vector3
  worldPos: THREE.Vector3
  worldQuat: THREE.Quaternion
}

export interface LoadedActor {
  id: string
  spec: ActorSpec
  /** Outer wrapper placed in world cm space (+X right, +Y up, +Z forward) */
  root: THREE.Group
  /** Normalized model container scaled so T-pose standing height === spec.height_cm */
  modelRoot: THREE.Object3D
  skinnedMeshes: THREE.SkinnedMesh[]
  /** StandardBoneName -> actual THREE.Bone */
  bones: Map<StandardBoneName, THREE.Bone>
  /** Raw bone name (lowercase) -> actual THREE.Bone */
  rawBones: Map<string, THREE.Bone>
  /** Snapshot of rest pose transforms for model-agnostic world-delta retargeting */
  rest: Map<StandardBoneName, RestBoneState>
  /** Original mesh materials so we can toggle between Regular and Clay/Depth/Normal */
  originalMaterials: Map<THREE.Mesh, THREE.Material | THREE.Material[]>
  proxyGroup: THREE.Group
  heightCm: number
  clayValue: number
}

/**
 * Comprehensive bone-name alias table covering Mixamo FBX, Blender/glTF Humanoid,
 * WonderUnit/Ingbord GLB, Unity Humanoid, and VRM 0.x/1.0 rigs.
 */
const BONE_ALIASES: Record<StandardBoneName, string[]> = {
  Hips: ['hips', 'pelvis', 'hip', 'root_hips', 'j_bip_c_hips'],
  Spine: ['spine', ' waist', 'abdomen', 'j_bip_c_spine'],
  Spine1: ['spine1', 'spine_01', 'spine01', 'chest_lower'],
  Spine2: ['spine2', 'spine_02', 'spine02', 'chest', 'upperchest', 'upper_chest', 'j_bip_c_chest', 'j_bip_c_upperchest'],
  Neck: ['neck', 'neck1', 'neck_01', 'j_bip_c_neck'],
  Head: ['head', 'j_bip_c_head'],
  LeftShoulder: ['leftshoulder', 'shoulder_l', 'l_shoulder', 'clavicle_l', 'l_clavicle', 'j_bip_l_shoulder'],
  RightShoulder: ['rightshoulder', 'shoulder_r', 'r_shoulder', 'clavicle_r', 'r_clavicle', 'j_bip_r_shoulder'],
  LeftArm: ['leftarm', 'leftupperarm', 'upperarm_l', 'upper_arm_l', 'l_upperarm', 'l_arm', 'arm_l', 'j_bip_l_upperarm'],
  RightArm: ['rightarm', 'rightupperarm', 'upperarm_r', 'upper_arm_r', 'r_upperarm', 'r_arm', 'arm_r', 'j_bip_r_upperarm'],
  LeftForeArm: ['leftforearm', 'leftlowerarm', 'lowerarm_l', 'lower_arm_l', 'forearm_l', 'l_forearm', 'l_lowerarm', 'j_bip_l_lowerarm'],
  RightForeArm: ['rightforearm', 'rightlowerarm', 'lowerarm_r', 'lower_arm_r', 'forearm_r', 'r_forearm', 'r_lowerarm', 'j_bip_r_lowerarm'],
  LeftHand: ['lefthand', 'hand_l', 'l_hand', 'wrist_l', 'l_wrist', 'j_bip_l_hand'],
  RightHand: ['righthand', 'hand_r', 'r_hand', 'wrist_r', 'r_wrist', 'j_bip_r_hand'],
  LeftUpLeg: ['leftupleg', 'leftupperleg', 'thigh_l', 'upperleg_l', 'upper_leg_l', 'l_thigh', 'l_upleg', 'l_upperleg', 'j_bip_l_upperleg'],
  RightUpLeg: ['rightupleg', 'rightupperleg', 'thigh_r', 'upperleg_r', 'upper_leg_r', 'r_thigh', 'r_upleg', 'r_upperleg', 'j_bip_r_upperleg'],
  LeftLeg: ['leftleg', 'leftlowerleg', 'calf_l', 'shin_l', 'lowerleg_l', 'lower_leg_l', 'l_calf', 'l_leg', 'l_lowerleg', 'j_bip_l_lowerleg'],
  RightLeg: ['rightleg', 'rightlowerleg', 'calf_r', 'shin_r', 'lowerleg_r', 'lower_leg_r', 'r_calf', 'r_leg', 'r_lowerleg', 'j_bip_r_lowerleg'],
  LeftFoot: ['leftfoot', 'foot_l', 'l_foot', 'ankle_l', 'j_bip_l_foot'],
  RightFoot: ['rightfoot', 'foot_r', 'r_foot', 'ankle_r', 'j_bip_r_foot'],
  LeftToeBase: ['lefttoebase', 'lefttoes', 'toe_l', 'toes_l', 'l_toe', 'l_toebase', 'ball_l', 'j_bip_l_toebase'],
  RightToeBase: ['righttoebase', 'righttoes', 'toe_r', 'toes_r', 'r_toe', 'r_toebase', 'ball_r', 'j_bip_r_toebase'],

  LeftHandThumb1: ['lefthandthumb1', 'leftthumbproximal', 'thumb_01_l', 'l_thumb1', 'j_bip_l_thumb1'],
  LeftHandThumb2: ['lefthandthumb2', 'leftthumbintermediate', 'thumb_02_l', 'l_thumb2', 'j_bip_l_thumb2'],
  LeftHandThumb3: ['lefthandthumb3', 'leftthumbdistal', 'thumb_03_l', 'l_thumb3', 'j_bip_l_thumb3'],
  LeftHandIndex1: ['lefthandindex1', 'leftindexproximal', 'index_01_l', 'l_index1', 'j_bip_l_index1'],
  LeftHandIndex2: ['lefthandindex2', 'leftindexintermediate', 'index_02_l', 'l_index2', 'j_bip_l_index2'],
  LeftHandIndex3: ['lefthandindex3', 'leftindexdistal', 'index_03_l', 'l_index3', 'j_bip_l_index3'],
  LeftHandMiddle1: ['lefthandmiddle1', 'leftmiddleproximal', 'middle_01_l', 'l_middle1', 'j_bip_l_middle1'],
  LeftHandMiddle2: ['lefthandmiddle2', 'leftmiddleintermediate', 'middle_02_l', 'l_middle2', 'j_bip_l_middle2'],
  LeftHandMiddle3: ['lefthandmiddle3', 'leftmiddledistal', 'middle_03_l', 'l_middle3', 'j_bip_l_middle3'],
  LeftHandRing1: ['lefthandring1', 'leftringproximal', 'ring_01_l', 'l_ring1', 'j_bip_l_ring1'],
  LeftHandRing2: ['lefthandring2', 'leftringintermediate', 'ring_02_l', 'l_ring2', 'j_bip_l_ring2'],
  LeftHandRing3: ['lefthandring3', 'leftringdistal', 'ring_03_l', 'l_ring3', 'j_bip_l_ring3'],
  LeftHandPinky1: ['lefthandpinky1', 'leftlittleproximal', 'pinky_01_l', 'l_pinky1', 'j_bip_l_little1'],
  LeftHandPinky2: ['lefthandpinky2', 'leftlittleintermediate', 'pinky_02_l', 'l_pinky2', 'j_bip_l_little2'],
  LeftHandPinky3: ['lefthandpinky3', 'leftlittledistal', 'pinky_03_l', 'l_pinky3', 'j_bip_l_little3'],

  RightHandThumb1: ['righthandthumb1', 'rightthumbproximal', 'thumb_01_r', 'r_thumb1', 'j_bip_r_thumb1'],
  RightHandThumb2: ['righthandthumb2', 'rightthumbintermediate', 'thumb_02_r', 'r_thumb2', 'j_bip_r_thumb2'],
  RightHandThumb3: ['righthandthumb3', 'rightthumbdistal', 'thumb_03_r', 'r_thumb3', 'j_bip_r_thumb3'],
  RightHandIndex1: ['righthandindex1', 'rightindexproximal', 'index_01_r', 'r_index1', 'j_bip_r_index1'],
  RightHandIndex2: ['righthandindex2', 'rightindexintermediate', 'index_02_r', 'r_index2', 'j_bip_r_index2'],
  RightHandIndex3: ['righthandindex3', 'rightindexdistal', 'index_03_r', 'r_index3', 'j_bip_r_index3'],
  RightHandMiddle1: ['righthandmiddle1', 'rightmiddleproximal', 'middle_01_r', 'r_middle1', 'j_bip_r_middle1'],
  RightHandMiddle2: ['righthandmiddle2', 'rightmiddleintermediate', 'middle_02_r', 'r_middle2', 'j_bip_r_middle2'],
  RightHandMiddle3: ['righthandmiddle3', 'rightmiddledistal', 'middle_03_r', 'r_middle3', 'j_bip_r_middle3'],
  RightHandRing1: ['righthandring1', 'rightringproximal', 'ring_01_r', 'r_ring1', 'j_bip_r_ring1'],
  RightHandRing2: ['righthandring2', 'rightringintermediate', 'ring_02_r', 'r_ring2', 'j_bip_r_ring2'],
  RightHandRing3: ['righthandring3', 'rightringdistal', 'ring_03_r', 'r_ring3', 'j_bip_r_ring3'],
  RightHandPinky1: ['righthandpinky1', 'rightlittleproximal', 'pinky_01_r', 'r_pinky1', 'j_bip_r_little1'],
  RightHandPinky2: ['righthandpinky2', 'rightlittleintermediate', 'pinky_02_r', 'r_pinky2', 'j_bip_r_little2'],
  RightHandPinky3: ['righthandpinky3', 'rightlittledistal', 'pinky_03_r', 'r_pinky3', 'j_bip_r_little3'],
}

function stripBonePrefix(rawName: string): string {
  return rawName
    .toLowerCase()
    .replace(/^(mixamorig\d*[:_]?|armature[:_|]|bip001[:_\s]|character[:_]|rig[:_]|def[-_])/i, '')
    .replace(/[.\s]/g, '_')
}

const VRM_BONE_TO_STD: Partial<Record<string, StandardBoneName>> = {
  hips: 'Hips',
  spine: 'Spine',
  chest: 'Spine1',
  upperChest: 'Spine2',
  neck: 'Neck',
  head: 'Head',
  leftShoulder: 'LeftShoulder',
  rightShoulder: 'RightShoulder',
  leftUpperArm: 'LeftArm',
  rightUpperArm: 'RightArm',
  leftLowerArm: 'LeftForeArm',
  rightLowerArm: 'RightForeArm',
  leftHand: 'LeftHand',
  rightHand: 'RightHand',
  leftUpperLeg: 'LeftUpLeg',
  rightUpperLeg: 'RightUpLeg',
  leftLowerLeg: 'LeftLeg',
  rightLowerLeg: 'RightLeg',
  leftFoot: 'LeftFoot',
  rightFoot: 'RightFoot',
  leftToes: 'LeftToeBase',
  rightToes: 'RightToeBase',
  leftThumbMetacarpal: 'LeftHandThumb1',
  leftThumbProximal: 'LeftHandThumb2',
  leftThumbDistal: 'LeftHandThumb3',
  leftIndexProximal: 'LeftHandIndex1',
  leftIndexIntermediate: 'LeftHandIndex2',
  leftIndexDistal: 'LeftHandIndex3',
  leftMiddleProximal: 'LeftHandMiddle1',
  leftMiddleIntermediate: 'LeftHandMiddle2',
  leftMiddleDistal: 'LeftHandMiddle3',
  leftRingProximal: 'LeftHandRing1',
  leftRingIntermediate: 'LeftHandRing2',
  leftRingDistal: 'LeftHandRing3',
  leftLittleProximal: 'LeftHandPinky1',
  leftLittleIntermediate: 'LeftHandPinky2',
  leftLittleDistal: 'LeftHandPinky3',
  rightThumbMetacarpal: 'RightHandThumb1',
  rightThumbProximal: 'RightHandThumb2',
  rightThumbDistal: 'RightHandThumb3',
  rightIndexProximal: 'RightHandIndex1',
  rightIndexIntermediate: 'RightHandIndex2',
  rightIndexDistal: 'RightHandIndex3',
  rightMiddleProximal: 'RightHandMiddle1',
  rightMiddleIntermediate: 'RightHandMiddle2',
  rightMiddleDistal: 'RightHandMiddle3',
  rightRingProximal: 'RightHandRing1',
  rightRingIntermediate: 'RightHandRing2',
  rightRingDistal: 'RightHandRing3',
  rightLittleProximal: 'RightHandPinky1',
  rightLittleIntermediate: 'RightHandPinky2',
  rightLittleDistal: 'RightHandPinky3',
}

export class RigLoader {
  private fbxCache = new Map<string, THREE.Group>()
  private gltfCache = new Map<string, THREE.Object3D>()

  async loadActor(spec: ActorSpec): Promise<LoadedActor> {
    const modelUrl = spec.model || '/models/anime_female.fbx'
    const ext = modelUrl.split('?')[0].split('.').pop()?.toLowerCase() || 'fbx'

    let modelRoot: THREE.Object3D
    const vrmMappedBones = new Map<StandardBoneName, THREE.Bone>()

    if (ext === 'vrm') {
      const gltfLoader = new GLTFLoader()
      gltfLoader.register((parser) => new VRMLoaderPlugin(parser))
      const gltf = await gltfLoader.loadAsync(modelUrl)
      const vrm = gltf.userData.vrm
      if (vrm) {
        VRMUtils.rotateVRM0(vrm)
        modelRoot = vrm.scene
        if (vrm.humanoid) {
          for (const [vrmBoneName, stdName] of Object.entries(VRM_BONE_TO_STD)) {
            const node = vrm.humanoid.getNormalizedBoneNode?.(vrmBoneName) || vrm.humanoid.getRawBoneNode?.(vrmBoneName)
            if (node && stdName) {
              vrmMappedBones.set(stdName, node as THREE.Bone)
            }
          }
        }
      } else {
        modelRoot = gltf.scene
      }
    } else if (ext === 'glb' || ext === 'gltf') {
      let template = this.gltfCache.get(modelUrl)
      if (!template) {
        const gltfLoader = new GLTFLoader()
        const gltf = await gltfLoader.loadAsync(modelUrl)
        template = gltf.scene
        this.gltfCache.set(modelUrl, template)
      }
      modelRoot = SkeletonUtils.clone(template)
    } else {
      let template = this.fbxCache.get(modelUrl)
      if (!template) {
        const fbxLoader = new FBXLoader()
        template = await fbxLoader.loadAsync(modelUrl)
        this.fbxCache.set(modelUrl, template)
      }
      modelRoot = SkeletonUtils.clone(template)
    }

    const skinnedMeshes: THREE.SkinnedMesh[] = []
    const originalMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>()
    const rawBones = new Map<string, THREE.Bone>()

    modelRoot.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (mesh.isMesh) {
        if (/lod[1-9]|_lod_[1-9]/i.test(mesh.name) || (mesh.parent && /lod[1-9]|_lod_[1-9]/i.test(mesh.parent.name))) {
          mesh.visible = false
          return
        }
        mesh.castShadow = true
        mesh.receiveShadow = true
        mesh.frustumCulled = false
        originalMaterials.set(mesh, mesh.material)
      }
      const sm = obj as THREE.SkinnedMesh
      if (sm.isSkinnedMesh) {
        skinnedMeshes.push(sm)
        for (const b of sm.skeleton.bones) {
          rawBones.set(b.name.toLowerCase(), b)
        }
      }
      if ((obj as THREE.Bone).isBone) {
        rawBones.set(obj.name.toLowerCase(), obj as THREE.Bone)
      }
    })

    // Map standard bones
    const bones = new Map<StandardBoneName, THREE.Bone>(vrmMappedBones)
    const strippedLookup = new Map<string, THREE.Bone>()
    for (const [rawLower, bone] of rawBones.entries()) {
      strippedLookup.set(stripBonePrefix(rawLower), bone)
      strippedLookup.set(stripBonePrefix(rawLower).replace(/_/g, ''), bone)
    }

    for (const std of STANDARD_BONES) {
      if (bones.has(std)) continue
      const aliases = BONE_ALIASES[std]
      for (const alias of aliases) {
        const clean = alias.trim().toLowerCase()
        const found = strippedLookup.get(clean) || strippedLookup.get(clean.replace(/_/g, ''))
        if (found) {
          bones.set(std, found)
          break
        }
      }
    }

    // Measure rest bounding box height and normalize so standing height == height_cm (1 unit = 1 cm)
    const targetHeightCm = spec.height_cm ?? 170
    modelRoot.position.set(0, 0, 0)
    modelRoot.rotation.set(0, 0, 0)
    modelRoot.scale.set(1, 1, 1)
    modelRoot.updateMatrixWorld(true)

    const bbox = measureActorBounds(modelRoot, bones)
    const rawHeight = Math.max(bbox.max.y - bbox.min.y, 1e-3)
    const scaleFactor = targetHeightCm / rawHeight

    const [sx, sy, sz] = spec.body_scale ?? [1, 1, 1]
    modelRoot.scale.set(scaleFactor * sx, scaleFactor * sy, scaleFactor * sz)
    modelRoot.updateMatrixWorld(true)

    // Shift modelRoot vertically so rest feet sit cleanly at Y=0 inside root
    const postBox = measureActorBounds(modelRoot, bones)
    modelRoot.position.y -= postBox.min.y
    modelRoot.updateMatrixWorld(true)

    const root = new THREE.Group()
    root.name = `Actor_${spec.id}`
    root.add(modelRoot)

    const proxyGroup = new THREE.Group()
    proxyGroup.name = `Proxies_${spec.id}`
    root.add(proxyGroup)

    // Place at origin with 0 yaw first to capture canonical rest world orientations!
    root.position.set(0, 0, 0)
    root.rotation.set(0, 0, 0)
    root.updateMatrixWorld(true)

    const rest = new Map<StandardBoneName, RestBoneState>()
    for (const [std, bone] of bones.entries()) {
      const worldPos = new THREE.Vector3()
      const worldQuat = new THREE.Quaternion()
      bone.getWorldPosition(worldPos)
      bone.getWorldQuaternion(worldQuat)
      rest.set(std, {
        localPos: bone.position.clone(),
        localQuat: bone.quaternion.clone(),
        localScale: bone.scale.clone(),
        worldPos,
        worldQuat,
      })
    }

    // Now apply requested actor world position & yaw
    if (spec.position_cm) {
      root.position.set(spec.position_cm[0], spec.position_cm[1], spec.position_cm[2])
    }
    if (spec.yaw_deg) {
      root.rotation.y = THREE.MathUtils.degToRad(spec.yaw_deg)
    }
    root.updateMatrixWorld(true)

    const actor: LoadedActor = {
      id: spec.id,
      spec,
      root,
      modelRoot,
      skinnedMeshes,
      bones,
      rawBones,
      rest,
      originalMaterials,
      proxyGroup,
      heightCm: targetHeightCm,
      clayValue: spec.clay_value ?? 0.76,
    }

    if (spec.proxies && spec.proxies.length > 0) {
      attachProxyVolumes(actor, spec.proxies)
    }

    return actor
  }
}

export function resetActorToRestPose(actor: LoadedActor): void {
  for (const [std, state] of actor.rest.entries()) {
    const bone = actor.bones.get(std)
    if (!bone) continue
    bone.position.copy(state.localPos)
    bone.quaternion.copy(state.localQuat)
    bone.scale.copy(state.localScale)
  }
  actor.root.updateMatrixWorld(true)
}

/**
 * Compute accurate world-space bounding box of a posed skinned character by sampling
 * actual bone positions AND mesh bounding boxes (since Three.js Box3.setFromObject
 * on SkinnedMesh uses unposed bind geometry unless bone matrices are sampled).
 */
export function measureActorBounds(rootObj: THREE.Object3D, bones?: Map<StandardBoneName, THREE.Bone>): THREE.Box3 {
  rootObj.updateMatrixWorld(true)
  const box = new THREE.Box3()

  // First try precise skinned vertex sampling (strided for speed)
  let sampledVertices = 0
  const v = new THREE.Vector3()
  rootObj.traverse((child) => {
    const sm = child as THREE.SkinnedMesh
    if (sm.isSkinnedMesh && sm.geometry?.attributes?.position) {
      sm.skeleton?.update()
      const posAttr = sm.geometry.attributes.position
      const step = Math.max(1, Math.floor(posAttr.count / 1200))
      for (let i = 0; i < posAttr.count; i += step) {
        if (typeof sm.getVertexPosition === 'function') {
          sm.getVertexPosition(i, v)
        } else {
          v.fromBufferAttribute(posAttr, i)
        }
        v.applyMatrix4(sm.matrixWorld)
        box.expandByPoint(v)
        sampledVertices++
      }
    }
  })

  if (sampledVertices > 10) {
    return box
  }

  // Fallback to bone positions or static mesh Box3
  if (bones && bones.size > 0) {
    for (const bone of bones.values()) {
      bone.getWorldPosition(v)
      box.expandByPoint(v)
    }
    return box
  }

  return box.setFromObject(rootObj)
}

function attachProxyVolumes(actor: LoadedActor, proxies: ProxyVolumeSpec[]): void {
  for (const p of proxies) {
    const [sx, sy, sz] = p.size_cm
    let geom: THREE.BufferGeometry
    switch (p.shape) {
      case 'cylinder':
        geom = new THREE.CylinderGeometry(sx * 0.5, sz * 0.5, sy, 20)
        break
      case 'cone':
        geom = new THREE.ConeGeometry(sx * 0.5, sy, 20)
        break
      case 'capsule': {
        const r = Math.min(sx, sz) * 0.5
        geom = new THREE.CapsuleGeometry(r, Math.max(0.1, sy - 2 * r), 8, 16)
        break
      }
      case 'sphere':
        geom = new THREE.SphereGeometry(0.5, 20, 16)
        geom.scale(sx, sy, sz)
        break
      case 'box':
      default:
        geom = new THREE.BoxGeometry(sx, sy, sz)
        break
    }

    const grey = p.clay_value ?? Math.max(0.15, actor.clayValue - 0.1)
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(grey, grey, grey),
      roughness: 0.78,
      metalness: 0.02,
    })
    const mesh = new THREE.Mesh(geom, mat)
    mesh.name = `Proxy_${p.id || p.shape}`
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.userData.isProxyVolume = true
    mesh.userData.clayValue = grey

    const targetBone =
      actor.bones.get(p.attach_bone as StandardBoneName) ||
      actor.rawBones.get(p.attach_bone.toLowerCase())

    if (targetBone) {
      // Compensate for modelRoot scale when parenting directly to a scaled bone!
      const worldScale = new THREE.Vector3()
      targetBone.getWorldScale(worldScale)
      const invX = 1 / Math.max(worldScale.x, 1e-5)
      const invY = 1 / Math.max(worldScale.y, 1e-5)
      const invZ = 1 / Math.max(worldScale.z, 1e-5)
      mesh.scale.set(invX, invY, invZ)
      if (p.offset_cm) {
        mesh.position.set(p.offset_cm[0] * invX, p.offset_cm[1] * invY, p.offset_cm[2] * invZ)
      }
      if (p.rotation_deg) {
        mesh.rotation.set(
          THREE.MathUtils.degToRad(p.rotation_deg[0]),
          THREE.MathUtils.degToRad(p.rotation_deg[1]),
          THREE.MathUtils.degToRad(p.rotation_deg[2])
        )
      }
      targetBone.add(mesh)
    } else {
      if (p.offset_cm) mesh.position.set(p.offset_cm[0], p.offset_cm[1], p.offset_cm[2])
      actor.proxyGroup.add(mesh)
    }
  }
}
