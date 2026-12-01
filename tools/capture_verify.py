#!/usr/bin/env python3
"""
Playwright visual, DOM, interactive control, and audio verification harness
for "THE FOURTH WINDOW".

Modes:
  --milestone 01_greybox|02_lantern_shadows|03_water_rain|04_story_final
      Captures a 1920x1080 PNG into capture/milestones/<name>.png and checks
      WebGL context, non-blank render, and zero console/page/HTTP errors.

  --verify-all
      Runs the complete Stage 4 verification suite at 1920x1080:
        - Captures capture/milestones/04_story_final.png
        - Captures 5 verification shots under capture/verify/:
            01_start_campfire_hud.png
            02a_lantern_lit.png
            02b_lantern_stowed.png
            03_bridge_water_reflections.png
            04_house4_climax_reveal.png
        - Verifies watchman center-region luminance drop (lantern lit vs stowed)
        - Verifies HUD elements (readout, compass SVG, kinetic subtitles, Chladni canvas, 4 / 3 twist)
        - Extracts and verifies window.__getAudioTimeline() -> capture/verify/audio_timeline.json
        - Runs manual interactive controls test (non-demo mode: WASD, [F], [E])
        - Audits capture/audio_verify/audio_report.json from procedural audio synthesis
        - Writes capture/verify/verify_report.json
"""

from __future__ import annotations

import argparse
import functools
import http.server
import json
import math
import shutil
import socketserver
import sys
import threading
import time
from pathlib import Path
from typing import Any

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import ConsoleMessage, Page, sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
MILESTONES_DIR = REPO_ROOT / "capture" / "milestones"
VERIFY_DIR = REPO_ROOT / "capture" / "verify"
AUDIO_REPORT_PATH = REPO_ROOT / "capture" / "audio_verify" / "audio_report.json"

VIEWPORT = {"width": 1920, "height": 1080}
CHROMIUM_ARGS = [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--autoplay-policy=no-user-gesture-required",
]

# Fallback keyframe times matching game/demoDirector.js contract.
DEFAULT_KEYFRAMES = {
    "start_campfire": 2.4,
    "lantern_stowed": 7.4,
    "lantern_lit": 9.0,
    "bridge_reflections": 12.6,
    "house4_warning": 25.4,
    "house4_lightning": 31.45,
    "house4_climax": 32.35,
    "demo_end": 36.6,
}

REQUIRED_DIALOGUE_IDS = ("intro", "warning", "whisper")
REQUIRED_SFX_IDS = ("bell", "lanternClick", "doorCreak", "thunder", "bassSting", "footstep")


class QuietStaticHandler(http.server.SimpleHTTPRequestHandler):
    """Static file handler with explicit ES module MIME types and quiet logging."""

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
    """Context manager running an in-process HTTP server on an ephemeral localhost port."""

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


class PageDiagnostics:
    """Collects console errors, warnings, uncaught page errors, and failed requests."""

    def __init__(self) -> None:
        self.console_errors: list[str] = []
        self.console_warnings: list[str] = []
        self.page_errors: list[str] = []
        self.failed_requests: list[str] = []

    def attach(self, page: Page) -> None:
        def on_console(msg: ConsoleMessage) -> None:
            text = f"[{msg.type}] {msg.text}"
            if msg.type == "error":
                self.console_errors.append(text)
            elif msg.type == "warning":
                self.console_warnings.append(text)

        def on_pageerror(err: Exception) -> None:
            self.page_errors.append(str(err))

        def on_requestfailed(req: Any) -> None:
            self.failed_requests.append(f"FAILED {req.method} {req.url}: {req.failure}")

        def on_response(resp: Any) -> None:
            if resp.status >= 400:
                self.failed_requests.append(f"HTTP {resp.status} {resp.url}")

        page.on("console", on_console)
        page.on("pageerror", on_pageerror)
        page.on("requestfailed", on_requestfailed)
        page.on("response", on_response)

    def has_errors(self) -> bool:
        return bool(self.console_errors or self.page_errors or self.failed_requests)

    def to_dict(self) -> dict[str, Any]:
        return {
            "console_errors": self.console_errors,
            "console_warnings": self.console_warnings,
            "page_errors": self.page_errors,
            "failed_requests": self.failed_requests,
        }


def analyze_image(path: Path) -> dict[str, Any]:
    """Compute basic image quality, luminance, and non-blank metrics."""
    with Image.open(path) as img:
        rgb = img.convert("RGB")
        w, h = rgb.size
        stat_rgb = ImageStat.Stat(rgb)
        gray = rgb.convert("L")
        stat_l = ImageStat.Stat(gray)

        # Center 520x520 crop roughly centered on the watchman in isometric view.
        cx, cy = w // 2, h // 2
        half = 260
        center_crop = gray.crop((cx - half, cy - half, cx + half, cy + half))
        center_stat = ImageStat.Stat(center_crop)

        # Tighter 300x300 watchman pool around center.
        half_tight = 150
        tight_crop = gray.crop((cx - half_tight, cy - half_tight, cx + half_tight, cy + half_tight))
        tight_stat = ImageStat.Stat(tight_crop)

        hist = gray.histogram()
        total_px = w * h
        pure_black_ratio = hist[0] / total_px if total_px else 1.0
        near_black_ratio = sum(hist[:6]) / total_px if total_px else 1.0
        bright_ratio = sum(hist[160:]) / total_px if total_px else 0.0

        mean_luma = float(stat_l.mean[0])
        std_luma = float(stat_l.stddev[0])
        is_blank = (std_luma < 2.0) or (mean_luma < 1.0)

        return {
            "path": str(path),
            "width": w,
            "height": h,
            "mean_rgb": [round(float(v), 2) for v in stat_rgb.mean],
            "mean_luma": round(mean_luma, 2),
            "std_luma": round(std_luma, 2),
            "center_520_luma": round(float(center_stat.mean[0]), 2),
            "center_300_luma": round(float(tight_stat.mean[0]), 2),
            "pure_black_ratio": round(pure_black_ratio, 4),
            "near_black_ratio": round(near_black_ratio, 4),
            "bright_pixel_ratio": round(bright_ratio, 4),
            "is_blank": is_blank,
        }


def image_diff_mean(path_a: Path, path_b: Path) -> float:
    """Mean grayscale absolute pixel difference between two same-sized images."""
    with Image.open(path_a) as ia, Image.open(path_b) as ib:
        diff = ImageChops.difference(ia.convert("L"), ib.convert("L"))
        stat = ImageStat.Stat(diff)
        return round(float(stat.mean[0]), 3)


def check_webgl_and_canvas(page: Page) -> dict[str, Any]:
    """Verify the main canvas exists, matches 1920x1080, and has an active WebGL context."""
    return page.evaluate(
        """() => {
            const canvas = document.getElementById('game-canvas') || document.querySelector('canvas');
            if (!canvas) {
                return { ok: false, reason: 'No canvas element found' };
            }
            const rect = canvas.getBoundingClientRect();
            let gl = null;
            let contextType = null;
            try {
                gl = canvas.getContext('webgl2');
                if (gl) contextType = 'webgl2';
            } catch (e) {}
            if (!gl) {
                try {
                    gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
                    if (gl) contextType = 'webgl';
                } catch (e) {}
            }
            let renderer = null;
            let vendor = null;
            let contextLost = true;
            if (gl) {
                contextLost = Boolean(gl.isContextLost && gl.isContextLost());
                try {
                    renderer = gl.getParameter(gl.RENDERER);
                    vendor = gl.getParameter(gl.VENDOR);
                } catch (e) {}
            }
            return {
                ok: Boolean(gl) && !contextLost && canvas.width > 0 && canvas.height > 0,
                contextType,
                contextLost,
                renderer,
                vendor,
                canvasWidth: canvas.width,
                canvasHeight: canvas.height,
                cssWidth: Math.round(rect.width),
                cssHeight: Math.round(rect.height),
                gameReady: Boolean(window.__GAME_READY__),
                hasStepFrame: typeof window.__stepFrame === 'function',
                hasAdvanceTo: typeof window.__advanceTo === 'function',
                hasGetAudioTimeline: typeof window.__getAudioTimeline === 'function',
                hasDemoKeyframes: Boolean(window.__DEMO_KEYFRAMES__),
            };
        }"""
    )


def inspect_hud_state(page: Page) -> dict[str, Any]:
    """Inspect HUD DOM elements and Chladni canvas activity."""
    return page.evaluate(
        """() => {
            const hud = document.getElementById('hud-root');
            if (!hud) return { present: false };
            const text = (hud.innerText || '').trim();
            const svgCount = hud.querySelectorAll('svg').length;
            const canvases = Array.from(hud.querySelectorAll('canvas'));
            const chladniStats = canvases.map((c) => {
                let nonZero = 0;
                let maxAlpha = 0;
                try {
                    if (c.width > 0 && c.height > 0) {
                        const tmp = document.createElement('canvas');
                        tmp.width = c.width;
                        tmp.height = c.height;
                        const ctx = tmp.getContext('2d', { willReadFrequently: true });
                        if (ctx) {
                            ctx.drawImage(c, 0, 0);
                            const data = ctx.getImageData(0, 0, c.width, c.height).data;
                            for (let i = 3; i < data.length; i += 4) {
                                if (data[i] > 10) nonZero++;
                                if (data[i] > maxAlpha) maxAlpha = data[i];
                            }
                        }
                    }
                } catch (e) {}
                const style = window.getComputedStyle(c);
                return {
                    id: c.id || null,
                    className: c.className || null,
                    width: c.width,
                    height: c.height,
                    opacity: parseFloat(style.opacity || '1'),
                    nonZeroPixels: nonZero,
                    maxAlpha,
                };
            });
            const subtitleEl = hud.querySelector('[class*="subtitle"], [id*="subtitle"]');
            const activeWords = hud.querySelectorAll('.word.active, .is-active, [data-state="active"], .word-active, .active').length;
            const twistEl = hud.querySelector('.twist, .is-twist, [data-twist="true"], .crimson, .alert');
            const isVis = (el) => {
                if (!el) return false;
                const st = window.getComputedStyle(el);
                return st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity || '1') > 0.08;
            };
            const startEl = hud.querySelector('.hud-start-overlay');
            const objEl = hud.querySelector('.hud-objective');
            const promptEl = hud.querySelector('.hud-interact, .hud-inspect, .hud-inspect-prompt, [class*="inspect"]');
            const endingEl = hud.querySelector('.hud-ending-overlay');
            const gameState = typeof window.__getGameState === 'function' ? window.__getGameState() : null;
            return {
                present: true,
                text,
                svgCount,
                chladniCanvases: chladniStats,
                subtitleText: subtitleEl ? (subtitleEl.innerText || '').trim() : null,
                activeWordCount: activeWords,
                hasTwistClass: Boolean(twistEl),
                hasFourOfThree: text.includes('4 / 3') || text.includes('4/3'),
                startOverlayVisible: isVis(startEl),
                startOverlayText: startEl ? (startEl.innerText || '').trim() : null,
                objectiveVisible: isVis(objEl) && Boolean((objEl.innerText || '').trim()),
                objectiveText: objEl ? (objEl.innerText || '').trim() : null,
                inspectPromptVisible: isVis(promptEl) && Boolean((promptEl.innerText || '').trim()),
                inspectPromptText: promptEl ? (promptEl.innerText || '').trim() : null,
                endingVisible: isVis(endingEl),
                endingText: endingEl ? (endingEl.innerText || '').trim() : null,
                gameState,
            };
        }"""
    )


def wait_for_game_ready(page: Page, timeout_ms: int = 30000) -> None:
    page.wait_for_function("() => window.__GAME_READY__ === true", timeout=timeout_ms)


def step_frames(page: Page, count: int, dt: float = 1.0 / 60.0) -> None:
    """Advance simulation by `count` deterministic steps via window.__stepFrame."""
    has_step = page.evaluate("() => typeof window.__stepFrame === 'function'")
    if not has_step:
        page.wait_for_timeout(int(count * dt * 1000))
        return
    chunk = 15
    remaining = count
    while remaining > 0:
        n = min(chunk, remaining)
        page.evaluate(
            """([n, dt]) => {
                for (let i = 0; i < n; i++) {
                    window.__stepFrame(dt);
                }
            }""",
            [n, dt],
        )
        remaining -= n


def advance_to(page: Page, target_sec: float, current_sec: float, dt: float = 1.0 / 60.0) -> float:
    """Advance simulation monotonically to target_sec using __advanceTo or __stepFrame."""
    if target_sec <= current_sec + 1e-6:
        return current_sec
    has_advance = page.evaluate("() => typeof window.__advanceTo === 'function'")
    if has_advance:
        # Advance in chunks of up to 2.5s so each evaluate stays responsive under SwiftShader.
        t = current_sec
        while t < target_sec - 1e-4:
            nxt = min(target_sec, t + 2.5)
            page.evaluate("([sec, dt]) => window.__advanceTo(sec, dt)", [nxt, dt])
            t = nxt
        return target_sec

    steps = max(1, int(round((target_sec - current_sec) / dt)))
    step_frames(page, steps, dt)
    return current_sec + steps * dt


def run_key_sequence(page: Page, seq: str, dt: float = 1.0 / 60.0) -> None:
    """
    Execute a comma-separated key sequence like "KeyD:2.4,KeyW:0.6" or "KeyD+KeyW:1.5".
    Each step dispatches keydown, advances simulation frames, then dispatches keyup.
    """
    if not seq.strip():
        return
    for item in seq.split(","):
        item = item.strip()
        if not item:
            continue
        if ":" in item:
            keys_part, dur_part = item.split(":", 1)
            dur = float(dur_part)
        else:
            keys_part, dur = item, 0.25
        keys = [k.strip() for k in keys_part.split("+") if k.strip()]
        for k in keys:
            page.keyboard.down(k)
        frames = max(1, int(round(dur / dt)))
        step_frames(page, frames, dt)
        for k in reversed(keys):
            page.keyboard.up(k)
        step_frames(page, 2, dt)


def maybe_copy(src: Path, copy_to: Path | None, dest_name: str | None = None) -> str | None:
    if copy_to is None:
        return None
    copy_to.mkdir(parents=True, exist_ok=True)
    dst = copy_to / (dest_name or src.name)
    shutil.copy2(src, dst)
    return str(dst)


def run_milestone(args: argparse.Namespace) -> int:
    milestone = args.milestone
    MILESTONES_DIR.mkdir(parents=True, exist_ok=True)
    out_path = Path(args.out) if args.out else (MILESTONES_DIR / f"{milestone}.png")
    out_path.parent.mkdir(parents=True, exist_ok=True)

    query = args.query
    if query is None and milestone == "04_story_final":
        query = "demo=1"

    with LocalStaticServer(REPO_ROOT) as srv:
        url = f"{srv.base_url}/index.html"
        if query:
            url = f"{url}?{query.lstrip('?')}"

        diag = PageDiagnostics()
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=CHROMIUM_ARGS)
            context = browser.new_context(viewport=VIEWPORT, device_scale_factor=1)
            page = context.new_page()
            page.set_default_timeout(180000)
            diag.attach(page)

            page.goto(url, wait_until="domcontentloaded")
            wait_for_game_ready(page, timeout_ms=30000)
            webgl = check_webgl_and_canvas(page)

            current_t = 0.0
            if args.advance_to is not None:
                current_t = advance_to(page, float(args.advance_to), current_t, dt=args.dt)
            elif args.steps > 0:
                step_frames(page, args.steps, dt=args.dt)
                current_t = args.steps * args.dt

            if args.key_seq:
                run_key_sequence(page, args.key_seq, dt=args.dt)

            if args.eval_js:
                page.evaluate(args.eval_js)
                step_frames(page, 4, dt=args.dt)

            # Ensure final frame is rendered and painted.
            step_frames(page, 2, dt=args.dt)
            page.screenshot(path=str(out_path))
            hud = inspect_hud_state(page)
            browser.close()

    img_stats = analyze_image(out_path)
    copied = maybe_copy(out_path, Path(args.copy_to) if args.copy_to else None)

    passed = (
        not diag.has_errors()
        and bool(webgl.get("ok"))
        and not img_stats["is_blank"]
    )
    report = {
        "mode": "milestone",
        "milestone": milestone,
        "url": url,
        "sim_time_sec": round(current_t, 3),
        "passed": passed,
        "output_path": str(out_path),
        "copied_artifact_path": copied,
        "webgl": webgl,
        "image": img_stats,
        "hud": hud,
        "diagnostics": diag.to_dict(),
    }
    print(json.dumps(report, indent=2))
    return 0 if passed else 1


def audit_audio_timeline(timeline: Any) -> dict[str, Any]:
    issues: list[str] = []
    if not isinstance(timeline, list) or len(timeline) == 0:
        return {"passed": False, "count": 0, "issues": ["Audio timeline is missing or empty"]}

    last_t = -1.0
    voice_ids: set[str] = set()
    sfx_ids: set[str] = set()
    non_monotonic = 0

    for idx, ev in enumerate(timeline):
        if not isinstance(ev, dict):
            issues.append(f"Event {idx} is not an object")
            continue
        t = ev.get("timeMs")
        if not isinstance(t, (int, float)) or math.isnan(float(t)):
            issues.append(f"Event {idx} missing numeric timeMs")
        else:
            if float(t) + 1e-3 < last_t:
                non_monotonic += 1
            last_t = max(last_t, float(t))

        etype = ev.get("type")
        eid = ev.get("id")
        if etype == "voice" and isinstance(eid, str):
            voice_ids.add(eid)
        elif etype == "sfx" and isinstance(eid, str):
            sfx_ids.add(eid)

    if non_monotonic > 0:
        issues.append(f"Found {non_monotonic} non-monotonic event timestamps")

    missing_voices = [v for v in REQUIRED_DIALOGUE_IDS if v not in voice_ids]
    missing_sfx = [s for s in REQUIRED_SFX_IDS if s not in sfx_ids]
    if missing_voices:
        issues.append(f"Missing dialogue lines: {missing_voices}")
    if missing_sfx:
        issues.append(f"Missing required SFX events: {missing_sfx}")

    return {
        "passed": len(issues) == 0,
        "count": len(timeline),
        "voice_ids": sorted(voice_ids),
        "sfx_ids": sorted(sfx_ids),
        "last_time_ms": round(last_t, 2),
        "issues": issues,
    }


def audit_offline_audio_report(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {"passed": False, "exists": False, "issues": [f"Missing audio report: {path}"]}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        return {"passed": False, "exists": True, "issues": [f"Failed to parse JSON: {exc}"]}

    issues: list[str] = []
    entries_checked = 0
    clipped_total = 0
    dialogue_summaries: dict[str, Any] = {}

    def inspect_entry(name: str, obj: dict[str, Any], check_strong_rms: bool = False) -> None:
        nonlocal entries_checked, clipped_total
        entries_checked += 1
        metrics = obj.get("metrics") if isinstance(obj.get("metrics"), dict) else obj
        clipped = metrics.get("clippedSamples", metrics.get("clipped_samples", metrics.get("clipped", 0)))
        if isinstance(clipped, (int, float)) and clipped > 0:
            clipped_total += int(clipped)
            issues.append(f"{name}: {clipped} clipped samples")
        peak = metrics.get("peakAmplitude", metrics.get("peak", metrics.get("peak_amplitude")))
        if isinstance(peak, (int, float)) and float(peak) > 0.995:
            issues.append(f"{name}: peak amplitude {peak} exceeds 0.995")
        rms_db = metrics.get("rmsDbfs", metrics.get("rms_dbfs", metrics.get("rmsDb")))
        if isinstance(rms_db, (int, float)):
            if check_strong_rms and float(rms_db) < -24.0:
                issues.append(f"{name}: weak dialogue RMS {rms_db} dBFS")
            elif float(rms_db) > -4.0:
                issues.append(f"{name}: overly hot RMS {rms_db} dBFS")

        word_timing = obj.get("wordTiming") if isinstance(obj.get("wordTiming"), dict) else obj
        if isinstance(word_timing, dict) and word_timing.get("monotonic") is False:
            issues.append(f"{name}: wordTiming.monotonic is false")
        words = word_timing.get("words") if isinstance(word_timing, dict) else None
        if isinstance(words, list) and words:
            prev_end = -1.0
            for wi, w in enumerate(words):
                s = w.get("startMs")
                e = w.get("endMs")
                if not isinstance(s, (int, float)) or not isinstance(e, (int, float)) or e <= s:
                    issues.append(f"{name} word[{wi}] invalid span {s}..{e}")
                elif s + 0.5 < prev_end:
                    issues.append(f"{name} word[{wi}] overlaps previous ({s} < {prev_end})")
                if isinstance(e, (int, float)):
                    prev_end = max(prev_end, float(e))

        if obj.get("ok") is False:
            issues.append(f"{name}: ok=false")
        checks = obj.get("checks")
        if isinstance(checks, dict):
            for ck, cv in checks.items():
                if cv is False:
                    issues.append(f"{name}: check {ck}=false")

    # Inspect required dialogue lines.
    dialogue_map = data.get("dialogue")
    if isinstance(dialogue_map, dict):
        for req_id in REQUIRED_DIALOGUE_IDS:
            if req_id not in dialogue_map:
                issues.append(f"Missing dialogue line '{req_id}' in audio_report.json")
        for k, v in dialogue_map.items():
            if isinstance(v, dict):
                inspect_entry(f"dialogue.{k}", v, check_strong_rms=True)
                m = v.get("metrics") if isinstance(v.get("metrics"), dict) else v
                wt = v.get("wordTiming") if isinstance(v.get("wordTiming"), dict) else {}
                dialogue_summaries[k] = {
                    "durationMs": m.get("durationMs"),
                    "peakAmplitude": m.get("peakAmplitude"),
                    "rmsDbfs": m.get("rmsDbfs"),
                    "clippedSamples": m.get("clippedSamples"),
                    "wordCount": wt.get("wordCount"),
                    "monotonic": wt.get("monotonic"),
                }

    # Inspect combined showcases.
    for key in (
        "dialogueTestConcat",
        "manualVoiceShowcase",
        "sfxTestShowcase",
        "manualSfxShowcase",
        "fallbackG2PTest",
    ):
        if isinstance(data.get(key), dict):
            inspect_entry(key, data[key], check_strong_rms=(key in ("dialogueTestConcat", "manualVoiceShowcase")))

    # Check demoByteIdentity preservation if reported.
    demo_id = data.get("demoByteIdentity")
    if isinstance(demo_id, dict):
        if demo_id.get("allMatched") is False:
            issues.append("audio_report.json demoByteIdentity.allMatched is false")
        files_map = demo_id.get("files") if isinstance(demo_id.get("files"), dict) else demo_id
        for fk, fv in files_map.items():
            if isinstance(fv, dict) and fv.get("matched") is False:
                issues.append(f"audio_report.json demoByteIdentity mismatch on {fk}")

    # Inspect individual SFX generators.
    sfx_gens = data.get("sfxGenerators")
    if isinstance(sfx_gens, dict):
        for k, v in sfx_gens.items():
            if isinstance(v, dict):
                inspect_entry(f"sfxGenerators.{k}", v, check_strong_rms=False)

    if data.get("passed") is False:
        issues.append("audio_report.json reported passed=false")
    if isinstance(data.get("failures"), list) and data["failures"]:
        issues.append(f"audio_report.json failures: {data['failures']}")

    return {
        "passed": len(issues) == 0 and entries_checked > 0,
        "exists": True,
        "entries_checked": entries_checked,
        "clipped_total": clipped_total,
        "dialogue_summaries": dialogue_summaries,
        "issues": issues,
    }


def resolve_keyframes(page: Page) -> dict[str, float]:
    """Read DEMO_KEYFRAMES from window if exported; merge over defaults."""
    kf = dict(DEFAULT_KEYFRAMES)
    remote = page.evaluate(
        """() => {
            const src = window.__DEMO_KEYFRAMES__ || window.DEMO_KEYFRAMES || null;
            if (!src || typeof src !== 'object') return null;
            const out = {};
            for (const [k, v] of Object.entries(src)) {
                if (typeof v === 'number') out[k] = v;
                else if (v && typeof v === 'object' && typeof v.time === 'number') out[k] = v.time;
                else if (v && typeof v === 'object' && typeof v.sec === 'number') out[k] = v.sec;
            }
            return out;
        }"""
    )
    if isinstance(remote, dict):
        for k, v in remote.items():
            if isinstance(v, (int, float)):
                kf[k] = float(v)
    return kf


def advance_manual_by(page: Page, delta_sec: float, dt: float = 1.0 / 60.0) -> float:
    """Fast-forward manual mode simulation by delta_sec without redundant intermediate renders."""
    return float(
        page.evaluate(
            """([deltaSec, dt]) => {
                const st = typeof window.__getGameState === 'function' ? window.__getGameState() : null;
                const cur = st && typeof st.simTime === 'number' ? st.simTime : 0;
                const target = cur + deltaSec;
                if (typeof window.__advanceTo === 'function') {
                    return window.__advanceTo(target, dt);
                }
                const n = Math.max(1, Math.round(deltaSec / dt));
                for (let i = 0; i < n; i++) window.__stepFrame(dt);
                return target;
            }""",
            [delta_sec, dt],
        )
    )


def run_manual_controls_test(
    base_url: str, dt: float, copy_to: Path | None = None
) -> dict[str, Any]:
    """
    Test full 4-Act, 3-Ending manual playable mode (non-demo):
      1. Editorial start veil visible on load; intro radio gated until player begins.
      2. Click to begin watch -> veil clears, objective & OIL 100% HUD appear, intro radio fires.
      3. [E] campfire inspect clue, WASD movement, [F] lantern stow/re-equip luminance contrast.
      4. Act I: Mist gate blocks x > 17.4 (checkFirst radio), mandatory [E] inspection of Cottages 1, 2, 3.
      5. Act II (03:22 AM): Cottage 1 blackout (cottage1Lit=0), Hollow Stalker hunt & [F] stealth drift,
         oil burn + Campfire [E] refill to 100%.
      6. Act III (03:29 AM): Dark Cottage 1 [E] relight -> mill bench boltVisible -> mist unlocks (4 / 3)
         -> Waterwheel Mill [E] Iron Storm-Bolt pickup (hasBolt=true).
      7. Act IV (03:33 AM): House #4 choice prompt WITH [Q] bolt -> Ending III ('SEALED', door slams shut,
         04:00 AM, house4Lit=0, warm-dawn card) -> [R] restart.
      8. Ending I ('ANSWERED', silhouette glide out doorway) -> [R] restart -> Ending II ('LEFT BEHIND',
         flee west past x<=15 radio + bridge x<=5.5).
    """
    diag = PageDiagnostics()
    tmp_dir = VERIFY_DIR / "_manual_tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    p_init = tmp_dir / "init.png"
    p_moved = tmp_dir / "moved.png"
    p_stowed = tmp_dir / "stowed.png"
    p_relit = tmp_dir / "relit.png"

    p_start_veil = VERIFY_DIR / "05_manual_start_veil.png"
    p_obj_clue = VERIFY_DIR / "06_manual_objective_clue.png"
    p_stalker = VERIFY_DIR / "06b_manual_blackout_stalker.png"
    p_mill_bolt = VERIFY_DIR / "06c_manual_mill_bolt.png"
    p_choice = VERIFY_DIR / "07_manual_house4_choice.png"
    p_glide = VERIFY_DIR / "07b_manual_silhouette_advance.png"
    p_ending1 = VERIFY_DIR / "08_manual_ending1_answered.png"
    p_ending2 = VERIFY_DIR / "09_manual_ending2_left_behind.png"
    p_ending3 = VERIFY_DIR / "10_manual_ending3_sealed.png"

    manual_copies: dict[str, str] = {}

    def record_copy(key: str, path: Path) -> None:
        c = maybe_copy(path, copy_to)
        if c:
            manual_copies[key] = c

    def fast_unlock_act4_porch(page: Page) -> None:
        """Complete Act I->III mandatory inspections and reach House #4 Act 5 choice active."""
        # Check Cottages 1, 2, 3 via [E] to trigger Act II Blackout.
        for wx, wz in ((-5.6, 2.8), (11.0, 0.2), (15.2, -1.6)):
            page.evaluate("([x, z]) => window.__setPlayerPos(x, z, 0.45)", [wx, wz])
            advance_manual_by(page, 0.12, dt=dt)
            page.keyboard.press("KeyE")
            advance_manual_by(page, 0.12, dt=dt)
        # Relight dark Cottage 1 via [E], wait 2.2s for mist unlock & warning.
        page.evaluate("() => window.__setPlayerPos(-5.6, 2.8, 0.45)")
        advance_manual_by(page, 0.12, dt=dt)
        page.keyboard.press("KeyE")
        advance_manual_by(page, 2.2, dt=dt)
        # Approach House #4 porch and wait for Act 5 climax -> act5ChoiceActive.
        page.evaluate("() => window.__setPlayerPos(21.4, -2.5, 0.45)")
        advance_manual_by(page, 5.8, dt=dt)

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=CHROMIUM_ARGS)
            context = browser.new_context(viewport=VIEWPORT, device_scale_factor=1)
            page = context.new_page()
            page.set_default_timeout(180000)
            diag.attach(page)

            page.goto(f"{base_url}/index.html", wait_until="domcontentloaded")
            wait_for_game_ready(page, timeout_ms=30000)
            webgl = check_webgl_and_canvas(page)

            # 1. Verify start veil on fresh manual launch (before any input).
            advance_manual_by(page, 0.75, dt=dt)
            hud_prestart = inspect_hud_state(page)
            page.screenshot(path=str(p_start_veil))
            record_copy("05_manual_start_veil", p_start_veil)

            # 2. Click start veil to begin watch, confirm dismissal + objective + OIL HUD + intro radio.
            start_btn = page.locator(".hud-start-overlay")
            if start_btn.count() > 0:
                start_btn.first.click(force=True)
            else:
                page.mouse.click(960, 540)
            advance_manual_by(page, 0.85, dt=dt)
            hud_started = inspect_hud_state(page)

            # 3. Wait for intro voice to finish, then [E] inspect clue at starting campfire.
            advance_manual_by(page, 4.0, dt=dt)
            page.keyboard.press("KeyE")
            advance_manual_by(page, 0.35, dt=dt)
            hud_clue = inspect_hud_state(page)
            page.screenshot(path=str(p_obj_clue))
            record_copy("06_manual_objective_clue", p_obj_clue)

            # 4. WASD movement & [F] lantern stow/re-equip luminance test.
            state_init = page.evaluate("() => window.__getGameState()")
            page.screenshot(path=str(p_init))

            page.keyboard.down("KeyD")
            step_frames(page, 40, dt=dt)
            page.keyboard.up("KeyD")
            step_frames(page, 8, dt=dt)
            state_moved = page.evaluate("() => window.__getGameState()")
            page.screenshot(path=str(p_moved))

            page.keyboard.press("KeyF")
            advance_manual_by(page, 0.8, dt=dt)
            state_stowed = page.evaluate("() => window.__getGameState()")
            page.screenshot(path=str(p_stowed))

            page.keyboard.press("KeyF")
            advance_manual_by(page, 0.8, dt=dt)
            state_relit = page.evaluate("() => window.__getGameState()")
            page.screenshot(path=str(p_relit))

            # 5. Act I: Verify Mist Gate blocks x > 17.4 and fires checkFirst radio before 3 checks.
            page.evaluate("() => window.__setPlayerPos(17.15, -1.8, 0.6)")
            advance_manual_by(page, 0.15, dt=dt)
            page.keyboard.down("KeyD")
            advance_manual_by(page, 1.0, dt=dt)
            page.keyboard.up("KeyD")
            advance_manual_by(page, 0.25, dt=dt)
            hud_mist_block = inspect_hud_state(page)

            # Verify walking near Cottage 1 does NOT auto-count until [E] pressed.
            page.evaluate("() => window.__setPlayerPos(-5.6, 2.8, 0.45)")
            advance_manual_by(page, 0.2, dt=dt)
            st_c1_before = page.evaluate("() => window.__getGameState()")
            page.keyboard.press("KeyE")
            advance_manual_by(page, 0.25, dt=dt)
            hud_c1 = inspect_hud_state(page)

            # Check Cottage 2 via [E].
            page.evaluate("() => window.__setPlayerPos(11.0, 0.2, 0.45)")
            advance_manual_by(page, 0.15, dt=dt)
            page.keyboard.press("KeyE")
            advance_manual_by(page, 0.25, dt=dt)
            hud_c2 = inspect_hud_state(page)

            # Check Cottage 3 via [E] -> triggers Act II Blackout (03:22 AM, cottage1Lit=0, Stalker spawns).
            page.evaluate("() => window.__setPlayerPos(15.2, -1.6, 0.45)")
            advance_manual_by(page, 0.15, dt=dt)
            page.keyboard.press("KeyE")
            advance_manual_by(page, 0.45, dt=dt)
            hud_blackout = inspect_hud_state(page)

            # 6. Act II Stalker hunt (lit) & [F] stealth counterplay.
            # Position ~5.6u from Stalker spawn (2.4, -3.6) so it closes in with strong proximity without catching during screenshot.
            page.evaluate("() => window.__setPlayerPos(6.8, -0.3, -0.8)")
            advance_manual_by(page, 0.6, dt=dt)
            hud_stalker_lit = inspect_hud_state(page)
            page.screenshot(path=str(p_stalker))
            record_copy("06b_manual_blackout_stalker", p_stalker)

            # Stow lantern [F], sample Stalker z right as stealth engages, then verify drift north into fog.
            page.keyboard.press("KeyF")
            advance_manual_by(page, 0.1, dt=dt)
            st_before_stealth = (page.evaluate("() => window.__getGameState()") or {}).get("story", {}).get("stalker") or {}
            advance_manual_by(page, 1.8, dt=dt)
            hud_stalker_stealth = inspect_hud_state(page)
            st_after_stealth = (hud_stalker_stealth.get("gameState") or {}).get("story", {}).get("stalker") or {}
            page.keyboard.press("KeyF")
            advance_manual_by(page, 0.4, dt=dt)

            # Oil drain & Campfire [E] refill test.
            advance_manual_by(page, 8.0, dt=dt)
            page.evaluate("() => window.__setPlayerPos(-13.2, 3.6, 0.4)")
            advance_manual_by(page, 0.2, dt=dt)
            st_before_refill = page.evaluate("() => window.__getGameState()")
            page.keyboard.press("KeyE")
            advance_manual_by(page, 0.25, dt=dt)
            st_after_refill = page.evaluate("() => window.__getGameState()")

            # 7. Act III: Relight dark Cottage 1 -> mist unlocks (4 / 3) -> Iron Storm-Bolt on mill bench.
            page.evaluate("() => window.__setPlayerPos(-5.6, 2.8, 0.45)")
            advance_manual_by(page, 0.15, dt=dt)
            page.keyboard.press("KeyE")
            advance_manual_by(page, 0.25, dt=dt)
            hud_c1_relit = inspect_hud_state(page)

            advance_manual_by(page, 2.1, dt=dt)
            hud_act3_unlocked = inspect_hud_state(page)

            # Visit Waterwheel Mill bench (7.55, -2.55) to inspect & collect Iron Storm-Bolt.
            page.evaluate("() => window.__setPlayerPos(7.35, -1.65, -0.3)")
            advance_manual_by(page, 0.25, dt=dt)
            hud_bolt_before = inspect_hud_state(page)
            page.screenshot(path=str(p_mill_bolt))
            record_copy("06c_manual_mill_bolt", p_mill_bolt)

            page.keyboard.press("KeyE")
            advance_manual_by(page, 0.35, dt=dt)
            hud_bolt_after = inspect_hud_state(page)

            # 8. Act IV: House #4 porch choice WITH Iron Bolt -> Ending III ('SEALED').
            page.evaluate("() => window.__setPlayerPos(21.4, -2.5, 0.45)")
            advance_manual_by(page, 5.8, dt=dt)
            hud_choice = inspect_hud_state(page)
            page.screenshot(path=str(p_choice))
            record_copy("07_manual_house4_choice", p_choice)

            # Press [Q] to slam & bolt the door!
            page.keyboard.press("KeyQ")
            advance_manual_by(page, 0.45, dt=dt)
            st_door_slammed = page.evaluate("() => window.__getGameState()")

            advance_manual_by(page, 1.5, dt=dt)
            st_house4_snuffed = page.evaluate("() => window.__getGameState()")

            advance_manual_by(page, 2.4, dt=dt)
            hud_ending3 = inspect_hud_state(page)
            page.screenshot(path=str(p_ending3))
            record_copy("10_manual_ending3_sealed", p_ending3)

            # Test [R] restart cleanly resets all 4-act state.
            page.keyboard.press("KeyR")
            advance_manual_by(page, 0.3, dt=dt)
            hud_restarted = inspect_hud_state(page)

            # 9. Ending I ('ANSWERED'): complete Acts I->III, reach porch choice, press [E].
            fast_unlock_act4_porch(page)
            page.keyboard.press("KeyE")
            advance_manual_by(page, 1.05, dt=dt)
            hud_glide = inspect_hud_state(page)
            page.screenshot(path=str(p_glide))
            record_copy("07b_manual_silhouette_advance", p_glide)

            advance_manual_by(page, 2.4, dt=dt)
            hud_ending1 = inspect_hud_state(page)
            page.screenshot(path=str(p_ending1))
            record_copy("08_manual_ending1_answered", p_ending1)

            # Restart & test Ending II ('LEFT BEHIND').
            page.keyboard.press("KeyR")
            advance_manual_by(page, 0.25, dt=dt)
            fast_unlock_act4_porch(page)

            page.evaluate("() => window.__setPlayerPos(14.0, -1.2, -1.55)")
            advance_manual_by(page, 0.65, dt=dt)
            hud_flee_mid = inspect_hud_state(page)

            page.evaluate("() => window.__setPlayerPos(4.5, -0.1, -1.55)")
            advance_manual_by(page, 2.4, dt=dt)
            hud_ending2 = inspect_hud_state(page)
            page.screenshot(path=str(p_ending2))
            record_copy("09_manual_ending2_left_behind", p_ending2)

            browser.close()

        move_diff = image_diff_mean(p_init, p_moved)
        moved_stats = analyze_image(p_moved)
        stowed_stats = analyze_image(p_stowed)
        relit_stats = analyze_image(p_relit)

        stow_drop_300 = round(moved_stats["center_300_luma"] - stowed_stats["center_300_luma"], 2)
        relit_gain_300 = round(relit_stats["center_300_luma"] - stowed_stats["center_300_luma"], 2)

        issues: list[str] = []
        if diag.has_errors():
            issues.append("Console/page/HTTP errors occurred during manual 4-act verification")
        if not webgl.get("ok"):
            issues.append("WebGL context check failed in manual mode")
        if not hud_prestart.get("startOverlayVisible"):
            issues.append("Manual start veil not visible on fresh manual launch")
        if hud_prestart.get("subtitleText") and "Watchman." in (hud_prestart.get("subtitleText") or ""):
            issues.append("Intro radio fired before player clicked/started watch in manual mode")
        if hud_started.get("startOverlayVisible"):
            issues.append("Manual start veil remained visible after click")
        if not hud_started.get("objectiveVisible"):
            issues.append("Manual objective text not visible after starting watch")
        if "OIL" not in (hud_started.get("text") or ""):
            issues.append("Manual HUD missing OIL readout after starting watch")
        if not (hud_started.get("subtitleText") and "Watchman." in hud_started["subtitleText"]):
            issues.append("Intro radio subtitle did not trigger after starting manual watch")
        if not hud_clue.get("subtitleText"):
            issues.append("[E] inspect clue did not show at starting campfire")
        if move_diff < 0.8:
            issues.append(f"WASD movement produced negligible visual change (diff={move_diff})")
        if stow_drop_300 <= 1.0:
            issues.append(f"[F] lantern stow did not noticeably darken center area (drop={stow_drop_300})")
        if relit_gain_300 <= 1.0:
            issues.append(f"[F] lantern re-equip did not noticeably brighten center area (gain={relit_gain_300})")

        # Act I assertions.
        mb_gs = hud_mist_block.get("gameState") or {}
        if float((mb_gs.get("playerPos") or {}).get("x") or 0) > 17.55:
            issues.append(f"Mist gate failed to block movement past x=17.4 (x={mb_gs.get('playerPos')})")
        if "three" not in (hud_mist_block.get("subtitleText") or "").lower():
            issues.append(f"Mist gate checkFirst radio did not trigger (sub={hud_mist_block.get('subtitleText')!r})")
        if ((st_c1_before or {}).get("story") or {}).get("housesLit") != 0:
            issues.append("Act I auto-counted Cottage 1 without [E] inspection")
        if ((hud_c1.get("gameState") or {}).get("story") or {}).get("housesLit") != 1:
            issues.append("[E] inspection at Cottage 1 did not increment housesLit to 1")
        if ((hud_c2.get("gameState") or {}).get("story") or {}).get("housesLit") != 2:
            issues.append("[E] inspection at Cottage 2 did not increment housesLit to 2")

        # Act II assertions.
        bo_story = (hud_blackout.get("gameState") or {}).get("story") or {}
        if bo_story.get("timeLabel") != "03:22 AM" or bo_story.get("cottage1Lit", 1) > 0.1 or bo_story.get("housesLit") != 2:
            issues.append(f"Act II blackout state invalid: {bo_story}")
        if not (bo_story.get("stalker") or {}).get("visible"):
            issues.append("Hollow Stalker did not become visible in Act II")
        if "dark" not in (hud_blackout.get("subtitleText") or "").lower():
            issues.append(f"Act II blackout radio did not fire (sub={hud_blackout.get('subtitleText')!r})")

        st_lit_story = (hud_stalker_lit.get("gameState") or {}).get("story") or {}
        if float(st_lit_story.get("stalkerProximity") or 0) <= 0.15:
            issues.append(f"Hollow Stalker did not approach lit lantern (prox={st_lit_story.get('stalkerProximity')})")
        if st_before_stealth and st_after_stealth:
            if float(st_after_stealth.get("z", 0)) >= float(st_before_stealth.get("z", 0)) - 0.15:
                issues.append(
                    f"Stalker did not drift north/away when lantern stowed (z {st_before_stealth.get('z')} -> {st_after_stealth.get('z')})"
                )

        oil_before = ((st_before_refill or {}).get("story") or {}).get("oilPercent")
        oil_after = ((st_after_refill or {}).get("story") or {}).get("oilPercent")
        if not (isinstance(oil_before, (int, float)) and oil_before < 95):
            issues.append(f"Lantern oil did not visibly drain while lit (oil_before={oil_before})")
        if oil_after != 100:
            issues.append(f"Campfire [E] refill did not restore oil to 100% (oil_after={oil_after})")

        # Act III assertions.
        c1r_story = (hud_c1_relit.get("gameState") or {}).get("story") or {}
        if c1r_story.get("cottage1Lit", 0) < 0.9 or c1r_story.get("timeLabel") != "03:29 AM" or not c1r_story.get("boltVisible"):
            issues.append(f"Act III Cottage 1 relight / boltVisible state invalid: {c1r_story}")
        a3_story = (hud_act3_unlocked.get("gameState") or {}).get("story") or {}
        if a3_story.get("mistGateBlocked") or a3_story.get("housesLit") != 4 or not a3_story.get("twistActive"):
            issues.append(f"Act III mist unlock / 4-of-3 twist state invalid: {a3_story}")
        ba_story = (hud_bolt_after.get("gameState") or {}).get("story") or {}
        if not ba_story.get("hasBolt") or ba_story.get("boltVisible"):
            issues.append(f"Mill bench [E] did not collect Iron Storm-Bolt: {ba_story}")
        if "IRON BOLT" not in (hud_bolt_after.get("text") or ""):
            issues.append("HUD missing IRON BOLT badge after collecting bolt")

        # Act IV + Ending III ('SEALED') assertions.
        choice_story = (hud_choice.get("gameState") or {}).get("story") or {}
        if (choice_story.get("stalker") or {}).get("visible"):
            issues.append("Hollow Stalker remained visible at House #4 porch climax")
        if choice_story.get("ending") is not None:
            issues.append("Ending triggered prematurely while standing at House #4 porch")
        if not hud_choice.get("inspectPromptVisible") or "[Q]" not in (hud_choice.get("inspectPromptText") or ""):
            issues.append(f"House #4 [Q] bolt choice prompt missing (prompt={hud_choice.get('inspectPromptText')!r})")

        slammed_story = (st_door_slammed or {}).get("story") or {}
        if float(slammed_story.get("house4DoorOpen", 1)) > 0.25:
            issues.append(f"[Q] did not slam House #4 door shut (doorOpen={slammed_story.get('house4DoorOpen')})")
        snuffed_story = (st_house4_snuffed or {}).get("story") or {}
        if snuffed_story.get("house4Lit", 1) > 0.1 or snuffed_story.get("timeLabel") != "04:00 AM" or snuffed_story.get("housesLit") != 3:
            issues.append(f"Ending III SEALED did not snuff House #4 at 04:00 AM: {snuffed_story}")
        end3_text = hud_ending3.get("endingText") or ""
        if not hud_ending3.get("endingVisible") or "SEALED" not in end3_text or "ENDING III" not in end3_text:
            issues.append(f"Ending III ('SEALED') overlay check failed (visible={hud_ending3.get('endingVisible')}, text={end3_text!r})")

        # Restart assertion.
        restarted_story = (hud_restarted.get("gameState") or {}).get("story") or {}
        if (
            restarted_story.get("housesLit") != 0
            or restarted_story.get("hasBolt")
            or restarted_story.get("timeLabel") != "03:14 AM"
            or hud_restarted.get("endingVisible")
            or hud_restarted.get("startOverlayVisible")
        ):
            issues.append(f"[R] restart did not cleanly reset 4-act state ({restarted_story})")

        # Ending I ('ANSWERED') assertions.
        glide_story = (hud_glide.get("gameState") or {}).get("story") or {}
        if float(glide_story.get("silhouetteAdvance") or 0) < 0.35:
            issues.append(f"Ending I silhouetteAdvance did not ramp during glide ({glide_story.get('silhouetteAdvance')})")
        end1_text = hud_ending1.get("endingText") or ""
        if not hud_ending1.get("endingVisible") or "ANSWERED" not in end1_text or "ENDING I" not in end1_text:
            issues.append(f"Ending I ('ANSWERED') overlay check failed (visible={hud_ending1.get('endingVisible')}, text={end1_text!r})")

        # Ending II ('LEFT BEHIND') assertions.
        flee_sub = hud_flee_mid.get("subtitleText") or ""
        if "porch" not in flee_sub.lower():
            issues.append(f"Ending II retreating radio line did not fire at x=14 (subtitle={flee_sub!r})")
        end2_text = hud_ending2.get("endingText") or ""
        if not hud_ending2.get("endingVisible") or "LEFT BEHIND" not in end2_text or "ENDING II" not in end2_text:
            issues.append(f"Ending II ('LEFT BEHIND') overlay check failed (visible={hud_ending2.get('endingVisible')}, text={end2_text!r})")

        return {
            "passed": len(issues) == 0,
            "issues": issues,
            "wasd_pixel_diff": move_diff,
            "center_300_luma_lit": moved_stats["center_300_luma"],
            "center_300_luma_stowed": stowed_stats["center_300_luma"],
            "center_300_luma_relit": relit_stats["center_300_luma"],
            "stow_luma_drop": stow_drop_300,
            "relit_luma_gain": relit_gain_300,
            "start_overlay_visible_initial": hud_prestart.get("startOverlayVisible"),
            "start_overlay_dismissed": not hud_started.get("startOverlayVisible"),
            "intro_triggered_after_start": bool(hud_started.get("subtitleText") and "Watchman." in hud_started["subtitleText"]),
            "clue_subtitle": hud_clue.get("subtitleText"),
            "act1_mist_blocked_x": (mb_gs.get("playerPos") or {}).get("x"),
            "act1_check_first_radio": hud_mist_block.get("subtitleText"),
            "act2_blackout_time": bo_story.get("timeLabel"),
            "act2_cottage1_lit": bo_story.get("cottage1Lit"),
            "act2_stalker_lit_prox": st_lit_story.get("stalkerProximity"),
            "act2_stalker_z_before_stealth": st_before_stealth.get("z"),
            "act2_stalker_z_after_stealth": st_after_stealth.get("z"),
            "oil_before_refill": oil_before,
            "oil_after_refill": oil_after,
            "act3_bolt_collected": ba_story.get("hasBolt"),
            "choice_prompt": hud_choice.get("inspectPromptText"),
            "choice_objective": hud_choice.get("objectiveText"),
            "ending3_door_after_slam": slammed_story.get("house4DoorOpen"),
            "ending3_dawn_time": snuffed_story.get("timeLabel"),
            "ending3_text": end3_text,
            "restart_clean": restarted_story.get("housesLit") == 0 and not hud_restarted.get("endingVisible"),
            "ending1_silhouette_advance_mid": glide_story.get("silhouetteAdvance"),
            "ending1_text": end1_text,
            "ending2_flee_radio": flee_sub,
            "ending2_text": end2_text,
            "manual_screenshots": {
                "05_manual_start_veil": str(p_start_veil),
                "06_manual_objective_clue": str(p_obj_clue),
                "06b_manual_blackout_stalker": str(p_stalker),
                "06c_manual_mill_bolt": str(p_mill_bolt),
                "07_manual_house4_choice": str(p_choice),
                "07b_manual_silhouette_advance": str(p_glide),
                "08_manual_ending1_answered": str(p_ending1),
                "09_manual_ending2_left_behind": str(p_ending2),
                "10_manual_ending3_sealed": str(p_ending3),
            },
            "copied_manual_artifacts": manual_copies,
            "states": {
                "init": state_init,
                "moved": state_moved,
                "stowed": state_stowed,
                "relit": state_relit,
            },
            "diagnostics": diag.to_dict(),
        }
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def run_verify_all(args: argparse.Namespace) -> int:
    MILESTONES_DIR.mkdir(parents=True, exist_ok=True)
    VERIFY_DIR.mkdir(parents=True, exist_ok=True)
    copy_to = Path(args.copy_to) if args.copy_to else None

    shots_meta: dict[str, Any] = {}
    copied_paths: dict[str, str] = {}
    diag = PageDiagnostics()

    with LocalStaticServer(REPO_ROOT) as srv:
        demo_url = f"{srv.base_url}/index.html?demo=1"
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=CHROMIUM_ARGS)
            context = browser.new_context(viewport=VIEWPORT, device_scale_factor=1)
            page = context.new_page()
            page.set_default_timeout(240000)
            diag.attach(page)

            page.goto(demo_url, wait_until="domcontentloaded")
            wait_for_game_ready(page, timeout_ms=30000)
            webgl = check_webgl_and_canvas(page)
            kf = resolve_keyframes(page)

            # Define chronological capture schedule.
            climax_t = args.climax_time if args.climax_time is not None else kf["house4_climax"]
            schedule = [
                ("01_start_campfire_hud", kf["start_campfire"], VERIFY_DIR / "01_start_campfire_hud.png"),
                ("02b_lantern_stowed", kf["lantern_stowed"], VERIFY_DIR / "02b_lantern_stowed.png"),
                ("02a_lantern_lit", kf["lantern_lit"], VERIFY_DIR / "02a_lantern_lit.png"),
                ("03_bridge_water_reflections", kf["bridge_reflections"], VERIFY_DIR / "03_bridge_water_reflections.png"),
                ("04_house4_climax_reveal", climax_t, VERIFY_DIR / "04_house4_climax_reveal.png"),
            ]
            schedule.sort(key=lambda item: item[1])

            current_t = 0.0
            for shot_key, target_t, out_path in schedule:
                current_t = advance_to(page, target_t, current_t, dt=args.dt)
                page.screenshot(path=str(out_path))
                img_stats = analyze_image(out_path)
                hud_stats = inspect_hud_state(page)
                shots_meta[shot_key] = {
                    "target_sec": round(target_t, 3),
                    "image": img_stats,
                    "hud": hud_stats,
                }
                copied = maybe_copy(out_path, copy_to)
                if copied:
                    copied_paths[shot_key] = copied

            # Copy climax reveal (or specified story final shot) to capture/milestones/04_story_final.png.
            final_milestone_path = MILESTONES_DIR / "04_story_final.png"
            shutil.copy2(VERIFY_DIR / "04_house4_climax_reveal.png", final_milestone_path)
            copied_final = maybe_copy(final_milestone_path, copy_to)
            if copied_final:
                copied_paths["04_story_final"] = copied_final

            # Advance to end of demo so full audio timeline is recorded.
            demo_end = max(kf.get("demo_end", 36.6), current_t + 0.5)
            current_t = advance_to(page, demo_end, current_t, dt=args.dt)

            audio_timeline = page.evaluate(
                """() => {
                    if (typeof window.__getAudioTimeline === 'function') {
                        return window.__getAudioTimeline();
                    }
                    if (typeof window.__exportFullDemoTimeline === 'function') {
                        const res = window.__exportFullDemoTimeline();
                        return Array.isArray(res) ? res : (res && res.audioTimeline ? res.audioTimeline : []);
                    }
                    return [];
                }"""
            )
            browser.close()

        # Run manual interactive controls, start veil, objectives & 2-ending verification on a clean page.
        manual_result = run_manual_controls_test(srv.base_url, dt=args.dt, copy_to=copy_to)

    # Save audio timeline.
    timeline_path = VERIFY_DIR / "audio_timeline.json"
    timeline_path.write_text(json.dumps(audio_timeline, indent=2), encoding="utf-8")
    timeline_audit = audit_audio_timeline(audio_timeline)

    # Audit offline WAV synthesis report.
    offline_audio_audit = audit_offline_audio_report(AUDIO_REPORT_PATH)

    # Compute lantern contrast metrics (demo shots 02a vs 02b).
    lit_img = shots_meta["02a_lantern_lit"]["image"]
    stowed_img = shots_meta["02b_lantern_stowed"]["image"]
    lantern_contrast = {
        "lit_center_300_luma": lit_img["center_300_luma"],
        "stowed_center_300_luma": stowed_img["center_300_luma"],
        "center_300_drop": round(lit_img["center_300_luma"] - stowed_img["center_300_luma"], 2),
        "lit_center_520_luma": lit_img["center_520_luma"],
        "stowed_center_520_luma": stowed_img["center_520_luma"],
        "center_520_drop": round(lit_img["center_520_luma"] - stowed_img["center_520_luma"], 2),
        "lit_full_luma": lit_img["mean_luma"],
        "stowed_full_luma": stowed_img["mean_luma"],
        "full_luma_drop": round(lit_img["mean_luma"] - stowed_img["mean_luma"], 2),
    }

    # Aggregate checks.
    issues: list[str] = []
    if diag.has_errors():
        issues.append("Demo verification encountered console/page/HTTP errors")
    if not webgl.get("ok"):
        issues.append("WebGL context check failed in demo mode")
    for k, meta in shots_meta.items():
        if meta["image"]["is_blank"]:
            issues.append(f"Shot {k} appears blank")
        h = meta.get("hud") or {}
        if h.get("startOverlayVisible"):
            issues.append(f"Demo shot {k} unexpectedly showed manual start overlay")
        if h.get("objectiveVisible"):
            issues.append(f"Demo shot {k} unexpectedly showed manual objective text")
        if h.get("endingVisible"):
            issues.append(f"Demo shot {k} unexpectedly showed manual ending overlay")
        ds = (h.get("gameState") or {}).get("story") or {}
        if ds.get("oilPercent") is not None:
            issues.append(f"Demo shot {k} unexpectedly exposed manual oilPercent ({ds.get('oilPercent')})")
        if ds.get("hasBolt") or ds.get("boltVisible"):
            issues.append(f"Demo shot {k} unexpectedly exposed manual iron bolt state")
        if ds.get("mistGateBlocked"):
            issues.append(f"Demo shot {k} unexpectedly had mistGateBlocked=true")
        if (ds.get("stalker") or {}).get("visible"):
            issues.append(f"Demo shot {k} unexpectedly showed Hollow Stalker")
        if ds.get("cottage1Lit", 1) < 0.99 or ds.get("house4Lit", 1) < 0.99:
            issues.append(f"Demo shot {k} unexpectedly dimmed cottage1Lit/house4Lit")
    if lantern_contrast["center_300_drop"] <= 1.0 and lantern_contrast["center_520_drop"] <= 1.0:
        issues.append(
            f"Demo lantern lit vs stowed shows insufficient center luminance drop "
            f"(300px drop={lantern_contrast['center_300_drop']}, 520px drop={lantern_contrast['center_520_drop']})"
        )

    # Verify HUD presence on shot 1 and 4/3 twist on shot 4.
    hud1 = shots_meta["01_start_campfire_hud"]["hud"]
    hud4 = shots_meta["04_house4_climax_reveal"]["hud"]
    if not hud1.get("present"):
        issues.append("HUD root missing on 01_start_campfire_hud")
    if hud1.get("svgCount", 0) < 1:
        issues.append("Compass SVG missing on 01_start_campfire_hud")
    if not hud4.get("hasFourOfThree"):
        issues.append("Expected '4 / 3' HUD twist text on 04_house4_climax_reveal")

    if not timeline_audit["passed"]:
        issues.extend([f"audio_timeline: {m}" for m in timeline_audit["issues"]])
    if not offline_audio_audit["passed"]:
        issues.extend([f"audio_report: {m}" for m in offline_audio_audit["issues"]])
    if not manual_result["passed"]:
        issues.extend([f"manual_controls: {m}" for m in manual_result["issues"]])

    report = {
        "mode": "verify-all",
        "passed": len(issues) == 0,
        "issues": issues,
        "keyframes_used": kf,
        "webgl": webgl,
        "lantern_contrast": lantern_contrast,
        "shots": shots_meta,
        "milestone_04_path": str(final_milestone_path),
        "copied_artifacts": copied_paths,
        "audio_timeline_path": str(timeline_path),
        "audio_timeline_audit": timeline_audit,
        "offline_audio_audit": offline_audio_audit,
        "manual_controls": manual_result,
        "diagnostics": diag.to_dict(),
    }

    report_path = VERIFY_DIR / "verify_report.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0 if report["passed"] else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Playwright verification harness for THE FOURTH WINDOW")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument(
        "--milestone",
        choices=("01_greybox", "02_lantern_shadows", "03_water_rain", "04_story_final"),
        help="Capture and verify a single milestone screenshot",
    )
    group.add_argument(
        "--verify-all",
        action="store_true",
        help="Run the complete Stage 4 visual, interactive, HUD, and audio verification suite",
    )
    parser.add_argument("--query", default=None, help="Optional URL query string for --milestone (e.g. demo=1)")
    parser.add_argument("--steps", type=int, default=18, help="Deterministic steps before --milestone screenshot")
    parser.add_argument("--advance-to", type=float, default=None, help="Advance simulation to target seconds before screenshot")
    parser.add_argument("--key-seq", default="", help="Optional key sequence like 'KeyD:2.2,KeyW:0.6' before screenshot")
    parser.add_argument("--eval-js", default="", help="Optional JS expression to evaluate before screenshot")
    parser.add_argument("--climax-time", type=float, default=None, help="Override climax reveal timestamp in --verify-all")
    parser.add_argument("--dt", type=float, default=1.0 / 60.0, help="Fixed timestep delta in seconds")
    parser.add_argument("--out", default=None, help="Optional custom output PNG path for --milestone")
    parser.add_argument("--copy-to", default=None, help="Optional directory to also copy captured PNGs into")
    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    if args.milestone:
        return run_milestone(args)
    return run_verify_all(args)


if __name__ == "__main__":
    sys.exit(main())
