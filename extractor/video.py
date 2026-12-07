"""Video timestamp & keyframe 3D pose sequence extractor."""

from __future__ import annotations

from pathlib import Path
from typing import Sequence

from PIL import Image

from .detect import Detector, NoPersonError, extract_image_dict


def _read_frames_at_timestamps(
    video_path: Path,
    timestamps_sec: Sequence[float] | None = None,
    max_frames: int = 4,
) -> tuple[dict, list[tuple[float, int, Image.Image]]]:
    """Read RGB PIL images at specified timestamps (or uniformly spaced keyframes)."""
    import cv2

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise ValueError(f"Cannot open video file: {video_path}")

    try:
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
        if fps <= 0:
            fps = 30.0
        frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        duration_sec = frame_count / fps if frame_count > 0 else 0.0

        if timestamps_sec is None or len(timestamps_sec) == 0:
            n = max(1, min(max_frames, frame_count if frame_count > 0 else max_frames))
            if duration_sec > 0:
                if n == 1:
                    targets = [duration_sec * 0.5]
                else:
                    margin = min(0.1 * duration_sec, 0.25)
                    span = max(0.0, duration_sec - 2 * margin)
                    targets = [margin + span * i / (n - 1) for i in range(n)]
            else:
                targets = [0.0]
        else:
            targets = [max(0.0, float(t)) for t in timestamps_sec]

        extracted: list[tuple[float, int, Image.Image]] = []
        for t in targets:
            frame_idx = int(round(t * fps))
            if frame_count > 0:
                frame_idx = max(0, min(frame_count - 1, frame_idx))
            cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
            ok, bgr = cap.read()
            if not ok or bgr is None:
                continue
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            actual_t = frame_idx / fps
            extracted.append((round(actual_t, 4), frame_idx, Image.fromarray(rgb)))

        meta = {
            "video_path": str(video_path),
            "fps": round(fps, 3),
            "frame_count": frame_count,
            "duration_sec": round(duration_sec, 3),
            "width": width,
            "height": height,
        }
        return meta, extracted
    finally:
        cap.release()


def extract_video_dict(
    detector: Detector,
    video_path: str | Path,
    *,
    timestamps_sec: Sequence[float] | None = None,
    max_frames: int = 4,
    reference_height_cm: float = 170.0,
    save_frames_dir: str | Path | None = None,
) -> dict:
    """Extract 133-point 3D poses across selected timestamps of a video file."""
    vpath = Path(video_path)
    if not vpath.is_file():
        raise FileNotFoundError(f"Video file not found: {vpath}")

    meta, frames = _read_frames_at_timestamps(vpath, timestamps_sec, max_frames=max_frames)
    out_dir = Path(save_frames_dir) if save_frames_dir else None
    if out_dir:
        out_dir.mkdir(parents=True, exist_ok=True)

    frames_out = []
    for idx, (t_sec, frame_no, pil_img) in enumerate(frames):
        saved_frame_path = None
        if out_dir:
            fpath = out_dir / f"frame_{idx:03d}_{int(round(t_sec * 1000)):06d}ms.jpg"
            pil_img.save(fpath, quality=92)
            saved_frame_path = str(fpath)
        try:
            pose_dict = extract_image_dict(
                detector,
                pil_img,
                reference_height_cm=reference_height_cm,
                include_names=False,
            )
            frames_out.append({
                "sample_index": idx,
                "timestamp_sec": t_sec,
                "frame_number": frame_no,
                "frame_image_path": saved_frame_path,
                "status": "ok",
                "person_count": pose_dict["person_count"],
                "people": pose_dict["people"],
            })
        except NoPersonError as err:
            frames_out.append({
                "sample_index": idx,
                "timestamp_sec": t_sec,
                "frame_number": frame_no,
                "frame_image_path": saved_frame_path,
                "status": "no_person",
                "error": str(err),
                "person_count": 0,
                "people": [],
            })

    return {
        **meta,
        "reference_height_cm": reference_height_cm,
        "coordinate_system": "threejs_right_handed_cm (+X right, +Y up, +Z toward viewer)",
        "sampled_count": len(frames_out),
        "frames": frames_out,
    }
