"""Standalone CPU 3D Human Pose Extractor (133 COCO-WholeBody points) for Image & Video."""

from .body import Edit, MOVABLE, NAMES, PARENT, apply_edits, bend
from .detect import DEFAULT_WEIGHTS_DIR, Detector, NoPersonError, Person, extract_image_dict
from .video import extract_video_dict

__all__ = [
    "DEFAULT_WEIGHTS_DIR",
    "Detector",
    "Edit",
    "MOVABLE",
    "NAMES",
    "NoPersonError",
    "PARENT",
    "Person",
    "apply_edits",
    "bend",
    "extract_image_dict",
    "extract_video_dict",
]
