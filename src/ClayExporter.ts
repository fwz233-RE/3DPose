import * as THREE from 'three'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { measureActorBounds, type LoadedActor } from './RigLoader'
import type { RenderedShotOutput, RenderPassKind, StandardBoneName } from './types'

const OPENPOSE_STD_JOINTS: Array<[StandardBoneName, number, boolean]> = [
  ['Head', 0xff0000, false],
  ['Neck', 0xff8800, false],
  ['RightArm', 0xffaa00, false],
  ['RightForeArm', 0xffff00, false],
  ['RightHand', 0xaaff00, false],
  ['LeftArm', 0x55ff00, false],
  ['LeftForeArm', 0x00ff00, false],
  ['LeftHand', 0x00ff55, false],
  ['RightUpLeg', 0x00ffaa, false],
  ['RightLeg', 0x00ffff, false],
  ['RightFoot', 0x00aaff, false],
  ['LeftUpLeg', 0x0055ff, false],
  ['LeftLeg', 0x0000ff, false],
  ['LeftFoot', 0x5500ff, false],
  // Fingers
  ['LeftHandThumb1', 0xff3300, true],
  ['LeftHandThumb2', 0xff6600, true],
  ['LeftHandThumb3', 0xff9900, true],
  ['LeftHandIndex1', 0xcccc00, true],
  ['LeftHandIndex2', 0x80cc00, true],
  ['LeftHandIndex3', 0x00ff19, true],
  ['LeftHandMiddle1', 0x00ff66, true],
  ['LeftHandMiddle2', 0x00ffb3, true],
  ['LeftHandMiddle3', 0x00ffff, true],
  ['LeftHandRing1', 0x0066ff, true],
  ['LeftHandRing2', 0x3300ff, true],
  ['LeftHandRing3', 0x7f00ff, true],
  ['LeftHandPinky1', 0xcc00ff, true],
  ['LeftHandPinky2', 0xff0099, true],
  ['LeftHandPinky3', 0xff004d, true],
  ['RightHandThumb1', 0xff3300, true],
  ['RightHandThumb2', 0xff6600, true],
  ['RightHandThumb3', 0xff9900, true],
  ['RightHandIndex1', 0xcccc00, true],
  ['RightHandIndex2', 0x80cc00, true],
  ['RightHandIndex3', 0x00ff19, true],
  ['RightHandMiddle1', 0x00ff66, true],
  ['RightHandMiddle2', 0x00ffb3, true],
  ['RightHandMiddle3', 0x00ffff, true],
  ['RightHandRing1', 0x0066ff, true],
  ['RightHandRing2', 0x3300ff, true],
  ['RightHandRing3', 0x7f00ff, true],
  ['RightHandPinky1', 0xcc00ff, true],
  ['RightHandPinky2', 0xff0099, true],
  ['RightHandPinky3', 0xff004d, true],
]

const OPENPOSE_STD_LINKS: Array<[StandardBoneName, StandardBoneName, number, boolean]> = [
  ['Neck', 'Head', 0x000099, false],
  ['Neck', 'RightArm', 0x990000, false],
  ['RightArm', 'RightForeArm', 0x994400, false],
  ['RightForeArm', 'RightHand', 0x996600, false],
  ['Neck', 'LeftArm', 0x992200, false],
  ['LeftArm', 'LeftForeArm', 0x667700, false],
  ['LeftForeArm', 'LeftHand', 0x339900, false],
  ['Neck', 'RightUpLeg', 0x009900, false],
  ['RightUpLeg', 'RightLeg', 0x009933, false],
  ['RightLeg', 'RightFoot', 0x009966, false],
  ['Neck', 'LeftUpLeg', 0x009999, false],
  ['LeftUpLeg', 'LeftLeg', 0x006699, false],
  ['LeftLeg', 'LeftFoot', 0x003399, false],
  // Left fingers
  ['LeftHand', 'LeftHandThumb1', 0xff0000, true],
  ['LeftHandThumb1', 'LeftHandThumb2', 0xff3300, true],
  ['LeftHandThumb2', 'LeftHandThumb3', 0xff6600, true],
  ['LeftHand', 'LeftHandIndex1', 0xcccc00, true],
  ['LeftHandIndex1', 'LeftHandIndex2', 0x80cc00, true],
  ['LeftHandIndex2', 'LeftHandIndex3', 0x00ff19, true],
  ['LeftHand', 'LeftHandMiddle1', 0x00ff66, true],
  ['LeftHandMiddle1', 'LeftHandMiddle2', 0x00ffb3, true],
  ['LeftHandMiddle2', 'LeftHandMiddle3', 0x00ffff, true],
  ['LeftHand', 'LeftHandRing1', 0x0066ff, true],
  ['LeftHandRing1', 'LeftHandRing2', 0x3300ff, true],
  ['LeftHandRing2', 'LeftHandRing3', 0x7f00ff, true],
  ['LeftHand', 'LeftHandPinky1', 0xcc00ff, true],
  ['LeftHandPinky1', 'LeftHandPinky2', 0xff0099, true],
  ['LeftHandPinky2', 'LeftHandPinky3', 0xff004d, true],
  // Right fingers
  ['RightHand', 'RightHandThumb1', 0xff0000, true],
  ['RightHandThumb1', 'RightHandThumb2', 0xff3300, true],
  ['RightHandThumb2', 'RightHandThumb3', 0xff6600, true],
  ['RightHand', 'RightHandIndex1', 0xcccc00, true],
  ['RightHandIndex1', 'RightHandIndex2', 0x80cc00, true],
  ['RightHandIndex2', 'RightHandIndex3', 0x00ff19, true],
  ['RightHand', 'RightHandMiddle1', 0x00ff66, true],
  ['RightHandMiddle1', 'RightHandMiddle2', 0x00ffb3, true],
  ['RightHandMiddle2', 'RightHandMiddle3', 0x00ffff, true],
  ['RightHand', 'RightHandRing1', 0x0066ff, true],
  ['RightHandRing1', 'RightHandRing2', 0x3300ff, true],
  ['RightHandRing2', 'RightHandRing3', 0x7f00ff, true],
  ['RightHand', 'RightHandPinky1', 0xcc00ff, true],
  ['RightHandPinky1', 'RightHandPinky2', 0xff0099, true],
  ['RightHandPinky2', 'RightHandPinky3', 0xff004d, true],
]

export class ClayExporter {
  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private groundMesh: THREE.Mesh,
    private gridHelper: THREE.GridHelper
  ) {}

  renderPass(
    pass: RenderPassKind,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    actors: Map<string, LoadedActor>,
    props: Map<string, THREE.Object3D>,
    stageBoxes: THREE.Object3D[],
    stageBgGrey: number
  ): string {
    this.renderer.setPixelRatio(1)
    this.renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()

    const savedMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>()
    const tempDisposables: Array<{ dispose: () => void }> = []
    const tempSceneObjects: THREE.Object3D[] = []

    const saveAndSwap = (root: THREE.Object3D, makeMat: (mesh: THREE.Mesh) => THREE.Material) => {
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh
        if (mesh.isMesh) {
          if (!savedMaterials.has(mesh)) {
            savedMaterials.set(mesh, mesh.material)
          }
          const m = makeMat(mesh)
          tempDisposables.push(m)
          mesh.material = m
        }
      })
    }

    const prevBg = this.scene.background
    const prevGroundVis = this.groundMesh.visible
    const prevGridVis = this.gridHelper.visible

    try {
      if (pass === 'clay') {
        this.scene.background = new THREE.Color(stageBgGrey, stageBgGrey, stageBgGrey)
        for (const actor of actors.values()) {
          const baseColor = actor.spec.clay_color
            ? new THREE.Color(actor.spec.clay_color)
            : new THREE.Color(actor.clayValue, actor.clayValue, actor.clayValue)
          saveAndSwap(actor.root, (mesh) => {
            const g = mesh.userData.clayValue as number | undefined
            const col = g !== undefined ? new THREE.Color(g, g, g) : baseColor
            return new THREE.MeshStandardMaterial({
              color: col,
              roughness: 0.72,
              metalness: 0.04,
              side: THREE.DoubleSide,
            })
          })
        }
        for (const prop of props.values()) {
          saveAndSwap(prop, (mesh) => {
            const g = (mesh.userData.clayValue as number | undefined) ?? (prop.userData.clayValue as number | undefined) ?? 0.55
            return new THREE.MeshStandardMaterial({
              color: new THREE.Color(g, g, g),
              roughness: 0.55,
              metalness: 0.12,
              side: THREE.DoubleSide,
            })
          })
        }
      } else if (pass === 'regular') {
        this.scene.background = new THREE.Color(stageBgGrey, stageBgGrey, stageBgGrey)
      } else if (pass === 'normal') {
        this.scene.background = new THREE.Color(0x8080ff)
        this.groundMesh.visible = false
        this.gridHelper.visible = false
        const makeNormal = () => new THREE.MeshNormalMaterial({ side: THREE.DoubleSide })
        for (const actor of actors.values()) saveAndSwap(actor.root, makeNormal)
        for (const prop of props.values()) saveAndSwap(prop, makeNormal)
        for (const box of stageBoxes) saveAndSwap(box, makeNormal)
      } else if (pass === 'depth') {
        this.scene.background = new THREE.Color(0x000000)
        this.groundMesh.visible = false
        this.gridHelper.visible = false

        // Compute dynamic near/far depth range around all actors from current camera!
        const allBounds = new THREE.Box3()
        for (const a of actors.values()) allBounds.union(measureActorBounds(a.modelRoot, a.bones))
        for (const p of props.values()) allBounds.union(new THREE.Box3().setFromObject(p))

        let minD = 50
        let maxD = 400
        if (!allBounds.isEmpty()) {
          const corners = [
            new THREE.Vector3(allBounds.min.x, allBounds.min.y, allBounds.min.z),
            new THREE.Vector3(allBounds.max.x, allBounds.min.y, allBounds.min.z),
            new THREE.Vector3(allBounds.min.x, allBounds.max.y, allBounds.min.z),
            new THREE.Vector3(allBounds.min.x, allBounds.min.y, allBounds.max.z),
            new THREE.Vector3(allBounds.max.x, allBounds.max.y, allBounds.max.z),
          ]
          const dists = corners.map((c) => c.distanceTo(camera.position))
          minD = Math.max(5, Math.min(...dists) - 12)
          maxD = Math.max(minD + 30, Math.max(...dists) + 15)
        }

        const makeLinearDepth = () => {
          const mat = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide })
          mat.onBeforeCompile = (shader) => {
            shader.uniforms.minRange = { value: minD }
            shader.uniforms.maxRange = { value: maxD }
            shader.vertexShader = shader.vertexShader
              .replace('#include <common>', '#include <common>\nvarying float vViewZDepth;')
              .replace('#include <project_vertex>', '#include <project_vertex>\nvViewZDepth = -mvPosition.z;')
            shader.fragmentShader = shader.fragmentShader
              .replace(
                '#include <common>',
                '#include <common>\nuniform float minRange;\nuniform float maxRange;\nvarying float vViewZDepth;'
              )
              .replace(
                'gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );',
                'float lin = 1.0 - clamp((vViewZDepth - minRange) / max(maxRange - minRange, 1.0), 0.0, 1.0);\ngl_FragColor = vec4(vec3(lin), 1.0);'
              )
          }
          return mat
        }

        for (const actor of actors.values()) saveAndSwap(actor.root, makeLinearDepth)
        for (const prop of props.values()) saveAndSwap(prop, makeLinearDepth)
        for (const box of stageBoxes) saveAndSwap(box, makeLinearDepth)
      } else if (pass === 'openpose') {
        this.scene.background = new THREE.Color(0x000000)
        this.groundMesh.visible = false
        this.gridHelper.visible = false
        // Render actors as pure black depth-occluding silhouettes so back limbs don't draw on top of front torso, or hide mesh for standard transparent skeleton:
        const blackOccluder = () =>
          new THREE.MeshBasicMaterial({ color: 0x000000, colorWrite: false, depthWrite: true })
        for (const actor of actors.values()) {
          // Hide actor mesh for classic clean OpenPose skeleton while drawing 3D depth-sorted joints
          actor.modelRoot.visible = false
          actor.proxyGroup.visible = false
          const jointPositions = new Map<StandardBoneName, THREE.Vector3>()

          for (const [boneName, color, isFinger] of OPENPOSE_STD_JOINTS) {
            const b = actor.bones.get(boneName)
            if (!b) continue
            const wp = new THREE.Vector3()
            b.getWorldPosition(wp)
            jointPositions.set(boneName, wp)

            const radius = isFinger ? 0.55 : 1.4
            const sg = new THREE.SphereGeometry(radius, 12, 12)
            const sm = new THREE.MeshBasicMaterial({ color })
            const sp = new THREE.Mesh(sg, sm)
            sp.position.copy(wp)
            this.scene.add(sp)
            tempSceneObjects.push(sp)
            tempDisposables.push(sg, sm)
          }

          for (const [b1, b2, color, isFinger] of OPENPOSE_STD_LINKS) {
            const p1 = jointPositions.get(b1)
            const p2 = jointPositions.get(b2)
            if (!p1 || !p2) continue
            const lg = new LineGeometry()
            lg.setPositions([p1.x, p1.y, p1.z, p2.x, p2.y, p2.z])
            const lm = new LineMaterial({
              color,
              linewidth: isFinger ? 0.8 : 2.0,
              worldUnits: true,
            })
            lm.resolution.set(width, height)
            const ln = new Line2(lg, lm)
            ln.computeLineDistances()
            this.scene.add(ln)
            tempSceneObjects.push(ln)
            tempDisposables.push(lg, lm)
          }
        }
        void blackOccluder
      }

      this.renderer.render(this.scene, camera)
      return this.renderer.domElement.toDataURL('image/png')
    } finally {
      for (const obj of tempSceneObjects) this.scene.remove(obj)
      for (const [mesh, origMat] of savedMaterials.entries()) mesh.material = origMat
      for (const d of tempDisposables) d.dispose()
      for (const actor of actors.values()) {
        actor.modelRoot.visible = true
        actor.proxyGroup.visible = true
      }
      this.scene.background = prevBg
      this.groundMesh.visible = prevGroundVis
      this.gridHelper.visible = prevGridVis
    }
  }

  async buildContactSheet(shots: RenderedShotOutput[]): Promise<string | undefined> {
    if (shots.length === 0) return undefined
    const cols = shots.length === 1 ? 1 : shots.length <= 4 ? 2 : 3
    const rows = Math.ceil(shots.length / cols)
    const cellW = 520
    const cellH = 380
    const headerH = 34

    const canvas = document.createElement('canvas')
    canvas.width = cols * cellW
    canvas.height = rows * (cellH + headerH)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#14161a'
    ctx.fillRect(0, 0, canvas.width, canvas.height)

    for (let i = 0; i < shots.length; i++) {
      const shot = shots[i]
      const col = i % cols
      const row = Math.floor(i / cols)
      const x0 = col * cellW
      const y0 = row * (cellH + headerH)

      const imgSrc =
        shot.images.clay || shot.images.regular || shot.images.depth || shot.images.openpose
      if (imgSrc) {
        const img = await loadHtmlImage(imgSrc)
        const scale = Math.min((cellW - 12) / img.width, (cellH - 12) / img.height)
        const dw = img.width * scale
        const dh = img.height * scale
        ctx.drawImage(img, x0 + (cellW - dw) * 0.5, y0 + headerH + (cellH - dh) * 0.5, dw, dh)
      }

      // Header bar with Shot ID, focal length, and diagnostic status
      ctx.fillStyle = '#1f232b'
      ctx.fillRect(x0 + 4, y0 + 4, cellW - 8, headerH - 6)
      const ok = shot.diagnostic.passed && !shot.diagnostic.axis_180_warning
      ctx.fillStyle = ok ? '#3fb950' : '#f0883e'
      ctx.font = 'bold 14px Consolas, monospace'
      const badge = ok ? 'PASS' : 'WARN'
      ctx.fillText(
        `[${badge}] ${shot.shot_id} | ${shot.focal_mm}mm | ${shot.width}x${shot.height}`,
        x0 + 12,
        y0 + 23
      )
    }

    return canvas.toDataURL('image/png')
  }
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}
