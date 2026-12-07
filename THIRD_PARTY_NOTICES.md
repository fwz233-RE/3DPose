# Third-Party Notices & Attributions

3DPose is an independent, clean-room Agent-native 3D pose and staging pipeline built with architectural inspiration and open-source assets from the following upstream repositories:

## 1. `jtydhr88/pose-three`
- **Repository**: https://github.com/jtydhr88/pose-three
- **License**: MIT License
- **Usage**: Referenced for Three.js 52-bone humanoid rig conventions, CCD-IK solver concepts, joint limits, and the bundled stylized base model (`public/models/anime_female.fbx`) and sample pose JSONs (`public/poses/`).

## 2. `33rd-kk/poseorbit`
- **Repository**: https://github.com/33rd-kk/poseorbit
- **License**: Apache License 2.0
- **Usage**: Referenced for the CPU-only ONNX (`rtmlib` / `RTMW3D` + `YOLOX`) 133-point COCO-WholeBody 3D keypoint detection pipeline, keypoint parent topology, and SHA-verified Hugging Face model definitions in `extractor/`.

## 3. `Miatoo/Ingbord`
- **Repository**: https://github.com/Miatoo/Ingbord
- **License**: Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International (CC BY-NC-SA 4.0)
- **Usage**: Bundled realistic adult humanoid mannequin assets (`public/models/human_male.glb` and `public/models/human_female.glb`). Because these models are distributed under CC BY-NC-SA 4.0, this repository as a whole is released under **CC BY-NC-SA 4.0**.
