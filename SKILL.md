---
name: 3dpose
description: Operate the 3DPose headless 3D pose extraction, parametric rig/footwear/prop/IK staging, and multi-camera studio clay rendering engine from any external project workspace via CLI or HTTP JSON without modifying the 3DPose repository.
---

# 3DPose — AI Agent Skill & Operator Manual

Use this skill whenever the user points you to a local copy of `3DPose` (referred to below as `<3DPOSE_DIR>`) and asks you to extract 3D poses from images/videos, stage single- or multi-character scenes, lock camera perspective/prop scale/footwear posture, or render multi-pass 3D studio clay references for downstream image/video generation.

---

## 0. Non-Negotiable Rule: Zero Pollution of `<3DPOSE_DIR>`

- **Never** save project profiles, `scene.json` files, reference photos, or rendered outputs inside `<3DPOSE_DIR>`.
- Keep all project files inside the user's active content workspace (`<PROJECT_DIR>`), and always invoke `poseflow.mjs` with `--out-dir "<PROJECT_DIR>/..."`.
- `cli/poseflow.mjs` resolves its own engine root automatically from its script path, so you can run it from **any** working directory without `cd <3DPOSE_DIR>`.
- Relative asset paths inside a `scene.json` or `profile.json` resolve relative to that JSON file's directory (absolute paths also work). External `.fbx / .glb / .gltf / .vrm` files anywhere on disk are served automatically to headless WebGL.

---

## 1. First-Time Environment Check

Verify `<3DPOSE_DIR>/dist/index.html` exists before rendering. If not, run once inside `<3DPOSE_DIR>`:

```bash
npm install
npm run build
```

For image/video 3D pose extraction (`extract-image`, `extract-video`, `from-image`, `from-video`), Python 3.10–3.12 with CPU-only packages is required (no NVIDIA GPU or PyTorch needed):

```bash
pip install numpy pillow onnxruntime huggingface_hub rtmlib opencv-python-headless aiohttp
```

If Python or Chrome/Edge is in a non-standard path, pass environment variables before calling `poseflow.mjs`:
- `POSEFLOW_PYTHON` — path to the Python executable containing `rtmlib` & `onnxruntime`
- `POSEFLOW_BROWSER` — path to Chrome, Chromium, or Microsoft Edge executable

---

## 2. CLI & HTTP Interfaces

### CLI Entrances (run from `<PROJECT_DIR>`)

1. **Single image → 133-pt 3D pose → multi-angle clay render (`from-image`)**
   ```bash
   node "<3DPOSE_DIR>/cli/poseflow.mjs" from-image \
     --input "<PROJECT_DIR>/ref.jpg" \
     [--profile "<PROJECT_DIR>/3dpose.profile.json"] \
     [--template "<PROJECT_DIR>/template_scene.json"] \
     [--height-cm 170] \
     --out-dir "<PROJECT_DIR>/3d_out/shot_01"
   ```
   Also accepts `--extracted <pose3d.json>` to skip re-running Python extraction.

2. **Video timestamps → continuous frame-by-frame 3D clay sequence (`from-video`)**
   ```bash
   node "<3DPOSE_DIR>/cli/poseflow.mjs" from-video \
     --input "<PROJECT_DIR>/clip.mp4" \
     --timestamps 0.5,1.1,1.65 \
     [--max-frames 4] \
     [--profile "<PROJECT_DIR>/3dpose.profile.json"] \
     [--template "<PROJECT_DIR>/template_scene.json"] \
     --out-dir "<PROJECT_DIR>/3d_out/seq_01"
   ```

3. **Declarative JSON scene → multi-camera render (`render`)**
   ```bash
   node "<3DPOSE_DIR>/cli/poseflow.mjs" render \
     --scene "<PROJECT_DIR>/scene.json" \
     [--profile "<PROJECT_DIR>/3dpose.profile.json"] \
     --out-dir "<PROJECT_DIR>/3d_out/shot_02"
   ```

4. **Raw 3D keypoint extraction only (`extract-image` / `extract-video`)**
   ```bash
   node "<3DPOSE_DIR>/cli/poseflow.mjs" extract-image --input "<img_path>" --out "<PROJECT_DIR>/pose3d.json" [--height-cm 170] [--names]
   node "<3DPOSE_DIR>/cli/poseflow.mjs" extract-video --input "<vid_path>" --timestamps 0.5,1.2 --save-frames "<PROJECT_DIR>/frames" --out "<PROJECT_DIR>/seq3d.json"
   ```

5. **Inspect any custom `.fbx / .glb / .gltf / .vrm` rig (`inspect-rig`)**
   ```bash
   node "<3DPOSE_DIR>/cli/poseflow.mjs" inspect-rig --model "<path_or_/models/...>"
   ```

6. **Persistent warm HTTP server (`serve`) — `<200ms` per render for multi-shot batches**
   ```bash
   node "<3DPOSE_DIR>/cli/poseflow.mjs" serve --port 7872
   ```
   Endpoints on `http://127.0.0.1:7872`:
   - `GET /api/health`
   - `POST /api/render` — body: `{ "scene": SceneSpec, "profile"?: ProfileSpec, "out_dir": "<abs_path>", "base_dir"?: "<abs_path>", "profile_dir"?: "<abs_path>" }`
   - `POST /api/from-image` — body: `{ "image_path": "<abs_path>", "out_dir": "<abs_path>", "reference_height_cm"?: 170, "profile"?: ProfileSpec, "template"?: SceneSpec }`
   - `POST /api/extract/image` — body: `{ "image_path": "<abs_path>", "reference_height_cm"?: 170 }`
   - `POST /api/inspect-rig` — body: `{ "model": "<path_or_builtin>", "base_dir"?: "<abs_path>" }`

---

## 3. Coordinate System & Camera Conventions

- **Units**: `1 world unit = 1 cm`. Floor plane is `Y = 0`.
- **World Axes (right-handed Three.js)**:
  - `+X`: scene right (which is the **character's left** when the character faces `+Z`)
  - `+Y`: up
  - `+Z`: forward toward default camera (`yaw_deg: 0` faces `+Z`; positive `yaw_deg` turns counter-clockwise when viewed from above)
- **Camera Framing Angles (`shots[].framing`)**:
  - `azimuth_deg`: `0` = front (`+Z`), `+35` = front-right, `-35` = front-left, `+90` = right profile, `180` = back
  - `elevation_deg`: `0` = eye-level, negative (e.g. `-18`) = low heroic angle, positive (e.g. `+25`) = high angle
  - `focal_mm`: 35mm full-frame equivalent (use `28–35` for wide/dynamic action, `50` for natural framing, `85–105` for portraits/close-ups)

---

## 4. `SceneSpec` & `ProfileSpec` Schema Reference

See `<3DPOSE_DIR>/schemas/example_profile.json` and `<3DPOSE_DIR>/schemas/example_dual_combat.json` for complete working examples.

### Built-in Base Models (`actor.model`)
- `/models/human_female.glb` (realistic female mannequin, 52 bones)
- `/models/human_male.glb` (realistic male mannequin, 52 bones)
- `/models/anime_female.fbx` (stylized female mannequin, 52 bones)
- Or any external `.fbx / .glb / .gltf / .vrm` file path on disk (auto-mapped across Mixamo, Blender/glTF, Unity, and VRM naming conventions).

### `actors[]` Key Fields
- `id` (required), `cast_id` (inherits defaults from `profile.cast[cast_id]`)
- `model`, `height_cm` (e.g. `172`), `body_scale` (`[sx, sy, sz]`)
- `position_cm` (`[x, y, z]`), `yaw_deg`
- `clay_value` (`0.1`–`0.95` grey lightness — use distinct values like `0.82` vs `0.44` for overlapping actors so downstream generators never confuse limbs)
- `footwear`:
  - `heel_height_cm` (`0` flat/barefoot, `3` boot, `7–12` high heel — automatically solves ankle plantar-flexion and toe bend)
  - `sole_thickness_cm`, `ankle_pitch_deg`, `toe_bend_deg`
  - `ground_snap`: `'floor' | 'surface' | 'none'` (with optional `surface_y_cm`)
- `proxies[]`: silhouette volumes attached to bones (e.g. long hair, skirt, cape, wide sleeves):
  - `{ id, attach_bone, shape: 'box'|'cylinder'|'capsule'|'cone'|'sphere', size_cm: [w,h,d], offset_cm, rotation_deg, clay_value }`
- `pose`:
  - `type`: `'extracted' | 'preset' | 'pose_json'`
  - `preset`: `'t_pose' | 'a_pose' | 'neutral_stand' | 'walk_stride' | 'combat_guard' | 'high_side_kick' | 'punch_cross' | 'crouch_stealth' | 'seated_chair' | 'kneel'`
  - `extracted_person`: item from `extracted_pose_3d.json`'s `people[]` (`use_extracted_position`, `use_extracted_root_rotation`)
  - `pose_url` / `pose_data`: load a `.pose.json` file (built-in samples live under `/poses/`)
  - `hands`: `{ left?: HandPresetName, right?: HandPresetName }` where `HandPresetName` is `'relaxed' | 'fist' | 'open' | 'point' | 'grip' | 'pinch'`
  - `world_bone_directions`: `{ [BoneName]: [dx, dy, dz] }` — **preferred way to adjust limbs!** Aim a bone along an actor-frame direction vector (`+X` char-left, `+Y` up, `+Z` forward), completely independent of FBX/GLB/VRM local bone axes.
  - `bone_overrides_deg`: `{ [BoneName]: [rx, ry, rz] }` — additive local Euler degrees (use for fine twists).
  - `mirror`: `true` to mirror left/right.

### Canonical 52 Bone Names (`STANDARD_BONES`)
- **Torso/Head**: `Hips`, `Spine`, `Spine1`, `Spine2`, `Neck`, `Head`
- **Arms**: `LeftShoulder`, `RightShoulder`, `LeftArm`, `RightArm`, `LeftForeArm`, `RightForeArm`, `LeftHand`, `RightHand`
- **Legs/Feet**: `LeftUpLeg`, `RightUpLeg`, `LeftLeg`, `RightLeg`, `LeftFoot`, `RightFoot`, `LeftToeBase`, `RightToeBase`
- **Fingers**: `LeftHand{Thumb|Index|Middle|Ring|Pinky}{1|2|3}` and `RightHand{Thumb|Index|Middle|Ring|Pinky}{1|2|3}`

### `props[]` Key Fields (1:1 Metric Scale)
- `id`, `catalog_id` (inherits from `profile.props_catalog[catalog_id]`)
- External 3D asset: `model` + `target_length_cm` (auto-scales longest bounding-box axis to exact cm)
- Or primitive geometry DSL: `primitives: [{ shape: 'box'|'cylinder'|'capsule'|'cone'|'sphere', size_cm: [w,h,d], offset_cm, rotation_deg, clay_value }]`
- Placement: either `attach: { actor_id, bone, offset_cm, rotation_deg }` OR world-space `position_cm` + `rotation_deg`

### `constraints[]` Key Fields
- `ik_pin`: `{ type: 'ik_pin', actor_id, limb: 'left_arm'|'right_arm'|'left_leg'|'right_leg', target_actor_id?, target_bone?, target_prop_id?, offset_cm?, world_target_cm?, iterations? }`
- `look_at`: `{ type: 'look_at', actor_id, target_actor_id?, target_bone?, world_target_cm?, weight? }`
- `face_each_other`: `{ type: 'face_each_other', actor_a, actor_b }`

### `stage` & `shots[]` Key Fields
- `stage`: `{ background_grey, ground_grey, show_ground, show_grid, light_preset: 'studio'|'rembrandt'|'rim_noir'|'overhead', boxes: [{ id, size_cm, position_cm, yaw_deg, clay_value }] }`
- `shots[]`:
  - `id`, `aspect` (`'16:9' | '3:4' | '4:3' | '9:16' | '1:1' | '21:9'`), or explicit `width` & `height`, `focal_mm`, `dutch_deg`
  - Auto framing: `framing: { target_actor_id?, target_bone?, include_actors?, shot_size: 'ews'|'ws'|'mls'|'ms'|'mcu'|'cu'|'ecu', azimuth_deg, elevation_deg, composition: 'center'|'thirds_left'|'thirds_right', distance_scale }`
  - Or manual camera: `position_cm` + `look_at_cm`
  - `passes`: subset of `['clay', 'regular', 'depth', 'normal', 'openpose']` (default `['clay']`; use `'clay'` for multimodal image generators, add `'depth' / 'normal' / 'openpose'` for ControlNet)

---

## 5. Standard Closed-Loop Agent Workflow

1. **Maintain a Project Profile (Optional but Recommended)**
   Create `<PROJECT_DIR>/3dpose.profile.json` storing project-specific cast heights, models, footwear, silhouette proxies, `props_catalog`, character card bindings, and `qa_checklist`. Never hardcode project traits into `<3DPOSE_DIR>`.

2. **Extract or Build the 3D Scene**
   - From a reference photo/video: run `from-image` or `from-video`. This saves `extracted_pose_3d.json`, `generated_scene.json`, renders, `contact_sheet.png`, and `report.json` into `--out-dir`.
   - From scratch or refinement: edit `generated_scene.json` (or write a fresh `scene.json`) and run `render`.

3. **Self-Audit Before Spending Downstream Image Generations**
   - Read `<out_dir>/report.json`: check `diagnostics_summary.all_passed`, `head_clipped_actors`, `out_of_frame_actors`, `ground_gaps_cm`, `interpenetration_warnings`, and `axis_180_warning`.
   - Visually inspect `<out_dir>/contact_sheet.png` (or individual `<shot_id>_clay.png`).
   - **Pro tip for exact prop/world contact**: `report.json` exports `actor_world_joints_cm[actor_id][BoneName]` as exact `[x, y, z]` world coordinates in cm! Read a hand, toe, or hip coordinate from pass 1, place a switch/railing/surface prop or `ik_pin` `world_target_cm` right at that coordinate, and re-render in ~2 seconds.

4. **Surgical Troubleshooting Recipes**
   - **Monocular side-profile depth/left-right ambiguity**: On dark, backlit, or strict side-profile photos, 2D/3D pose estimators can slightly cross legs or tilt arms. Keep the extracted pose as base and override only the drifted limbs via `pose.world_bone_directions` (e.g. `RightUpLeg`, `RightLeg`, `LeftArm`) or pin the hand/foot with `constraints` (`ik_pin`).
   - **Floating or sunk feet**: Ensure `footwear.ground_snap` is `"floor"` (or `"surface"` with `surface_y_cm`).
   - **Overlapping multi-actor limb confusion**: Set high contrast `clay_value` between actors (e.g. `0.82` for lead, `0.44` for opponent, `0.28` for props).
   - **Head clipped or awkward framing**: Increase `framing.distance_scale` (e.g. `1.15`), switch `shot_size` one step wider (`ms` → `mls` → `ws`), or adjust `elevation_deg`.

5. **Downstream Image / Video Generation Handoff**
   Upload the verified `<shot_id>_clay.png` alongside the project's character reference image(s) to your downstream generator (browser-driven Google Flow, Gemini/Nano Banana, Flux, ControlNet, etc.). Instruct the generator to:
   - Strictly preserve the 3D camera focal perspective, framing, body pose, limb occlusion, footwear arch, and relative prop scale from the clay render;
   - Replace the smooth grey clay surfaces completely with the character's identity, outfit materials, hair, lighting, and target scene environment;
   - Visually verify the final output against `profile.qa_checklist` before accepting.
