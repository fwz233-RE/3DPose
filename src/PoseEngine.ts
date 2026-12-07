import * as THREE from 'three'
import { evaluateShotDiagnostics, setupShotCamera } from './CameraDiagnostics'
import { ClayExporter } from './ClayExporter'
import { applyFootwearAndGrounding, solveSceneConstraints } from './ConstraintSolver'
import { PropSystem } from './PropSystem'
import { applyActorPoseSpec } from './Retargeter'
import { RigLoader, type LoadedActor } from './RigLoader'
import {
  STANDARD_BONES,
  type ActorSpec,
  type ProfileSpec,
  type PropSpec,
  type RenderBatchResult,
  type RenderedShotOutput,
  type SceneSpec,
  type StageSpec,
} from './types'

export class PoseEngine {
  public scene: THREE.Scene
  public renderer: THREE.WebGLRenderer
  private groundMesh: THREE.Mesh
  private gridHelper: THREE.GridHelper
  private lightsGroup: THREE.Group
  private dynamicGroup: THREE.Group
  private rigLoader = new RigLoader()
  private propSystem = new PropSystem()
  private exporter: ClayExporter

  constructor(container: HTMLElement) {
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0xd6d6d8)

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
    })
    this.renderer.setSize(1280, 720, false)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    container.appendChild(this.renderer.domElement)

    const groundGeo = new THREE.PlaneGeometry(4000, 4000)
    const groundMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0.72, 0.72, 0.74),
      roughness: 0.92,
      metalness: 0.0,
    })
    this.groundMesh = new THREE.Mesh(groundGeo, groundMat)
    this.groundMesh.rotation.x = -Math.PI / 2
    this.groundMesh.receiveShadow = true
    this.scene.add(this.groundMesh)

    this.gridHelper = new THREE.GridHelper(1000, 20, 0x888888, 0xaaaaaa)
    this.gridHelper.visible = false
    this.scene.add(this.gridHelper)

    this.lightsGroup = new THREE.Group()
    this.scene.add(this.lightsGroup)

    this.dynamicGroup = new THREE.Group()
    this.scene.add(this.dynamicGroup)

    this.exporter = new ClayExporter(this.renderer, this.scene, this.groundMesh, this.gridHelper)
    this.configureStage({})
  }

  private configureStage(stage: StageSpec): void {
    const bg = stage.background_grey ?? 0.84
    const gg = stage.ground_grey ?? 0.74
    this.scene.background = new THREE.Color(bg, bg, bg)
    ;(this.groundMesh.material as THREE.MeshStandardMaterial).color.setRGB(gg, gg, gg)
    this.groundMesh.visible = stage.show_ground !== false
    this.gridHelper.visible = Boolean(stage.show_grid)

    this.lightsGroup.clear()
    const preset = stage.light_preset || 'studio'

    const hemi = new THREE.HemisphereLight(
      0xffffff,
      0x555560,
      preset === 'rim_noir' ? 0.35 : preset === 'rembrandt' ? 0.5 : 0.72
    )
    this.lightsGroup.add(hemi)

    const key = new THREE.DirectionalLight(0xffffff, preset === 'rim_noir' ? 0.9 : 1.25)
    if (preset === 'rembrandt') key.position.set(180, 280, 170)
    else if (preset === 'rim_noir') key.position.set(-200, 240, -220)
    else if (preset === 'overhead') key.position.set(30, 420, 60)
    else key.position.set(160, 310, 240)

    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    key.shadow.camera.near = 20
    key.shadow.camera.far = 1500
    const d = 350
    key.shadow.camera.left = -d
    key.shadow.camera.right = d
    key.shadow.camera.top = d
    key.shadow.camera.bottom = -d
    key.shadow.bias = -0.0005
    this.lightsGroup.add(key)

    const fill = new THREE.DirectionalLight(0xf4f7ff, preset === 'rim_noir' ? 0.25 : 0.48)
    fill.position.set(-220, 170, 180)
    this.lightsGroup.add(fill)

    const rim = new THREE.DirectionalLight(0xffffff, preset === 'rim_noir' ? 1.35 : 0.65)
    rim.position.set(0, 240, -260)
    this.lightsGroup.add(rim)
  }

  private clearDynamicScene(): void {
    this.dynamicGroup.clear()
  }

  /**
   * Merge optional external `ProfileSpec` (cast & props_catalog) into raw `SceneSpec`
   * so the core engine stays 100% project-agnostic.
   */
  private mergeProfile(spec: SceneSpec): { actors: ActorSpec[]; props: PropSpec[] } {
    const profile: ProfileSpec | undefined = spec.profile
    const mergedActors: ActorSpec[] = spec.actors.map((a) => {
      const castBase = (a.cast_id && profile?.cast?.[a.cast_id]) || profile?.cast?.[a.id]
      if (!castBase) return a
      return {
        ...castBase,
        ...a,
        footwear: { ...castBase.footwear, ...a.footwear },
        proxies: a.proxies ?? castBase.proxies,
        pose: a.pose ?? castBase.pose,
      }
    })

    const mergedProps: PropSpec[] = (spec.props || []).map((p) => {
      const catBase = (p.catalog_id && profile?.props_catalog?.[p.catalog_id]) || profile?.props_catalog?.[p.id]
      if (!catBase) return p
      return {
        ...catBase,
        ...p,
        attach: p.attach ?? catBase.attach,
      }
    })

    return { actors: mergedActors, props: mergedProps }
  }

  async renderScene(spec: SceneSpec): Promise<RenderBatchResult> {
    this.clearDynamicScene()
    const stage = spec.stage || {}
    this.configureStage(stage)
    const stageBgGrey = stage.background_grey ?? 0.84

    // 1. Build static stage boxes (walls, tables, steps, blocks)
    const stageBoxes: THREE.Object3D[] = []
    for (const b of stage.boxes || []) {
      const geo = new THREE.BoxGeometry(b.size_cm[0], b.size_cm[1], b.size_cm[2])
      const g = b.clay_value ?? 0.64
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(g, g, g),
        roughness: 0.85,
        metalness: 0.02,
      })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.position.set(b.position_cm[0], b.position_cm[1], b.position_cm[2])
      if (b.yaw_deg) mesh.rotation.y = THREE.MathUtils.degToRad(b.yaw_deg)
      mesh.castShadow = true
      mesh.receiveShadow = true
      this.dynamicGroup.add(mesh)
      stageBoxes.push(mesh)
    }

    const { actors: actorSpecs, props: propSpecs } = this.mergeProfile(spec)

    // 2. Load actors, apply poses, and apply parametric footwear + floor grounding
    const actors = new Map<string, LoadedActor>()
    for (let i = 0; i < actorSpecs.length; i++) {
      const aSpec = actorSpecs[i]
      // Give distinct default grey values when multiple actors share a scene
      if (aSpec.clay_value === undefined && !aSpec.clay_color) {
        aSpec.clay_value = i === 0 ? 0.80 : i === 1 ? 0.48 : Math.max(0.3, 0.75 - i * 0.16)
      }
      const actor = await this.rigLoader.loadActor(aSpec)
      this.dynamicGroup.add(actor.root)
      await applyActorPoseSpec(actor, aSpec.pose)
      applyFootwearAndGrounding(actor, aSpec.footwear)
      actors.set(actor.id, actor)
    }

    // 3. Load & attach metric props (before IK constraints so actors can ik_pin onto props too!)
    const props = new Map<string, THREE.Object3D>()
    for (const pSpec of propSpecs) {
      const propObj = await this.propSystem.buildProp(pSpec, actors, this.dynamicGroup as unknown as THREE.Scene)
      props.set(pSpec.id, propObj)
    }

    // 4. Solve multi-actor / actor-prop spatial & IK constraints, then re-verify grounding if needed
    if (spec.constraints && spec.constraints.length > 0) {
      solveSceneConstraints(actors, props, spec.constraints)
      for (const actor of actors.values()) {
        if ((actor.spec.footwear?.ground_snap ?? 'floor') !== 'none') {
          applyFootwearAndGrounding(actor, {
            ...actor.spec.footwear,
            // Don't double-apply ankle pitch, only re-snap Y to ground!
            ankle_pitch_deg: 0,
            toe_bend_deg: 0,
          })
        }
      }
    }

    // 5. Render all requested camera shots & passes + run geometric diagnostics
    const renderedShots: RenderedShotOutput[] = []
    const prevCameraSideSign = { value: null as number | null }
    const allWarnings: string[] = []

    for (const shot of spec.shots) {
      const { camera, width, height, focalMm, lookAtPos } = setupShotCamera(shot, actors)
      const passes = shot.passes && shot.passes.length > 0 ? shot.passes : (['clay'] as const)

      const images: RenderedShotOutput['images'] = {}
      for (const pass of passes) {
        images[pass] = this.exporter.renderPass(
          pass,
          camera,
          width,
          height,
          actors,
          props,
          stageBoxes,
          stageBgGrey
        )
      }

      const diagnostic = evaluateShotDiagnostics(
        shot,
        camera,
        focalMm,
        lookAtPos,
        actors,
        prevCameraSideSign
      )

      if (diagnostic.head_clipped_actors.length > 0) {
        allWarnings.push(`[${shot.id}] Head clipped: ${diagnostic.head_clipped_actors.join(', ')}`)
      }
      if (diagnostic.actors_in_frame.length === 0) {
        allWarnings.push(`[${shot.id}] No actors visible in frame`)
      }
      if (diagnostic.axis_180_warning) {
        allWarnings.push(`[${shot.id}] 180-degree camera axis crossed relative to previous shot`)
      }
      if (diagnostic.lens_distortion_warning) {
        allWarnings.push(`[${shot.id}] Focal length ${focalMm}mm < 24mm risks wide-angle perspective distortion`)
      }
      for (const w of diagnostic.interpenetration_warnings) {
        allWarnings.push(`[${shot.id}] ${w}`)
      }

      renderedShots.push({
        shot_id: shot.id,
        width,
        height,
        focal_mm: focalMm,
        images,
        diagnostic,
      })
    }

    const contactSheet =
      spec.contact_sheet !== false ? await this.exporter.buildContactSheet(renderedShots) : undefined

    // 6. Export final world-space joint coordinates (in cm) so Agent can inspect exact 3D bone positions
    const actorWorldJoints: Record<string, Record<string, [number, number, number]>> = {}
    const tmp = new THREE.Vector3()
    for (const [id, actor] of actors.entries()) {
      const jMap: Record<string, [number, number, number]> = {}
      for (const std of STANDARD_BONES) {
        const b = actor.bones.get(std)
        if (!b) continue
        b.getWorldPosition(tmp)
        jMap[std] = [Number(tmp.x.toFixed(2)), Number(tmp.y.toFixed(2)), Number(tmp.z.toFixed(2))]
      }
      actorWorldJoints[id] = jMap
    }

    return {
      shots: renderedShots,
      contact_sheet_data_url: contactSheet,
      diagnostics_summary: {
        all_passed: allWarnings.length === 0,
        warnings: allWarnings,
      },
      actor_world_joints_cm: actorWorldJoints,
    }
  }

  async inspectModelRig(modelUrl: string): Promise<{
    model: string
    mapped_standard_bones: string[]
    raw_bone_count: number
    raw_bones: string[]
  }> {
    const actor = await this.rigLoader.loadActor({ id: '__inspect', model: modelUrl, height_cm: 170 })
    return {
      model: modelUrl,
      mapped_standard_bones: Array.from(actor.bones.keys()),
      raw_bone_count: actor.rawBones.size,
      raw_bones: Array.from(actor.rawBones.keys()),
    }
  }
}
