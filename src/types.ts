import type * as THREE from 'three'

export const STANDARD_BONES = [
  'Hips',
  'Spine',
  'Spine1',
  'Spine2',
  'Neck',
  'Head',
  'LeftShoulder',
  'RightShoulder',
  'LeftArm',
  'RightArm',
  'LeftForeArm',
  'RightForeArm',
  'LeftHand',
  'RightHand',
  'LeftUpLeg',
  'RightUpLeg',
  'LeftLeg',
  'RightLeg',
  'LeftFoot',
  'RightFoot',
  'LeftToeBase',
  'RightToeBase',
  'LeftHandThumb1', 'LeftHandThumb2', 'LeftHandThumb3',
  'LeftHandIndex1', 'LeftHandIndex2', 'LeftHandIndex3',
  'LeftHandMiddle1', 'LeftHandMiddle2', 'LeftHandMiddle3',
  'LeftHandRing1', 'LeftHandRing2', 'LeftHandRing3',
  'LeftHandPinky1', 'LeftHandPinky2', 'LeftHandPinky3',
  'RightHandThumb1', 'RightHandThumb2', 'RightHandThumb3',
  'RightHandIndex1', 'RightHandIndex2', 'RightHandIndex3',
  'RightHandMiddle1', 'RightHandMiddle2', 'RightHandMiddle3',
  'RightHandRing1', 'RightHandRing2', 'RightHandRing3',
  'RightHandPinky1', 'RightHandPinky2', 'RightHandPinky3',
] as const

export type StandardBoneName = (typeof STANDARD_BONES)[number]

export type HandPresetName = 'relaxed' | 'fist' | 'open' | 'point' | 'grip' | 'pinch'
export type PosePresetName =
  | 't_pose'
  | 'a_pose'
  | 'neutral_stand'
  | 'walk_stride'
  | 'combat_guard'
  | 'high_side_kick'
  | 'punch_cross'
  | 'crouch_stealth'
  | 'seated_chair'
  | 'kneel'

export interface ExtractedPerson3D {
  index?: number
  pelvis_world_cm?: [number, number, number]
  /** 133 COCO-WholeBody points in Three.js cm space (+X right, +Y up, +Z toward viewer) */
  points_world_cm: Array<[number, number, number]>
  scores: number[]
}

export interface FootwearSpec {
  /** Heel elevation in centimeters (0 = barefoot/flat, 3 = boot, 7-12 = high heels) */
  heel_height_cm?: number
  /** Front platform/sole thickness in centimeters */
  sole_thickness_cm?: number
  /** Optional explicit ankle plantar-flexion override in degrees */
  ankle_pitch_deg?: number
  /** Optional explicit toe bend override in degrees */
  toe_bend_deg?: number
  /** Automatically snap lowest foot support point to floor (Y=0) or custom surface_y_cm */
  ground_snap?: 'floor' | 'surface' | 'none'
  surface_y_cm?: number
}

export interface ProxyVolumeSpec {
  id?: string
  attach_bone: StandardBoneName | string
  shape: 'box' | 'cylinder' | 'capsule' | 'cone' | 'sphere'
  /** [width/radiusX, height/length, depth/radiusZ] in centimeters */
  size_cm: [number, number, number]
  offset_cm?: [number, number, number]
  rotation_deg?: [number, number, number]
  clay_value?: number
}

export interface PoseSourceSpec {
  type?: 'extracted' | 'preset' | 'pose_json'
  /** Used when type === 'extracted' */
  extracted_person?: ExtractedPerson3D
  /** Apply pelvis X/Z position from extracted multi-person layout */
  use_extracted_position?: boolean
  /** Apply torso yaw/pitch/roll from extracted 3D shoulders & hips */
  use_extracted_root_rotation?: boolean
  /** Used when type === 'preset' */
  preset?: PosePresetName
  /** Used when type === 'pose_json' (URL or inline bone map) */
  pose_url?: string
  pose_data?: { bones: Array<Record<string, { quaternion?: [number, number, number, number] | { x: number; y: number; z: number; w: number }; rotation?: { x: number; y: number; z: number } }>> }
  /** Optional hand pose presets applied after base pose / retargeting */
  hands?: {
    left?: HandPresetName
    right?: HandPresetName
  }
  /** Optional additive local Euler overrides in degrees: { LeftArm: [x, y, z] } */
  bone_overrides_deg?: Record<string, [number, number, number]>
  /** Optional world-space direction overrides for bones: { RightArm: [dx, dy, dz] } */
  world_bone_directions?: Record<string, [number, number, number]>
  /** Mirror left <-> right pose */
  mirror?: boolean
}

export interface ActorSpec {
  id: string
  /** Role or profile cast key */
  cast_id?: string
  /** Path/URL to .fbx, .glb, .gltf, or .vrm model (defaults to /models/human_female.glb or /models/anime_female.fbx) */
  model?: string
  /** Physical standing height in centimeters (1 world unit = 1 cm) */
  height_cm?: number
  body_scale?: [number, number, number]
  /** World root position [x, y, z] in centimeters */
  position_cm?: [number, number, number]
  /** World facing yaw in degrees (0 = facing +Z toward default camera) */
  yaw_deg?: number
  /** Grey lightness [0.1..0.95] in Studio Clay pass to separate overlapping actors */
  clay_value?: number
  clay_color?: string
  pose?: PoseSourceSpec
  footwear?: FootwearSpec
  proxies?: ProxyVolumeSpec[]
}

export interface PropPrimitivePart {
  shape: 'box' | 'cylinder' | 'capsule' | 'cone' | 'sphere'
  /** For box: [w, h, d]; cylinder/cone/capsule: [diameter_or_w, length_h, diameter_or_d]; sphere: [diameter, diameter, diameter] in cm */
  size_cm: [number, number, number]
  offset_cm?: [number, number, number]
  rotation_deg?: [number, number, number]
  clay_value?: number
}

export interface PropSpec {
  id: string
  catalog_id?: string
  /** External .glb / .gltf / .fbx asset URL/path */
  model?: string
  /** Normalize longest bounding-box axis of external model to exact centimeters */
  target_length_cm?: number
  /** Parametric compound geometry in centimeters when no external 3D model is used */
  primitives?: PropPrimitivePart[]
  /** Attach to an actor's bone socket, or omit for world placement */
  attach?: {
    actor_id: string
    bone: StandardBoneName | string
    offset_cm?: [number, number, number]
    rotation_deg?: [number, number, number]
  }
  position_cm?: [number, number, number]
  rotation_deg?: [number, number, number]
  clay_value?: number
}

export type ConstraintSpec =
  | {
      type: 'ik_pin'
      actor_id: string
      limb: 'left_arm' | 'right_arm' | 'left_leg' | 'right_leg'
      target_actor_id?: string
      target_bone?: StandardBoneName | string
      target_prop_id?: string
      offset_cm?: [number, number, number]
      world_target_cm?: [number, number, number]
      iterations?: number
    }
  | {
      type: 'look_at'
      actor_id: string
      target_actor_id?: string
      target_bone?: StandardBoneName | string
      world_target_cm?: [number, number, number]
      weight?: number
    }
  | {
      type: 'face_each_other'
      actor_a: string
      actor_b: string
    }

export type ShotSizePreset = 'ews' | 'ws' | 'mls' | 'ms' | 'mcu' | 'cu' | 'ecu'
export type RenderPassKind = 'clay' | 'regular' | 'depth' | 'normal' | 'openpose'

export interface ShotFramingSpec {
  target_actor_id?: string
  target_bone?: StandardBoneName | string
  include_actors?: string[]
  shot_size?: ShotSizePreset
  /** Horizontal camera orbit angle in degrees (0 = front +Z, 35 = front-right, -35 = front-left, 90 = right profile, 180 = back) */
  azimuth_deg?: number
  /** Vertical elevation angle in degrees (0 = eye-level, -18 = low heroic angle, +25 = high angle) */
  elevation_deg?: number
  composition?: 'center' | 'thirds_left' | 'thirds_right'
  distance_scale?: number
}

export interface ShotSpec {
  id: string
  aspect?: '16:9' | '3:4' | '4:3' | '9:16' | '1:1' | '21:9'
  width?: number
  height?: number
  /** 35mm full-frame equivalent focal length (e.g. 35, 50, 85) */
  focal_mm?: number
  dutch_deg?: number
  framing?: ShotFramingSpec
  position_cm?: [number, number, number]
  look_at_cm?: [number, number, number]
  passes?: RenderPassKind[]
}

export interface StageBoxSpec {
  id?: string
  size_cm: [number, number, number]
  position_cm: [number, number, number]
  yaw_deg?: number
  clay_value?: number
}

export interface StageSpec {
  background_grey?: number
  ground_grey?: number
  show_ground?: boolean
  show_grid?: boolean
  light_preset?: 'studio' | 'rembrandt' | 'rim_noir' | 'overhead'
  boxes?: StageBoxSpec[]
}

export interface ProfileSpec {
  project_name?: string
  cast?: Record<string, Partial<ActorSpec> & { character_card?: string; description?: string }>
  props_catalog?: Record<string, Omit<PropSpec, 'id'>>
  qa_checklist?: string[]
  downstream?: {
    driver?: 'google_flow_browser' | 'files_only' | string
    flow_project_url?: string
    prompt_prefix?: string
    negative_rules?: string[]
  }
}

export interface SceneSpec {
  profile?: ProfileSpec
  stage?: StageSpec
  actors: ActorSpec[]
  props?: PropSpec[]
  constraints?: ConstraintSpec[]
  shots: ShotSpec[]
  contact_sheet?: boolean
}

export interface ShotDiagnostic {
  shot_id: string
  focal_mm: number
  camera_position_cm: [number, number, number]
  look_at_cm: [number, number, number]
  actors_in_frame: string[]
  head_clipped_actors: string[]
  out_of_frame_actors: string[]
  ground_gaps_cm: Record<string, number>
  interpenetration_warnings: string[]
  axis_180_warning: boolean
  lens_distortion_warning: boolean
  passed: boolean
}

export interface RenderedShotOutput {
  shot_id: string
  width: number
  height: number
  focal_mm: number
  images: Partial<Record<RenderPassKind, string>>
  diagnostic: ShotDiagnostic
}

export interface RenderBatchResult {
  shots: RenderedShotOutput[]
  contact_sheet_data_url?: string
  diagnostics_summary: {
    all_passed: boolean
    warnings: string[]
  }
  actor_world_joints_cm: Record<string, Record<string, [number, number, number]>>
}

export interface IKLink {
  index: number
  enabled?: boolean
  limitation?: THREE.Vector3
  rotationMin?: THREE.Vector3
  rotationMax?: THREE.Vector3
}

export interface IKConfig {
  effector: number
  target: number
  links: IKLink[]
  iteration?: number
  minAngle?: number
  maxAngle?: number
}
