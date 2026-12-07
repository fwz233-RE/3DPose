"""133 COCO-WholeBody keypoint hierarchy, joint editing, and Three.js metric conversion."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

_BODY = (
    "nose", "left_eye", "right_eye", "left_ear", "right_ear",
    "left_shoulder", "right_shoulder", "left_elbow", "right_elbow",
    "left_wrist", "right_wrist", "left_hip", "right_hip",
    "left_knee", "right_knee", "left_ankle", "right_ankle",
)
_FEET = (
    "left_big_toe", "left_small_toe", "left_heel",
    "right_big_toe", "right_small_toe", "right_heel",
)

NAMES: tuple[str, ...] = (
    _BODY
    + _FEET
    + tuple(f"face_{i}" for i in range(68))
    + tuple(f"left_hand_{i}" for i in range(21))
    + tuple(f"right_hand_{i}" for i in range(21))
)

NECK = -1

PARENT: tuple[int | None, ...] = (
    (NECK, 0, 0, 1, 2, 11, 12, 5, 6, 7, 8, None, None, 11, 12, 13, 14)
    + (15, 15, 15, 16, 16, 16)
    + (0,) * 68
    + (9,) * 21
    + (10,) * 21
)

MOVABLE: frozenset[int] = frozenset({0, *range(5, 11), *range(13, 23)})

_CHILDREN: dict[int, list[int]] = {}
for _point, _parent in enumerate(PARENT):
    if _parent is not None and _parent != NECK:
        _CHILDREN.setdefault(_parent, []).append(_point)


def subtree(joint: int) -> tuple[int, ...]:
    found = [joint]
    for point in found:
        found.extend(_CHILDREN.get(point, ()))
    return tuple(sorted(found))


def pivot(points: np.ndarray, joint: int) -> np.ndarray:
    parent = PARENT[joint]
    if parent is None:
        raise ValueError(f"{NAMES[joint]} is a root and does not turn.")
    if parent == NECK:
        return (points[5] + points[6]) / 2
    return points[parent]


def _rotation(u: np.ndarray, v: np.ndarray) -> np.ndarray:
    axis = np.cross(u, v)
    sine = float(np.linalg.norm(axis))
    cosine = float(np.dot(u, v))
    if sine < 1e-12:
        if cosine > 0:
            return np.eye(3)
        axis = np.cross(u, (1.0, 0.0, 0.0))
        if np.linalg.norm(axis) < 1e-6:
            axis = np.cross(u, (0.0, 1.0, 0.0))
        axis = axis / np.linalg.norm(axis)
        return 2 * np.outer(axis, axis) - np.eye(3)
    axis = axis / sine
    cross = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
    return np.eye(3) + sine * cross + (1 - cosine) * (cross @ cross)


def bend(points: np.ndarray, joint: int, target: Sequence[float] | np.ndarray) -> np.ndarray:
    if joint not in MOVABLE:
        raise ValueError(f"Joint {joint} cannot be moved.")
    points = np.array(points, dtype=float)
    centre = pivot(points, joint)
    u = points[joint] - centre
    v = np.asarray(target, dtype=float) - centre
    length, reach = float(np.linalg.norm(u)), float(np.linalg.norm(v))
    if length < 1e-9 or reach < 1e-9:
        return points
    rotation = _rotation(u / length, v / reach)
    moved = list(subtree(joint))
    points[moved] = (points[moved] - centre) @ rotation.T + centre
    return points


@dataclass(frozen=True)
class Edit:
    person: int
    joint: int
    to: tuple[float, float, float]


def apply_edits(points: Sequence[np.ndarray], edits: Sequence[Edit]) -> list[np.ndarray]:
    bent = [np.array(p, dtype=float) for p in points]
    for edit in edits:
        if not 0 <= edit.person < len(bent):
            raise ValueError(f"No person {edit.person}: {len(bent)} found.")
        bent[edit.person] = bend(bent[edit.person], edit.joint, edit.to)
    return bent


def points_to_threejs_cm(
    all_points_px: Sequence[np.ndarray],
    all_scores: Sequence[np.ndarray],
    reference_height_cm: float = 170.0,
    score_threshold: float = 0.3,
) -> list[dict]:
    """Convert pixel-space 3D points (x right, y down, z away) for N people into
    shared Three.js metric space (+X right, +Y up, +Z toward viewer) in centimeters.

    Uses anatomical segment lengths (torso ~29% of height, thigh ~24.5%, shin ~24.5%)
    in 3D to calibrate pixels-per-cm, and places the scene's lowest visible foot/ankle
    near Y=0 while preserving relative X/Y/Z offsets across multiple people.
    """
    if not all_points_px:
        return []

    # Estimate pixels_per_cm for each person from visible 3D limb/torso segments
    scales: list[float] = []
    for pts, sc in zip(all_points_px, all_scores):
        estimates: list[float] = []
        # Torso: mid_hip (11,12) to mid_shoulder (5,6) ~ 0.288 * height
        if min(sc[5], sc[6], sc[11], sc[12]) >= score_threshold:
            mid_sh = (pts[5] + pts[6]) * 0.5
            mid_hp = (pts[11] + pts[12]) * 0.5
            d = float(np.linalg.norm(mid_sh - mid_hp))
            if d > 5.0:
                estimates.append(d / (reference_height_cm * 0.288))
        # Thighs: 11->13, 12->14 ~ 0.245 * height
        for a, b, ratio in ((11, 13, 0.245), (12, 14, 0.245), (13, 15, 0.245), (14, 16, 0.245), (5, 7, 0.186), (6, 8, 0.186)):
            if min(sc[a], sc[b]) >= score_threshold:
                d = float(np.linalg.norm(pts[a] - pts[b]))
                if d > 4.0:
                    estimates.append(d / (reference_height_cm * ratio))
        if estimates:
            scales.append(float(np.median(estimates)))
        else:
            vis = pts[sc >= score_threshold]
            span = float(np.ptp(vis[:, 1])) if len(vis) else 200.0
            scales.append(max(span, 10.0) / reference_height_cm)

    shared_px_per_cm = float(np.median(scales)) if scales else 2.0
    if shared_px_per_cm < 1e-4:
        shared_px_per_cm = 2.0

    # Scene horizontal center = mean hip X across all people
    all_hips_px = np.array([(p[11] + p[12]) * 0.5 for p in all_points_px])
    scene_center_x_px = float(all_hips_px[:, 0].mean())

    converted: list[np.ndarray] = []
    lowest_y_cm = float("inf")

    for pts, sc in zip(all_points_px, all_scores):
        # Flip Y (down -> up) and Z (away -> toward camera)
        cm = np.empty_like(pts, dtype=float)
        cm[:, 0] = (pts[:, 0] - scene_center_x_px) / shared_px_per_cm
        cm[:, 1] = -pts[:, 1] / shared_px_per_cm
        cm[:, 2] = -pts[:, 2] / shared_px_per_cm
        converted.append(cm)

        foot_indices = [i for i in (15, 16, 17, 18, 19, 20, 21, 22) if sc[i] >= score_threshold]
        if not foot_indices:
            foot_indices = [i for i in range(17) if sc[i] >= score_threshold]
        if foot_indices:
            lowest_y_cm = min(lowest_y_cm, float(cm[foot_indices, 1].min()))

    if not np.isfinite(lowest_y_cm):
        lowest_y_cm = 0.0

    results: list[dict] = []
    for cm in converted:
        cm[:, 1] -= lowest_y_cm
        pelvis = ((cm[11] + cm[12]) * 0.5).tolist()
        results.append({
            "pelvis_world_cm": [round(v, 3) for v in pelvis],
            "points_cm": np.round(cm, 3).tolist(),
        })
    return results
