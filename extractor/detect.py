"""CPU ONNX 133-keypoint 3D human pose detector (adapted from poseorbit, Apache-2.0)."""

from __future__ import annotations

import hashlib
import shutil
import tempfile
import threading
import zipfile
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image

from .body import NAMES, points_to_threejs_cm

KEYPOINT_THRESHOLD = 0.3
MIN_BODY_KEYPOINTS = 8


@dataclass(frozen=True)
class ModelFile:
    repo: str
    revision: str
    filename: str
    sha256: str
    name: str
    onnx_sha256: str


_RTMPOSE = ("Tau-J/RTMPose", "cd4d7095f5cfc9cfc4f46289bee91ea4a1e1d9fd")
DETECTOR_FILE = ModelFile(
    *_RTMPOSE,
    "rtmposev1/onnx_sdk/yolox_m_8xb8-300e_humanart-c2c7a14a.zip",
    "a000224fd8ba283202bc62d4a5fcdfe353adb9f468777dbac1ea2ada2093adde",
    "yolox_m_8xb8-300e_humanart-c2c7a14a.onnx",
    "3dea6513388889f0fff4b77bf7a26013600321b9eb9ceb0e9a400a82572f5f23",
)
POSE_2D_FILE = ModelFile(
    *_RTMPOSE,
    "rtmw/onnx_sdk/rtmw-dw-x-l_simcc-cocktail14_270e-256x192_20231122.zip",
    "1e3e77558dfc199129bfff1c583e51b4ee190914de6ae30688243c20163c148c",
    "rtmw-dw-x-l_simcc-cocktail14_270e-256x192_20231122.onnx",
    "9a9bc17c13ff0a1e37507f45a037a21bc410cd08374b0e664c57d0080843aa58",
)
POSE_3D_FILE = ModelFile(
    "Soykaf/RTMW3D-x",
    "a4f0d54c52ee44ee4e1dda1936d714490c6234d2",
    "onnx/rtmw3d-x_8xb64_cocktail14-384x288-b0a0eab7_20240626.onnx",
    "4a289c0e99d47eb595e99679d4a2d1def1b4241f9adcbafba44b9ff585ebcd"
    if False
    else "4a289c0e99d47eb595e99679d9d4a2d1def1b4241f9adcbafba44b9ff585ebcd",
    "rtmw3d-x_8xb64_cocktail14-384x288-b0a0eab7_20240626.onnx",
    "4a289c0e99d47eb595e99679d9d4a2d1def1b4241f9adcbafba44b9ff585ebcd",
)

DEFAULT_WEIGHTS_DIR = Path.home() / ".cache" / "poseorbit"

DEPTH_BINS = 288
Z_RANGE = 2.1744869
TORSO_METRES = 0.5
DETAIL_REACH = (
    (range(17, 20), 15, 0.25),
    (range(20, 23), 16, 0.25),
    (range(23, 91), 0, 0.12),
    (range(91, 112), 9, 0.10),
    (range(112, 133), 10, 0.10),
)


class NoPersonError(ValueError):
    """No person in the image had enough visible body joints."""


@dataclass
class Person:
    keypoints: np.ndarray  # (133, 2)
    scores: np.ndarray  # (133,)
    depth: np.ndarray | None = None

    @property
    def visible(self) -> int:
        return int((self.scores[:17] >= KEYPOINT_THRESHOLD).sum())

    @property
    def bbox(self) -> tuple[float, float, float, float]:
        shown = self.keypoints[self.scores >= KEYPOINT_THRESHOLD]
        x0, y0 = shown.min(axis=0)
        x1, y1 = shown.max(axis=0)
        return float(x0), float(y0), float(x1), float(y1)

    @property
    def points_3d(self) -> np.ndarray:
        depth = self.depth if self.depth is not None else np.zeros(len(self.keypoints))
        return np.column_stack([self.keypoints, depth])


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


_checked: set[tuple[str, int, int]] = set()


def _matches(path: Path, sha256: str) -> bool:
    if not path.is_file():
        return False
    stat = path.stat()
    key = (str(path), stat.st_size, stat.st_mtime_ns)
    if key not in _checked:
        if _sha256(path) != sha256:
            return False
        _checked.add(key)
    return True


def model_file(spec: ModelFile, weights_dir: Path | None) -> str:
    import os
    os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
    from huggingface_hub import hf_hub_download

    folder = weights_dir or DEFAULT_WEIGHTS_DIR
    local = folder / spec.name
    if _matches(local, spec.onnx_sha256):
        return str(local)
    local.unlink(missing_ok=True)
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=folder, prefix=".download-") as scratch:
        downloaded = Path(hf_hub_download(spec.repo, spec.filename, revision=spec.revision, local_dir=scratch))
        if _sha256(downloaded) != spec.sha256:
            raise RuntimeError(f"{spec.repo}/{spec.filename} SHA-256 mismatch")
        partial = local.with_suffix(".part")
        if spec.filename.endswith(".zip"):
            with zipfile.ZipFile(downloaded) as archive:
                member = next(item for item in archive.namelist() if item.endswith(".onnx"))
                with archive.open(member) as source, open(partial, "wb") as target:
                    shutil.copyfileobj(source, target)
        else:
            shutil.copyfile(downloaded, partial)
    if _sha256(partial) != spec.onnx_sha256:
        partial.unlink(missing_ok=True)
        raise RuntimeError(f"{spec.name} SHA-256 mismatch")
    partial.replace(local)
    stat = local.stat()
    _checked.add((str(local), stat.st_size, stat.st_mtime_ns))
    return str(local)


def depth_in_pixels(depth_bins: np.ndarray, keypoints: np.ndarray, scores: np.ndarray) -> np.ndarray:
    metres = (depth_bins / (DEPTH_BINS / 2) - 1) * Z_RANGE
    for points, joint, reach in DETAIL_REACH:
        middle = float(np.median(metres[[joint, *points]]))
        metres[points] = np.clip(metres[points], middle - reach, middle + reach)
    shoulders = keypoints[[5, 6]].mean(axis=0)
    hips = keypoints[[11, 12]].mean(axis=0)
    seen = scores[[5, 6, 11, 12]].min() >= KEYPOINT_THRESHOLD
    hips_depth = metres[[11, 12]].mean()
    if not seen:
        shown = keypoints[scores >= KEYPOINT_THRESHOLD]
        height = float(np.ptp(shown[:, 1])) if len(shown) else 1.0
        return (metres - hips_depth) * max(height, 1.0) / 1.6
    lean = metres[[5, 6]].mean() - hips_depth
    on_screen = float(np.hypot(*(shoulders - hips)))
    along = max(TORSO_METRES**2 - lean**2, (0.3 * TORSO_METRES) ** 2) ** 0.5
    pixels_per_metre = max(on_screen, 1.0) / along
    return (metres - hips_depth) * pixels_per_metre


class Detector:
    """Thread-safe CPU ONNX 133-point 3D human pose detector."""

    def __init__(self, weights_dir: Path | None = None, device: str = "cpu"):
        self.weights_dir = weights_dir
        self.device = device
        self._lock = threading.Lock()
        self._boxes = None
        self._pose_2d = None
        self._pose_3d = None

    def _models(self, depth: bool):
        import onnxruntime
        from rtmlib import RTMPose, RTMPose3d, YOLOX

        onnxruntime.set_default_logger_severity(3)
        options = {"backend": "onnxruntime", "device": self.device}
        if self._boxes is None:
            self._boxes = YOLOX(model_file(DETECTOR_FILE, self.weights_dir), model_input_size=(640, 640), **options)
            self._pose_2d = RTMPose(model_file(POSE_2D_FILE, self.weights_dir), model_input_size=(192, 256), **options)
        if depth and self._pose_3d is None:
            self._pose_3d = RTMPose3d(model_file(POSE_3D_FILE, self.weights_dir), model_input_size=(288, 384), **options)
        return self._boxes, self._pose_2d, self._pose_3d

    def detect(self, image: Image.Image, depth: bool = True) -> list[Person]:
        import cv2

        bgr = cv2.cvtColor(np.asarray(image.convert("RGB")), cv2.COLOR_RGB2BGR)
        with self._lock:
            boxes_model, pose_2d, pose_3d = self._models(depth)
            boxes = boxes_model(bgr)
            if len(boxes) == 0:
                raise NoPersonError("Nobody was found in the picture.")
            keypoints, scores = pose_2d(bgr, bboxes=boxes)
            depth_bins = pose_3d(bgr, bboxes=boxes)[2][..., 2] if depth else None

        people: list[Person] = []
        for index in range(len(keypoints)):
            person = Person(np.asarray(keypoints[index], float), np.asarray(scores[index], float))
            if person.visible < MIN_BODY_KEYPOINTS:
                continue
            if depth_bins is not None:
                person.depth = depth_in_pixels(np.asarray(depth_bins[index], float), person.keypoints, person.scores)
            people.append(person)
        if not people:
            raise NoPersonError("Nobody was found in the picture.")
        people.sort(key=lambda p: (p.bbox[0] + p.bbox[2]) / 2)
        return people


def extract_image_dict(
    detector: Detector,
    image: Image.Image,
    *,
    reference_height_cm: float = 170.0,
    include_names: bool = False,
) -> dict:
    """Run 3D pose extraction on a single PIL image and return standardized JSON-ready dict."""
    w, h = image.size
    people = detector.detect(image, depth=True)
    pts_px = [p.points_3d for p in people]
    scs = [p.scores for p in people]
    metric_list = points_to_threejs_cm(pts_px, scs, reference_height_cm=reference_height_cm)

    people_out = []
    for idx, (p, m) in enumerate(zip(people, metric_list)):
        x0, y0, x1, y1 = p.bbox
        people_out.append({
            "index": idx,
            "visible_body_joints": p.visible,
            "bbox_norm": [round(x0 / w, 4), round(y0 / h, 4), round(x1 / w, 4), round(y1 / h, 4)],
            "pelvis_world_cm": m["pelvis_world_cm"],
            "points_world_cm": m["points_cm"],
            "points_image_norm": np.round(p.points_3d / w, 5).tolist(),
            "scores": np.round(p.scores, 3).tolist(),
        })

    result = {
        "source_width": w,
        "source_height": h,
        "reference_height_cm": reference_height_cm,
        "coordinate_system": "threejs_right_handed_cm (+X right, +Y up, +Z toward viewer)",
        "person_count": len(people_out),
        "people": people_out,
    }
    if include_names:
        result["keypoint_names"] = list(NAMES)
    return result
