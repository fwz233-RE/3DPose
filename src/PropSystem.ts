import * as THREE from 'three'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { LoadedActor } from './RigLoader'
import type { PropPrimitivePart, PropSpec, StandardBoneName } from './types'

export class PropSystem {
  private gltfLoader = new GLTFLoader()
  private fbxLoader = new FBXLoader()

  async buildProp(
    spec: PropSpec,
    actors: Map<string, LoadedActor>,
    scene: THREE.Scene
  ): Promise<THREE.Object3D> {
    const propRoot = new THREE.Group()
    propRoot.name = `Prop_${spec.id}`
    const defaultGrey = spec.clay_value ?? 0.58
    propRoot.userData.isProp = true
    propRoot.userData.clayValue = defaultGrey

    if (spec.model) {
      const ext = spec.model.split('?')[0].split('.').pop()?.toLowerCase() || 'glb'
      let loadedObj: THREE.Object3D
      if (ext === 'fbx') {
        loadedObj = await this.fbxLoader.loadAsync(spec.model)
      } else {
        const gltf = await this.gltfLoader.loadAsync(spec.model)
        loadedObj = gltf.scene
      }

      loadedObj.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(loadedObj)
      const size = new THREE.Vector3()
      const center = new THREE.Vector3()
      box.getSize(size)
      box.getCenter(center)

      if (spec.target_length_cm && spec.target_length_cm > 0) {
        const longest = Math.max(size.x, size.y, size.z, 1e-4)
        const s = spec.target_length_cm / longest
        loadedObj.scale.multiplyScalar(s)
        loadedObj.position.sub(center.multiplyScalar(s))
      }

      loadedObj.traverse((child) => {
        const mesh = child as THREE.Mesh
        if (mesh.isMesh) {
          mesh.castShadow = true
          mesh.receiveShadow = true
          mesh.userData.clayValue = defaultGrey
        }
      })
      propRoot.add(loadedObj)
    } else if (spec.primitives && spec.primitives.length > 0) {
      for (const part of spec.primitives) {
        const mesh = buildPrimitiveMesh(part, defaultGrey)
        propRoot.add(mesh)
      }
    }

    if (spec.attach) {
      const actor = actors.get(spec.attach.actor_id)
      const bone =
        actor?.bones.get(spec.attach.bone as StandardBoneName) ||
        actor?.rawBones.get(spec.attach.bone.toLowerCase())

      if (actor && bone) {
        bone.updateMatrixWorld(true)
        const boneWorldScale = new THREE.Vector3()
        bone.getWorldScale(boneWorldScale)
        // Compensate for modelRoot scale so 1 unit inside propRoot == 1.0 cm in world space!
        const invX = 1 / Math.max(boneWorldScale.x, 1e-5)
        const invY = 1 / Math.max(boneWorldScale.y, 1e-5)
        const invZ = 1 / Math.max(boneWorldScale.z, 1e-5)

        const socketWrapper = new THREE.Group()
        socketWrapper.scale.set(invX, invY, invZ)
        if (spec.attach.offset_cm) {
          propRoot.position.set(
            spec.attach.offset_cm[0],
            spec.attach.offset_cm[1],
            spec.attach.offset_cm[2]
          )
        }
        if (spec.attach.rotation_deg) {
          propRoot.rotation.set(
            THREE.MathUtils.degToRad(spec.attach.rotation_deg[0]),
            THREE.MathUtils.degToRad(spec.attach.rotation_deg[1]),
            THREE.MathUtils.degToRad(spec.attach.rotation_deg[2])
          )
        }
        socketWrapper.add(propRoot)
        bone.add(socketWrapper)
        bone.updateMatrixWorld(true)
        return propRoot
      }
    }

    if (spec.position_cm) {
      propRoot.position.set(spec.position_cm[0], spec.position_cm[1], spec.position_cm[2])
    }
    if (spec.rotation_deg) {
      propRoot.rotation.set(
        THREE.MathUtils.degToRad(spec.rotation_deg[0]),
        THREE.MathUtils.degToRad(spec.rotation_deg[1]),
        THREE.MathUtils.degToRad(spec.rotation_deg[2])
      )
    }
    scene.add(propRoot)
    propRoot.updateMatrixWorld(true)
    return propRoot
  }
}

function buildPrimitiveMesh(part: PropPrimitivePart, fallbackGrey: number): THREE.Mesh {
  const [sx, sy, sz] = part.size_cm
  let geom: THREE.BufferGeometry
  switch (part.shape) {
    case 'cylinder':
      geom = new THREE.CylinderGeometry(sx * 0.5, sz * 0.5, sy, 24)
      break
    case 'cone':
      geom = new THREE.ConeGeometry(sx * 0.5, sy, 24)
      break
    case 'capsule': {
      const r = Math.min(sx, sz) * 0.5
      geom = new THREE.CapsuleGeometry(r, Math.max(0.1, sy - 2 * r), 8, 18)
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

  const grey = part.clay_value ?? fallbackGrey
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(grey, grey, grey),
    roughness: 0.65,
    metalness: 0.08,
  })
  const mesh = new THREE.Mesh(geom, mat)
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.userData.clayValue = grey

  if (part.offset_cm) {
    mesh.position.set(part.offset_cm[0], part.offset_cm[1], part.offset_cm[2])
  }
  if (part.rotation_deg) {
    mesh.rotation.set(
      THREE.MathUtils.degToRad(part.rotation_deg[0]),
      THREE.MathUtils.degToRad(part.rotation_deg[1]),
      THREE.MathUtils.degToRad(part.rotation_deg[2])
    )
  }
  return mesh
}
