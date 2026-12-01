#!/usr/bin/env python3
"""
Deterministic 60 fps Playwright Video Frame Capture for "THE FOURTH WINDOW".

Reads video/edit_manifest.json and captures every `demo_capture` segment
at 1920x1080 60 fps via window.__advanceTo / window.__stepFrame under
Chromium WebGL2 SwiftShader with zero console/page/HTTP errors.

Writes visually lossless CRF-10 yuv444p .mkv clip files into video/raw_frames/
(one clip per segment, with exact dissolve handles preserved so beat-internal
timestamps stay 100% millisecond-locked to game/story.js and audio_timeline.json).
"""

from __future__ import annotations

import argparse
import concurrent.futures
import functools
import http.server
import json
import socketserver
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

from playwright.sync_api import ConsoleMessage, Page, sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
MANIFEST_PATH = REPO_ROOT / "video" / "edit_manifest.json"
RAW_FRAMES_DIR = REPO_ROOT / "video" / "raw_frames"

VIEWPORT = {"width": 1920, "height": 1080}
CHROMIUM_ARGS_D3D11 = [
    "--use-gl=angle",
    "--use-angle=d3d11",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--autoplay-policy=no-user-gesture-required",
]
CHROMIUM_ARGS_SWIFTSHADER = [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--autoplay-policy=no-user-gesture-required",
]

# Hide game HUD for clean atmospheric teaser / blurred prompt-card backdrop
HIDE_HUD_CSS = """
#hud-root {
  opacity: 0 !important;
  visibility: hidden !important;
}
"""

# Reposition .hud-watchman cleanly to top-right beside the brass compass during
# 16:9 X video capture so the official top-left make.fun badge (x=96..426, y=96..224)
# has >1000px horizontal clearance and NEVER covers "03:14 AM · HOUSES LIT: 4 / 3".
VIDEO_SAFE_HUD_CSS = """
.hud-watchman {
  top: 42px !important;
  left: auto !important;
  right: 136px !important;
  align-items: flex-end !important;
  text-align: right !important;
}
"""


class QuietStaticHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".wav": "audio/wav",
        ".png": "image/png",
    }

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return


class LocalStaticServer:
    def __init__(self, root: Path) -> None:
        self.root = root
        self._httpd: socketserver.TCPServer | None = None
        self._thread: threading.Thread | None = None
        self.port: int = 0

    def __enter__(self) -> "LocalStaticServer":
        handler = functools.partial(QuietStaticHandler, directory=str(self.root))
        self._httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self._httpd.daemon_threads = True
        self.port = int(self._httpd.server_address[1])
        self._thread = threading.Thread(target=self._httpd.serve_forever, daemon=True)
        self._thread.start()
        return self

    @property
    def base_url(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        if self._httpd is not None:
            self._httpd.shutdown()
            self._httpd.server_close()
        if self._thread is not None:
            self._thread.join(timeout=3.0)


def build_capture_jobs(manifest: dict[str, Any]) -> list[dict[str, Any]]:
    """
    Build exact capture jobs from manifest.json.
    Merges gp_06_house4_climax + endcard_backdrop into a single continuous capture
    (plus extra_tail_buffer_frames) so rain & lantern sputter flow uninterrupted
    into the blurred press-pack end card.
    """
    fps = int(manifest["video"]["fps"])
    extra_tail = int(manifest["video"].get("extra_tail_buffer_frames", 36))
    segs = manifest["segments"]

    jobs: list[dict[str, Any]] = []
    i = 0
    while i < len(segs):
        seg = segs[i]
        if seg.get("kind") != "demo_capture":
            i += 1
            continue

        seg_id = seg["id"]
        speed = float(seg.get("speed", 1.0))
        d_in = int(seg.get("dissolve_in_frames", 0))
        d_out = int(seg.get("dissolve_out_frames", 0))
        handle_in = d_in // 2
        handle_out = d_out - (d_out // 2)

        main_frames = int(seg["frame_count"])
        demo_start = float(seg["demo_start_sec"])
        hide_hud = bool(seg.get("hide_game_hud", False))

        # Merge gp_06_house4_climax + endcard_backdrop into one seamless clip
        merged_ids = [seg_id]
        if (
            seg_id == "gp_06_house4_climax"
            and i + 1 < len(segs)
            and segs[i + 1]["id"] == "endcard_backdrop"
        ):
            nxt = segs[i + 1]
            main_frames += int(nxt["frame_count"])
            handle_out = extra_tail
            merged_ids.append(nxt["id"])
            i += 1

        first_demo_sec = max(0.0, demo_start - handle_in * speed / fps)
        # Recompute actual handle_in if clamped at 0.0
        actual_handle_in = int(round((demo_start - first_demo_sec) * fps / speed))
        total_frames = actual_handle_in + main_frames + handle_out

        jobs.append(
            {
                "job_id": seg_id,
                "merged_ids": merged_ids,
                "out_mkv": str(RAW_FRAMES_DIR / f"{seg_id}.mkv"),
                "fps": fps,
                "speed": speed,
                "demo_start_sec": demo_start,
                "first_demo_sec": first_demo_sec,
                "handle_in": actual_handle_in,
                "main_frames": main_frames,
                "handle_out": handle_out,
                "total_frames": total_frames,
                "hide_hud": hide_hud,
            }
        )
        i += 1

    return jobs


def probe_video_frames(mkv_path: Path) -> dict[str, Any]:
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-count_frames",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=codec_name,width,height,pix_fmt,nb_read_frames,r_frame_rate",
        "-of",
        "json",
        str(mkv_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=True)
    data = json.loads(proc.stdout)
    return data["streams"][0]


def advance_monotonic(page: Page, target_sec: float, current_sec: float, dt: float = 1.0 / 60.0) -> float:
    """Advance simulation monotonically in safe chunks without rendering intermediate frames."""
    if target_sec <= current_sec + 1e-6:
        return current_sec
    t = current_sec
    while t < target_sec - 1e-5:
        nxt = min(target_sec, t + 2.5)
        t = float(page.evaluate("([sec, dt]) => window.__advanceTo(sec, dt)", [nxt, dt]))
    return t


def capture_job_worker(
    base_url: str, job: dict[str, Any], force: bool = False, gl_backend: str = "d3d11"
) -> dict[str, Any]:
    """Playwright worker capturing one segment job directly into a CRF-10 yuv444p MKV."""
    t0 = time.perf_counter()
    job_id = job["job_id"]
    out_mkv = Path(job["out_mkv"])
    out_mkv.parent.mkdir(parents=True, exist_ok=True)
    total_frames = int(job["total_frames"])

    if not force and out_mkv.exists() and out_mkv.stat().st_size > 100_000:
        try:
            st = probe_video_frames(out_mkv)
            if int(st.get("nb_read_frames", 0)) == total_frames:
                return {
                    "job_id": job_id,
                    "skipped_cached": True,
                    "frames": total_frames,
                    "out_mkv": str(out_mkv),
                    "elapsed_sec": round(time.perf_counter() - t0, 2),
                    "errors": [],
                }
        except Exception:
            pass

    fps = int(job["fps"])
    dt = 1.0 / fps
    speed = float(job["speed"])
    first_demo_sec = float(job["first_demo_sec"])
    hide_hud = bool(job["hide_hud"])

    console_errors: list[str] = []
    page_errors: list[str] = []
    failed_requests: list[str] = []

    ffmpeg_cmd = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "image2pipe",
        "-vcodec",
        "png",
        "-framerate",
        str(fps),
        "-i",
        "-",
        "-c:v",
        "libx264",
        "-crf",
        "10",
        "-preset",
        "veryfast",
        "-pix_fmt",
        "yuv444p",
        "-an",
        str(out_mkv),
    ]

    ff_proc = subprocess.Popen(
        ffmpeg_cmd,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    assert ff_proc.stdin is not None

    chromium_args = CHROMIUM_ARGS_D3D11 if gl_backend == "d3d11" else CHROMIUM_ARGS_SWIFTSHADER
    frames_written = 0
    webgl_ok = False
    webgl_renderer = ""
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=chromium_args)
            context = browser.new_context(viewport=VIEWPORT, device_scale_factor=1)
            page = context.new_page()
            page.set_default_timeout(180000)

            def on_console(msg: ConsoleMessage) -> None:
                if msg.type == "error":
                    console_errors.append(msg.text)

            page.on("console", on_console)
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on(
                "requestfailed",
                lambda req: failed_requests.append(f"FAILED {req.url}: {req.failure}"),
            )
            page.on(
                "response",
                lambda resp: failed_requests.append(f"HTTP {resp.status} {resp.url}")
                if resp.status >= 400
                else None,
            )

            page.goto(f"{base_url}/index.html?demo=1", wait_until="domcontentloaded")
            page.wait_for_function("() => window.__GAME_READY__ === true", timeout=30000)
            page.add_style_tag(content=HIDE_HUD_CSS if hide_hud else VIDEO_SAFE_HUD_CSS)

            gl_info = page.evaluate(
                """() => {
                    const c = document.getElementById('game-canvas') || document.querySelector('canvas');
                    if (!c) return { ok: false, renderer: null };
                    const gl = c.getContext('webgl2') || c.getContext('webgl');
                    if (!gl || gl.isContextLost()) return { ok: false, renderer: null };
                    const ext = gl.getExtension('WEBGL_debug_renderer_info');
                    return {
                        ok: true,
                        renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
                    };
                }"""
            )
            webgl_ok = bool(gl_info.get("ok"))
            webgl_renderer = str(gl_info.get("renderer") or "")
            if not webgl_ok:
                raise RuntimeError(f"[{job_id}] WebGL context failed to initialize ({gl_backend})")

            sim_t = 0.0
            if first_demo_sec > 1e-6:
                sim_t = advance_monotonic(page, first_demo_sec, sim_t, dt=dt)
            else:
                sim_t = float(page.evaluate("() => window.__stepFrame(0.0001)"))

            for frame_idx in range(total_frames):
                if frame_idx > 0:
                    if abs(speed - 1.0) < 1e-6:
                        sim_t = float(page.evaluate("(d) => window.__stepFrame(d)", dt))
                    else:
                        target_t = first_demo_sec + frame_idx * speed * dt
                        sim_t = float(
                            page.evaluate("([sec, d]) => window.__advanceTo(sec, d)", [target_t, dt])
                        )

                png_bytes = page.screenshot(type="png")
                ff_proc.stdin.write(png_bytes)
                frames_written += 1

                if frames_written % 60 == 0 or frames_written == total_frames:
                    elapsed = time.perf_counter() - t0
                    rate = frames_written / max(elapsed, 1e-3)
                    print(
                        f"[{job_id}] {frames_written}/{total_frames} frames "
                        f"(sim_t={sim_t:.3f}s, {rate:.1f} fps)",
                        flush=True,
                    )

            browser.close()
    finally:
        try:
            ff_proc.stdin.close()
        except Exception:
            pass
        ff_out, ff_err = ff_proc.communicate(timeout=60)
        if ff_proc.returncode != 0:
            raise RuntimeError(
                f"[{job_id}] ffmpeg failed (rc={ff_proc.returncode}): {ff_err.decode('utf-8', 'replace')}"
            )

    probe = probe_video_frames(out_mkv)
    read_frames = int(probe.get("nb_read_frames", 0))
    errors = console_errors + page_errors + failed_requests
    if read_frames != total_frames:
        errors.append(f"Frame count mismatch: expected {total_frames}, got {read_frames}")

    return {
        "job_id": job_id,
        "merged_ids": job["merged_ids"],
        "out_mkv": str(out_mkv),
        "frames": read_frames,
        "handle_in": job["handle_in"],
        "main_frames": job["main_frames"],
        "handle_out": job["handle_out"],
        "first_demo_sec": job["first_demo_sec"],
        "demo_start_sec": job["demo_start_sec"],
        "speed": speed,
        "hide_hud": hide_hud,
        "webgl_ok": webgl_ok,
        "webgl_renderer": webgl_renderer,
        "size_bytes": out_mkv.stat().st_size,
        "elapsed_sec": round(time.perf_counter() - t0, 2),
        "errors": errors,
    }


def detect_best_gl_backend() -> str:
    """Prefer hardware ANGLE D3D11 WebGL2 on Windows; fall back cleanly to SwiftShader."""
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=CHROMIUM_ARGS_D3D11)
            ctx = browser.new_context(viewport={"width": 320, "height": 180})
            page = ctx.new_page()
            page.set_content("<canvas id='c' width='320' height='180'></canvas>")
            ok = bool(
                page.evaluate(
                    """() => {
                        const gl = document.getElementById('c').getContext('webgl2');
                        return Boolean(gl) && !gl.isContextLost();
                    }"""
                )
            )
            browser.close()
            if ok:
                return "d3d11"
    except Exception:
        pass
    return "swiftshader"


def main() -> int:
    parser = argparse.ArgumentParser(description="Capture 60 fps Playwright gameplay clips")
    parser.add_argument("--workers", type=int, default=3, help="Parallel Playwright browsers")
    parser.add_argument("--force", action="store_true", help="Re-capture even if cached clip exists")
    parser.add_argument("--only", type=str, default="", help="Comma-separated job_ids to capture")
    parser.add_argument(
        "--gl-backend",
        choices=["auto", "d3d11", "swiftshader"],
        default="auto",
        help="ANGLE WebGL backend",
    )
    args = parser.parse_args()

    gl_backend = detect_best_gl_backend() if args.gl_backend == "auto" else args.gl_backend
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    jobs = build_capture_jobs(manifest)

    if args.only.strip():
        wanted = {x.strip() for x in args.only.split(",") if x.strip()}
        jobs = [j for j in jobs if j["job_id"] in wanted]

    RAW_FRAMES_DIR.mkdir(parents=True, exist_ok=True)
    t_start = time.perf_counter()
    print(
        f"Capturing {len(jobs)} jobs ({sum(j['total_frames'] for j in jobs)} total 1920x1080 frames) "
        f"with {args.workers} parallel workers (gl_backend={gl_backend})...",
        flush=True,
    )

    results: list[dict[str, Any]] = []
    with LocalStaticServer(REPO_ROOT) as srv:
        # Sort longest jobs first so parallel workers finish tightly balanced
        ordered_jobs = sorted(jobs, key=lambda j: j["total_frames"], reverse=True)
        with concurrent.futures.ProcessPoolExecutor(max_workers=max(1, args.workers)) as pool:
            fut_map = {
                pool.submit(capture_job_worker, srv.base_url, job, args.force, gl_backend): job["job_id"]
                for job in ordered_jobs
            }
            for fut in concurrent.futures.as_completed(fut_map):
                res = fut.result()
                results.append(res)
                print(
                    f"DONE [{res['job_id']}]: {res['frames']} frames in {res['elapsed_sec']}s "
                    f"(errors={len(res['errors'])})",
                    flush=True,
                )

    # Restore manifest order for capture_index.json
    order_idx = {j["job_id"]: idx for idx, j in enumerate(jobs)}
    results.sort(key=lambda r: order_idx.get(r["job_id"], 999))

    all_errors = [f"{r['job_id']}: {e}" for r in results for e in r["errors"]]
    index_data = {
        "manifest_path": str(MANIFEST_PATH),
        "total_elapsed_sec": round(time.perf_counter() - t_start, 2),
        "passed": len(all_errors) == 0,
        "error_count": len(all_errors),
        "errors": all_errors,
        "clips": {r["job_id"]: r for r in results},
    }
    index_path = RAW_FRAMES_DIR / "capture_index.json"
    index_path.write_text(json.dumps(index_data, indent=2), encoding="utf-8")

    print(
        f"\nCapture finished in {index_data['total_elapsed_sec']}s | "
        f"passed={index_data['passed']} | errors={index_data['error_count']}",
        flush=True,
    )
    if all_errors:
        for err in all_errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
