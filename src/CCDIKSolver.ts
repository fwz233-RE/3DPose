import * as THREE from 'three'
import type { IKConfig } from './types'

export class CCDIKSolver {
  mesh: THREE.SkinnedMesh
  iks: IKConfig[]

  constructor(mesh: THREE.SkinnedMesh, iks: IKConfig[] = []) {
    this.mesh = mesh
    this.iks = iks
  }

  update(): this {
    for (let i = 0; i < this.iks.length; i++) {
      this.updateOne(this.iks[i])
    }
    return this
  }

  updateOne(ik: IKConfig): this {
    const bones = this.mesh.skeleton.bones
    const effector = bones[ik.effector]
    const target = bones[ik.target]
    if (!effector || !target) return this

    const targetPos = new THREE.Vector3()
    target.updateMatrixWorld(true)
    targetPos.setFromMatrixPosition(target.matrixWorld)

    const links = ik.links
    const iteration = ik.iteration ?? 12

    const linkPos = new THREE.Vector3()
    const invLinkRot = new THREE.Quaternion()
    const effectorVec = new THREE.Vector3()
    const targetVec = new THREE.Vector3()
    const axis = new THREE.Vector3()
    const rot = new THREE.Quaternion()

    for (let i = 0; i < iteration; i++) {
      let rotated = false

      for (let j = 0; j < links.length; j++) {
        const link = bones[links[j].index]
        if (!link || links[j].enabled === false) break

        link.updateMatrixWorld(true)
        effector.updateMatrixWorld(true)

        linkPos.setFromMatrixPosition(link.matrixWorld)
        invLinkRot.setFromRotationMatrix(link.matrixWorld).invert()

        effectorVec.setFromMatrixPosition(effector.matrixWorld)
        effectorVec.sub(linkPos).applyQuaternion(invLinkRot).normalize()

        targetVec.copy(targetPos).sub(linkPos).applyQuaternion(invLinkRot).normalize()

        let cosAngle = targetVec.dot(effectorVec)
        cosAngle = Math.max(-1.0, Math.min(1.0, cosAngle))
        let angle = Math.acos(cosAngle)

        if (angle < 1.0e-5) continue
        if (ik.minAngle !== undefined && angle < ik.minAngle) angle = ik.minAngle
        if (ik.maxAngle !== undefined && angle > ik.maxAngle) angle = ik.maxAngle

        axis.crossVectors(effectorVec, targetVec)
        if (axis.lengthSq() < 1e-10) continue
        axis.normalize()

        rot.setFromAxisAngle(axis, angle)
        link.quaternion.multiply(rot)

        const { limitation, rotationMin, rotationMax } = links[j]
        if (limitation !== undefined) {
          let w = link.quaternion.w
          if (w > 1.0) w = 1.0
          const c = Math.sqrt(Math.max(0, 1 - w * w))
          link.quaternion.set(limitation.x * c, limitation.y * c, limitation.z * c, w)
        }
        if (rotationMin !== undefined) {
          const v = new THREE.Vector3().setFromEuler(link.rotation)
          link.rotation.setFromVector3(v.max(rotationMin))
        }
        if (rotationMax !== undefined) {
          const v = new THREE.Vector3().setFromEuler(link.rotation)
          link.rotation.setFromVector3(v.min(rotationMax))
        }

        link.updateMatrixWorld(true)
        rotated = true
      }

      if (!rotated) break
    }

    return this
  }
}
