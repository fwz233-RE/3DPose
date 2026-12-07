"""CLI & HTTP Server (aiohttp + CORS) for CPU 3D Pose Extraction (Image + Video)."""

from __future__ import annotations

import argparse
import asyncio
import base64
import io
import json
import sys
from pathlib import Path

from PIL import Image

from .detect import DEFAULT_WEIGHTS_DIR, Detector, NoPersonError, extract_image_dict
from .video import extract_video_dict


def _cors_headers() -> dict[str, str]:
    return {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
    }


def run_server(host: str = "127.0.0.1", port: int = 7871, weights_dir: Path | None = None) -> None:
    from aiohttp import web

    detector = Detector(weights_dir=weights_dir)

    @web.middleware
    async def cors_middleware(request: web.Request, handler):
        if request.method == "OPTIONS":
            return web.Response(status=204, headers=_cors_headers())
        try:
            resp = await handler(request)
        except web.HTTPException as ex:
            ex.headers.update(_cors_headers())
            raise
        except Exception as err:  # noqa: BLE001
            return web.json_response({"error": str(err)}, status=400, headers=_cors_headers())
        resp.headers.update(_cors_headers())
        return resp

    async def handle_health(_request: web.Request) -> web.Response:
        return web.json_response({
            "status": "ok",
            "service": "3dpose-extractor",
            "device": "cpu",
            "keypoints": 133,
            "weights_dir": str(weights_dir or DEFAULT_WEIGHTS_DIR),
        })

    async def handle_image(request: web.Request) -> web.Response:
        body = await request.json()
        ref_h = float(body.get("reference_height_cm", 170.0))
        include_names = bool(body.get("include_names", False))

        if "image_path" in body and body["image_path"]:
            img = Image.open(body["image_path"])
        elif "image_base64" in body and body["image_base64"]:
            raw_b64 = str(body["image_base64"])
            if "," in raw_b64 and raw_b64.startswith("data:"):
                raw_b64 = raw_b64.split(",", 1)[1]
            img = Image.open(io.BytesIO(base64.b64decode(raw_b64)))
        else:
            return web.json_response({"error": "Provide image_path or image_base64"}, status=400)

        loop = asyncio.get_running_loop()
        result = await loop.run_in_executor(
            None,
            lambda: extract_image_dict(detector, img, reference_height_cm=ref_h, include_names=include_names),
        )
        return web.json_response(result)

    async def handle_video(request: web.Request) -> web.Response:
        body = await request.json()
        video_path = body.get("video_path")
        if not video_path:
            return web.json_response({"error": "Provide video_path"}, status=400)
        timestamps = body.get("timestamps_sec")
        max_frames = int(body.get("max_frames", 4))
        ref_h = float(body.get("reference_height_cm", 170.0))
        save_dir = body.get("save_frames_dir")

        loop = asyncio.get_running_loop()
        result = await loop.run_in_executor(
            None,
            lambda: extract_video_dict(
                detector,
                video_path,
                timestamps_sec=timestamps,
                max_frames=max_frames,
                reference_height_cm=ref_h,
                save_frames_dir=save_dir,
            ),
        )
        return web.json_response(result)

    app = web.Application(middlewares=[cors_middleware], client_max_size=50 * 1024 * 1024)
    app.router.add_get("/api/health", handle_health)
    app.router.add_post("/api/extract/image", handle_image)
    app.router.add_post("/api/extract/video", handle_video)

    print(f"[3dpose-extractor] Listening on http://{host}:{port}", flush=True)
    web.run_app(app, host=host, port=port, print=None)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="extractor", description="CPU 133-point 3D pose extractor")
    parser.add_argument("--weights-dir", type=Path, default=None, help="ONNX model cache folder")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_img = sub.add_parser("image", help="Extract 3D poses from an image")
    p_img.add_argument("--input", "-i", type=Path, required=True, help="Input image path")
    p_img.add_argument("--out", "-o", type=Path, default=None, help="Output JSON path (stdout if omitted)")
    p_img.add_argument("--height-cm", type=float, default=170.0, help="Reference human height in cm")
    p_img.add_argument("--names", action="store_true", help="Include 133 keypoint names list")

    p_vid = sub.add_parser("video", help="Extract 3D poses from video timestamps")
    p_vid.add_argument("--input", "-i", type=Path, required=True, help="Input video path")
    p_vid.add_argument("--timestamps", "-t", type=str, default="", help="Comma-separated seconds, e.g. 0.5,1.2,1.8")
    p_vid.add_argument("--max-frames", type=int, default=4, help="Uniform keyframes if timestamps omitted")
    p_vid.add_argument("--save-frames", type=Path, default=None, help="Optional folder to save sampled RGB frames")
    p_vid.add_argument("--height-cm", type=float, default=170.0, help="Reference human height in cm")
    p_vid.add_argument("--out", "-o", type=Path, default=None, help="Output JSON path")

    p_srv = sub.add_parser("serve", help="Run local HTTP JSON server")
    p_srv.add_argument("--host", type=str, default="127.0.0.1")
    p_srv.add_argument("--port", type=int, default=7871)

    args = parser.parse_args(argv)

    if args.cmd == "serve":
        run_server(host=args.host, port=args.port, weights_dir=args.weights_dir)
        return 0

    detector = Detector(weights_dir=args.weights_dir)
    try:
        if args.cmd == "image":
            img = Image.open(args.input)
            data = extract_image_dict(
                detector,
                img,
                reference_height_cm=args.height_cm,
                include_names=args.names,
            )
        elif args.cmd == "video":
            ts = [float(x.strip()) for x in args.timestamps.split(",") if x.strip()] if args.timestamps else None
            data = extract_video_dict(
                detector,
                args.input,
                timestamps_sec=ts,
                max_frames=args.max_frames,
                reference_height_cm=args.height_cm,
                save_frames_dir=args.save_frames,
            )
        else:
            return 1
    except NoPersonError as err:
        sys.stderr.write(f"NoPersonError: {err}\n")
        return 2

    payload = json.dumps(data, ensure_ascii=False, indent=2)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(payload, encoding="utf-8")
        print(f"Wrote {args.out} ({data.get('person_count', data.get('sampled_count', 0))} items)")
    else:
        print(payload)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
