# 3DPose

**Agent-Native, Headless-First 3D Pose Extraction, Physical Constraint Solving & Multi-Camera Clay Staging Pipeline**

[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/License-CC%20BY--NC--SA%204.0-lightgrey.svg)](https://creativecommons.org/licenses/by-nc-sa/4.0/)

`3DPose` is a 100% project-agnostic, interface-driven 3D staging engine built for AI Agents (CLI + persistent HTTP JSON server + headless WebGL). Instead of relying on text prompts that suffer from pose homogenization and perspective drift, an Agent can extract 133-point 3D poses from reference images or video timestamps on CPU, apply physical constraints (footwear heel height, ground snapping, multi-actor IK pinning, metric-scale props), render multi-camera studio clay / depth / normal / OpenPose passes with automated framing diagnostics, and feed the verified 3D clay renders straight into any downstream image or video generator.

> **Using with an AI Agent?** Point your Agent to [`SKILL.md`](./SKILL.md) in the repository root (or install this repo as an Agent Skill). It contains the full zero-pollution external-workspace workflow, coordinate conventions, 52-bone schema, presets, constraints, and troubleshooting recipes so any Agent can drive `3DPose` directly from your content project folder.

---

## Why 3DPose? (Comparison Against Reference Open-Source Projects)

During the design of `3DPose`, we audited existing open-source 3D pose and AI storyboard repositories and synthesized a clean-room, Agent-native architecture rather than wrapping a manual GUI editor. Below is a text-only architectural comparison against our two core reference repositories and other representative open-source projects in this space:

- **Compared to `jtydhr88/pose-three` (MIT, 3D rig & CCD-IK reference)**:
  `pose-three` provides a clean Three.js humanoid rig with 52 bones (including 30 finger joints) and CCD-IK, but it is designed as a single-actor browser UI widget whose built-in pose converter flattens 2D OpenPose points with zero depth (`z = 0`) and exports fixed low-resolution textured screenshots. `3DPose` upgrades this paradigm into a headless multi-actor engine (`1 world unit = 1 cm`) with true 3D 133-point world-delta retargeting, `.fbx / .glb / .vrm` model-agnostic loading, parametric heel-height & floor-snapping physics, metric-scale props, cross-actor `ik_pin` constraints, studio clay / depth / normal / OpenPose multi-pass rendering, and automated framing diagnostics (`report.json` + contact sheets).

- **Compared to `33rd-kk/poseorbit` (Apache-2.0, CPU ONNX 3D pose reference)**:
  `poseorbit` excels at fast, PyTorch-free CPU extraction of 133 COCO-WholeBody 3D keypoints (body, feet, face, and both hands), making it runnable on machines without an NVIDIA GPU. However, its output stops at 2D stick-figure / skeleton projections, which lack body volume, limb occlusion, clothing/hair silhouette proxies, props, and footwear arch cues needed by modern multimodal image generators. `3DPose` integrates the same CPU-only ONNX extraction architecture (extended with multi-timestamp video extraction and CORS HTTP endpoints) as the front-end sensor, and pipes those 133 3D coordinates directly into volumetric 3D mannequins with physical constraints and real focal-length cameras (`35mm / 50mm / 85mm`).

- **Compared to `feifeifeimoon/misen` (Rust 3D pre-vis CLI)**:
  `misen` offers very fast native multi-pass rendering from scripts, but focuses primarily on playing existing `.bvh` motion clips without built-in monocular image/video 3D extraction, fine-grained finger/footwear articulation, or declarative cross-actor IK pinning to repair monocular depth ambiguity. `3DPose` lets an Agent extract a rough pose from any photo/video and then surgically patch occluded limbs, pin hands/feet onto props or railings, and lock heel posture via pure JSON in seconds.

- **Compared to `vantaloomin/koma-gacha` (MCP comic storyboard tool)**:
  `koma-gacha` pioneers Agent-friendly MCP storyboarding and 180-degree camera axis awareness, but uses a simplified 17-bone capsule mannequin without finger bones or foot/toe articulation, and has no image/video pose recognition. `3DPose` combines 52-bone full-hand/foot articulation and CPU monocular pose extraction with automated framing and 180-degree axis diagnostics.

- **Compared to heavy desktop/web GUI suites (`ganbo-gab/open-storyboard-canvas`, `Miatoo/Ingbord`, `ButzYung/SystemAnimatorOnline`)**:
  All-in-one GUI storyboard apps and legacy browser animators are optimized for manual mouse clicks, canvas curation, or bundled third-party API billing wrappers, making them heavy to modify and awkward for programmatic Agent loops. `3DPose` strips away manual desktop chrome completely: every capability is a composable CLI command or HTTP JSON endpoint, and every project-specific rule (cast heights, footwear, props, character references, QA checklists) is injected externally via a lightweight `profile.json` rather than hardcoded into the engine.

### Core Advantages at a Glance

- **Zero Discrete GPU Required**: Runs end-to-end on standard CPUs + integrated graphics (e.g., Intel UHD / Apple Silicon) using CPU ONNX Runtime for 133-point 3D pose extraction and headless Chromium/Edge WebGL for multi-camera clay rendering.
- **Image + Video + Pure JSON Unified Entrances**: Supports single-image pose extraction (`from-image`), multi-timestamp video breakdown (`from-video`), declarative semantic scenes (`render`), and reusable `.pose.json` assets.
- **Physical & Spatial Constraints for AI Generators**: Solves the most common failures of monocular pose estimation and AI image generation — floating feet, wrong weapon/prop scale, broken hand-to-object contact, and ambiguous front/back limb occlusion — via `heel_height_cm`, automatic ground snapping, metric `target_length_cm` props, dual-tone actor clay values, and `ik_pin` / `look_at` constraints.
- **Closed-Loop Agent Self-Audit**: Every render outputs structured geometry diagnostics (`head_clipped_actors`, `out_of_frame_actors`, `ground_gaps_cm`, `interpenetration_warnings`, `axis_180_warning`, and all world joint coordinates in cm) alongside a labeled `contact_sheet.png`, allowing an Agent to inspect and refine the 3D shot before spending downstream generation calls.
- **Engine vs. Profile Decoupling**: Keep character casts, prop catalogs, style cards, and QA rules in your own external project's `profile.json`; switch projects without changing a single line of engine code.

---

## Architecture

- `SKILL.md` — Self-contained AI Agent skill and complete operator reference (CLI/HTTP entrances, coordinate system, 52 canonical bone names, presets, footwear/props/IK schema, self-audit and troubleshooting playbook).
- `extractor/` — Standalone Python CPU ONNX 133-point (`COCO-WholeBody`: body, feet, face, and 42 finger joints) 3D pose extractor supporting single images, multi-timestamp MP4 videos, and a local CORS HTTP API.
- `src/` — Generic Three.js TypeScript WebGL engine (`1 world unit = 1 cm`):
  - `RigLoader.ts`: `.fbx / .glb / .gltf / .vrm` humanoid loader with 52-bone canonical mapping, centimeter height normalization, and proxy volumes.
  - `Retargeter.ts`: 133-point 3D world-delta retargeter with side-profile disambiguation, hand presets, and per-bone world-direction overrides.
  - `ConstraintSolver.ts` & `CCDIKSolver.ts`: Parametric `heel_height_cm` foot/toe solver, automatic floor/surface grounding, `ik_pin`, `look_at`, and `face_each_other`.
  - `PropSystem.ts`: Metric-scale external `.glb/.fbx` prop normalization and primitive geometry DSL (`box / cylinder / sphere / capsule`) with bone sockets.
  - `CameraDiagnostics.ts` & `ClayExporter.ts`: Real focal-length framing (`ews` to `ecu`), automated shot diagnostics, and `clay / depth / normal / openpose` pass exports.
- `cli/poseflow.mjs` — Unified CLI and persistent warm HTTP server (`http://127.0.0.1:7872`) orchestrating Python CPU extraction and headless Playwright WebGL rendering.
- `schemas/` — Reusable templates (`example_profile.json`, `example_dual_combat.json`).
- `public/models/` — Bundled 52-bone base mannequins (`anime_female.fbx`, `human_female.glb`, `human_male.glb`).

---

## Installation

### Prerequisites
- **Node.js** 18+
- **Python** 3.10–3.12 (CPU-only; no PyTorch or CUDA required)
- Local **Google Chrome**, **Chromium**, or **Microsoft Edge** (used by `playwright-core` for hardware-accelerated headless WebGL)

### Setup

```bash
# 1. Install Node dependencies and build the headless WebGL engine
npm install
npm run build

# 2. Install Python CPU 3D pose extraction dependencies
pip install numpy pillow onnxruntime huggingface_hub rtmlib opencv-python-headless aiohttp
```

*(Optional)* If Python or Chrome/Edge is in a custom location, set environment variables:

```bash
# Example (PowerShell)
$env:POSEFLOW_PYTHON = "path/to/python.exe"
$env:POSEFLOW_BROWSER = "path/to/chrome.exe"
```

> On the first image/video extraction run, `extractor/` automatically downloads and SHA-256 verifies the ONNX weights (`YOLOX-M`, `RTMW-2D`, `RTMW3D`) into `~/.cache/poseorbit`.

---

## CLI & HTTP Usage

Run all commands from the repository root:

### 1. Single Image → 133-Point 3D Pose → Multi-Angle Clay Shots (`from-image`)
```bash
node cli/poseflow.mjs from-image --input ./path/to/reference.jpg --profile ./schemas/example_profile.json --out-dir ./output/shot_01
```

### 2. Video Timestamps → Continuous Sequence 3D Clay Shots (`from-video`)
```bash
node cli/poseflow.mjs from-video --input ./path/to/action.mp4 --timestamps 0.6,1.1,1.55 --profile ./schemas/example_profile.json --out-dir ./output/combo_seq
```

### 3. Declarative Scene + Constraints + Props → Multi-Camera Render (`render`)
```bash
node cli/poseflow.mjs render --scene ./schemas/example_dual_combat.json --out-dir ./output/dual_combat
```

### 4. Raw 3D Keypoint Extraction Only (`extract-image` / `extract-video`)
```bash
node cli/poseflow.mjs extract-image --input ./path/to/photo.jpg --out ./output/pose3d.json
node cli/poseflow.mjs extract-video --input ./path/to/clip.mp4 --timestamps 0.5,1.0,1.5 --out ./output/seq3d.json
```

### 5. Inspect Any Custom `.fbx / .glb / .vrm` Skeleton (`inspect-rig`)
```bash
node cli/poseflow.mjs inspect-rig --model /models/anime_female.fbx
```

### 6. Persistent Warm HTTP Workflow Server (`serve`)
```bash
node cli/poseflow.mjs serve --port 7872
```
Available endpoints:
- `GET /api/health`
- `POST /api/render`
- `POST /api/extract/image`
- `POST /api/from-image`
- `POST /api/inspect-rig`

---

## Built-in Base Models (`public/models/`)

- `/models/anime_female.fbx` — Stylized 52-bone female rig with 30 finger bones and toe bones (from `pose-three`, MIT)
- `/models/human_female.glb` — Realistic 52-bone female mannequin with full finger and toe bones (from `Ingbord`, CC BY-NC-SA 4.0)
- `/models/human_male.glb` — Realistic 52-bone male mannequin with full finger and toe bones (from `Ingbord`, CC BY-NC-SA 4.0)
- External `.fbx / .glb / .gltf / .vrm` files anywhere on disk can also be referenced by path in `scene.json` or `profile.json`.

---

## License & Attributions

This project is released under the **Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International (CC BY-NC-SA 4.0)** license (see [LICENSE](./LICENSE) and [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)).

- **Non-Commercial Use**: Because this repository bundles realistic humanoid models (`public/models/human_male.glb` and `public/models/human_female.glb`) sourced from `Miatoo/Ingbord` (CC BY-NC-SA 4.0), the repository as a whole is distributed under **CC BY-NC-SA 4.0** for non-commercial use, research, and personal creation.
- **Upstream Credits**:
  - `jtydhr88/pose-three` (MIT)
  - `33rd-kk/poseorbit` (Apache-2.0)
  - `Miatoo/Ingbord` (CC BY-NC-SA 4.0)
