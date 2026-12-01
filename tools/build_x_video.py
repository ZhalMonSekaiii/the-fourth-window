#!/usr/bin/env python3
"""
Deterministic 16:9 60 fps X Video Compositor for "THE FOURTH WINDOW".

Stage A:
  Assembles video/edit_manifest.json (Playwright 60 fps clips + 4 genuine milestone
  captures with smooth Ken Burns zoom + S-curve cross-dissolves + agency-grade
  midnight-slate / Georgia serif / JetBrainsMono-Bold editorial overlays) into
  video/raw_frames/_editorial_master.mkv (1920x1080, 60 fps, yuv444p, CRF 10).

Stage B:
  Applies the EXACT official make.fun 16:9 press-pack FFmpeg filtergraph from
  video/assets/llms.txt + video/assets/account_meta.json:
    - Top-left makefun-badge-16x9.png enabled on [0, T) and disabled at t >= T
    - Gaussian blur (sigma=28) + desaturation (0.35) ease-in over 0.8s starting at T
    - Unmodified makefun-card-16x9-transparent.webm decoded with -c:v libvpx-vp9
    - White drawbox caret mask at T + 1.433s (x=430, y=692, w=9, h=81)
    - Referral code in JetBrainsMono-Bold (62px, #191419, x=432, y=733-(ascent-descent)/2)
    - Muxes video/master_audio.wav as AAC stereo 192k 48 kHz
    - Encodes H.264 yuv420p CRF 18 60 fps with -movflags +faststart
"""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Iterator

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

REPO_ROOT = Path(__file__).resolve().parent.parent
MANIFEST_PATH = REPO_ROOT / "video" / "edit_manifest.json"
ASSETS_DIR = REPO_ROOT / "video" / "assets"
ACCOUNT_META_PATH = ASSETS_DIR / "account_meta.json"
RAW_FRAMES_DIR = REPO_ROOT / "video" / "raw_frames"
MASTER_AUDIO_PATH = REPO_ROOT / "video" / "master_audio.wav"
FINAL_MP4_PATH = REPO_ROOT / "video" / "the_fourth_window_x_demo.mp4"
EDITORIAL_MASTER_MKV = RAW_FRAMES_DIR / "_editorial_master.mkv"

WIDTH = 1920
HEIGHT = 1080

# Palette tokens — midnight slate-teal, lantern ivory, sodium amber, ember crimson
# Zero pure #000000/#FFFFFF cards, zero generic purple-blue AI gradients.
COLOR_SLATE_DARK = (10, 20, 32)       # #0a1420
COLOR_SLATE_MID = (20, 36, 54)        # #142436
COLOR_IVORY = (245, 239, 230)         # #f5efe6
COLOR_SILVER = (182, 198, 214)        # #b6c6d6
COLOR_AMBER = (255, 158, 59)          # #ff9e3b
COLOR_CRIMSON = (255, 90, 79)         # #ff5a4f


def clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else 1.0 if x > 1.0 else x


def ease_out_cubic(x: float) -> float:
    t = clamp01(x)
    return 1.0 - (1.0 - t) ** 3


def ease_in_cubic(x: float) -> float:
    t = clamp01(x)
    return t ** 3


def smoothstep(x: float) -> float:
    t = clamp01(x)
    return t * t * (3.0 - 2.0 * t)


def load_font(candidates: list[Path], size: int) -> ImageFont.FreeTypeFont:
    for path in candidates:
        if path.exists():
            return ImageFont.truetype(str(path), size=size)
    raise FileNotFoundError(f"None of the candidate fonts exist: {candidates}")


class FontBook:
    def __init__(self) -> None:
        win_fonts = Path("C:/Windows/Fonts")
        jb_mono = ASSETS_DIR / "JetBrainsMono-Bold.ttf"
        self.georgia_reg = [win_fonts / "georgia.ttf", win_fonts / "times.ttf"]
        self.georgia_bold = [win_fonts / "georgiab.ttf", win_fonts / "georgia.ttf"]
        self.georgia_italic = [win_fonts / "georgiai.ttf", win_fonts / "georgia.ttf"]
        self.mono_bold = [jb_mono, win_fonts / "consolab.ttf"]
        self.sans_semi = [
            win_fonts / "seguisb.ttf",
            win_fonts / "segoeuib.ttf",
            win_fonts / "segoeui.ttf",
        ]
        self.sans_reg = [win_fonts / "segoeui.ttf"]
        self._cache: dict[tuple[str, int], ImageFont.FreeTypeFont] = {}

    def get(self, role: str, size: int) -> ImageFont.FreeTypeFont:
        key = (role, size)
        if key not in self._cache:
            cands = getattr(self, role)
            self._cache[key] = load_font(cands, size)
        return self._cache[key]


def draw_tracked_text(
    draw: ImageDraw.ImageDraw,
    pos: tuple[float, float],
    text: str,
    font: ImageFont.FreeTypeFont,
    fill: tuple[int, int, int, int],
    tracking: float = 0.0,
    anchor_x: str = "left",
    shadow: tuple[int, int, int, int] | None = None,
    shadow_offset: tuple[int, int] = (0, 2),
) -> tuple[float, float]:
    """Draw single-line text with clean custom tracking and optional crisp shadow."""
    widths = [font.getlength(ch) for ch in text]
    total_w = sum(widths) + tracking * max(0, len(text) - 1)
    x, y = pos
    if anchor_x == "center":
        x -= total_w / 2.0
    elif anchor_x == "right":
        x -= total_w

    cur_x = x
    for idx, ch in enumerate(text):
        if shadow is not None and shadow[3] > 0:
            draw.text((cur_x + shadow_offset[0], y + shadow_offset[1]), ch, font=font, fill=shadow)
        draw.text((cur_x, y), ch, font=font, fill=fill)
        cur_x += widths[idx] + tracking
    return total_w, float(font.size)


def wrap_text(text: str, font: ImageFont.FreeTypeFont, max_width: float) -> list[str]:
    words = text.split()
    lines: list[str] = []
    cur: list[str] = []
    for word in words:
        trial = " ".join(cur + [word])
        if cur and font.getlength(trial) > max_width:
            lines.append(" ".join(cur))
            cur = [word]
        else:
            cur.append(word)
    if cur:
        lines.append(" ".join(cur))
    return lines


def alpha_composite_rgb(base_rgb: np.ndarray, overlay_rgba: Image.Image) -> np.ndarray:
    """Fast vectorized premultiply-safe alpha composite of RGBA PIL image over RGB uint8 numpy array."""
    ov = np.asarray(overlay_rgba, dtype=np.uint8)
    alpha = ov[:, :, 3:4].astype(np.float32) * (1.0 / 255.0)
    inv = 1.0 - alpha
    out = base_rgb.astype(np.float32) * inv + ov[:, :, :3].astype(np.float32) * alpha
    return np.clip(out, 0, 255).astype(np.uint8)


def make_bottom_scrim(height_px: int = 440, max_alpha: float = 0.84) -> Image.Image:
    """Smooth non-linear bottom-up midnight-slate gradient scrim for hero typography."""
    arr = np.zeros((HEIGHT, WIDTH, 4), dtype=np.uint8)
    y_start = HEIGHT - height_px
    ys = np.linspace(0.0, 1.0, height_px, dtype=np.float32)
    # Smooth ease-in curve so top edge vanishes seamlessly into the water/rain
    curve = (ys ** 1.65) * max_alpha
    alpha_col = np.clip(curve * 255.0, 0, 255).astype(np.uint8)[:, None]
    arr[y_start:, :, 0] = 8
    arr[y_start:, :, 1] = 15
    arr[y_start:, :, 2] = 24
    arr[y_start:, :, 3] = alpha_col
    return Image.fromarray(arr, mode="RGBA")


def make_soft_elliptical_wash(
    cx: float, cy: float, rx: float, ry: float, max_alpha: float = 0.68
) -> Image.Image:
    """Feathered radial midnight-slate wash behind unboxed floating typography."""
    yy, xx = np.ogrid[:HEIGHT, :WIDTH]
    dist2 = ((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2
    falloff = np.exp(-dist2 * 2.15)
    alpha = np.clip(falloff * max_alpha * 255.0, 0, 255).astype(np.uint8)
    arr = np.zeros((HEIGHT, WIDTH, 4), dtype=np.uint8)
    arr[:, :, 0] = 8
    arr[:, :, 1] = 15
    arr[:, :, 2] = 24
    arr[:, :, 3] = alpha
    return Image.fromarray(arr, mode="RGBA")


def render_teaser_overlay(
    local_t: float,
    eyebrow: str,
    headline: str,
    fonts: FontBook,
    scrim: Image.Image,
) -> Image.Image:
    """
    Instant scroll-stopper teaser typography (0.0s .. 2.0s).
    100% crisp and legible from Frame 0 (X feed thumbnail!), with a restrained
    hairline expansion over 0.00s..0.42s and clean exit right into the prompt card.
    """
    layer = scrim.copy()
    draw = ImageDraw.Draw(layer, "RGBA")

    # Subtle fade-out only in final 0.14s into prompt card dissolve
    out_alpha = 1.0 if local_t < 1.86 else clamp01((2.0 - local_t) / 0.14)
    line_grow = ease_out_cubic(local_t / 0.42)

    a_ivory = int(round(255 * out_alpha))
    a_amber = int(round(245 * out_alpha))
    a_shadow = int(round(215 * out_alpha))

    # Centered lower band (y = 815..980): completely clear of top-left badge
    # and completely clear of the watchman/bridge/golden river reflections in center!
    cx = WIDTH / 2.0

    # Eyebrow: THE FOURTH WINDOW
    f_eyebrow = fonts.get("mono_bold", 22)
    draw_tracked_text(
        draw,
        (cx, 814),
        eyebrow,
        f_eyebrow,
        fill=(*COLOR_AMBER, a_amber),
        tracking=6.5,
        anchor_x="center",
        shadow=(6, 12, 20, a_shadow),
        shadow_offset=(0, 2),
    )

    # Refined warm sodium-amber hairline rule expanding smoothly from 52px -> 96px
    half_rule = 26.0 + 22.0 * line_grow
    y_rule = 856
    draw.line(
        [(cx - half_rule, y_rule), (cx + half_rule, y_rule)],
        fill=(*COLOR_AMBER, int(round(175 * out_alpha))),
        width=2,
    )

    # Hero display headline: 1 prompt. 1 playable horror game.
    f_hero = fonts.get("georgia_bold", 68)
    # Soft outer halo + crisp shadow for razor-sharp mobile legibility
    tw = f_hero.getlength(headline)
    hx = cx - tw / 2.0
    hy = 876
    for ox, oy, sa in ((0, 4, 210), (0, 2, 180), (-1, 1, 90), (1, 1, 90)):
        draw.text((hx + ox, hy + oy), headline, font=f_hero, fill=(6, 12, 20, int(sa * out_alpha)))
    draw.text((hx, hy), headline, font=f_hero, fill=(*COLOR_IVORY, a_ivory))

    return layer


def render_prompt_card_overlay(
    local_t: float,
    tag: str,
    prompt_text: str,
    fonts: FontBook,
) -> Image.Image:
    """
    Clean mobile-legible editorial prompt card (2.0s .. 5.5s, local_t in 0.0 .. 3.5).
    Positioned strictly in safe zone (x=220..1700, y=310..795) with >60px clearance
    below the top-left make.fun badge (y<=248).
    """
    layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer, "RGBA")

    card_in = ease_out_cubic(local_t / 0.24)
    card_out = 1.0 if local_t < 3.30 else clamp01((3.50 - local_t) / 0.20)
    panel_alpha = card_in * card_out
    y_shift = (1.0 - card_in) * 12.0

    # Architectural editorial slate glass surface (NO purple gradient, NO pure black)
    x0, y0 = 220, int(round(308 + y_shift))
    x1, y1 = 1700, int(round(804 + y_shift))

    # Subtle grounded drop shadow beneath glass panel
    shadow_layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    sdraw = ImageDraw.Draw(shadow_layer, "RGBA")
    sdraw.rounded_rectangle(
        [x0 + 2, y0 + 14, x1 + 2, y1 + 20],
        radius=10,
        fill=(4, 9, 16, int(round(130 * panel_alpha))),
    )
    shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=16))
    layer.alpha_composite(shadow_layer)
    draw = ImageDraw.Draw(layer, "RGBA")

    # Main midnight-slate glass fill + refined warm amber hairline border
    draw.rounded_rectangle(
        [x0, y0, x1, y1],
        radius=10,
        fill=(*COLOR_SLATE_DARK, int(round(226 * panel_alpha))),
        outline=(*COLOR_AMBER, int(round(92 * panel_alpha))),
        width=2,
    )
    # Subtle top-edge inner sheen
    draw.line(
        [(x0 + 18, y0 + 1), (x1 - 18, y0 + 1)],
        fill=(245, 239, 230, int(round(46 * panel_alpha))),
        width=1,
    )

    pad_x = x0 + 74
    tag_y = y0 + 54

    # Left amber editorial bookmark bar (44px wide, 3px tall)
    bar_w = int(round(44 * ease_out_cubic(local_t / 0.30)))
    if bar_w > 0:
        draw.rectangle(
            [pad_x, tag_y + 11, pad_x + bar_w, tag_y + 14],
            fill=(*COLOR_AMBER, int(round(235 * panel_alpha))),
        )

    # Small header tag: ONE-SHOT PROMPT
    f_tag = fonts.get("mono_bold", 21)
    draw_tracked_text(
        draw,
        (pad_x + 60, tag_y),
        tag,
        f_tag,
        fill=(*COLOR_AMBER, int(round(240 * panel_alpha))),
        tracking=4.2,
        anchor_x="left",
    )

    # Subtle separator rule under tag
    rule_y = tag_y + 44
    draw.line(
        [(pad_x, rule_y), (x1 - 74, rule_y)],
        fill=(*COLOR_SILVER, int(round(36 * panel_alpha))),
        width=1,
    )

    # Verbatim 1-sentence hero prompt in large crisp 45px Georgia serif
    f_prompt = fonts.get("georgia_reg", 45)
    quoted = f"\u201c{prompt_text}\u201d"
    max_text_w = (x1 - 74) - pad_x
    lines = wrap_text(quoted, f_prompt, max_text_w)
    line_h = 65
    start_y = rule_y + 34

    # Smooth choreographed line-by-line fade-in (0.06s stagger, 0.24s ease-out)
    for idx, line in enumerate(lines):
        delay = 0.08 + idx * 0.06
        line_p = ease_out_cubic((local_t - delay) / 0.24)
        la = line_p * card_out
        if la <= 0.005:
            continue
        ly = start_y + idx * line_h + (1.0 - line_p) * 9.0
        draw.text(
            (pad_x, ly + 2),
            line,
            font=f_prompt,
            fill=(5, 11, 18, int(round(190 * la))),
        )
        draw.text(
            (pad_x, ly),
            line,
            font=f_prompt,
            fill=(*COLOR_IVORY, int(round(252 * la))),
        )

    return layer


def render_timelapse_pill(
    stage_idx: int,
    stage_total: int,
    counter: str,
    title: str,
    files_cue: str,
    stage_progress: float,
    fonts: FontBook,
) -> Image.Image:
    """
    Compact, unobtrusive bottom-left build progress bar (x=56..748, y=928..1026).
    Clear of top-left make.fun badge AND clear of bottom-center 'Come inside.' on Stage 4!
    """
    layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer, "RGBA")

    f_counter = fonts.get("mono_bold", 20)
    f_title = fonts.get("sans_semi", 23)
    f_files = fonts.get("mono_bold", 16)

    counter_w = f_counter.getlength(counter)
    title_w = f_title.getlength(title)
    files_w = f_files.getlength(files_cue)

    row1_w = counter_w + 22 + title_w
    inner_w = max(row1_w, files_w, 460)
    x0 = 56
    y0 = 928
    x1 = min(756, int(round(x0 + inner_w + 52)))
    y1 = 1026

    # Stage 4 echoes the crimson 4 / 3 climax accent; Stages 1-3 use sodium amber
    accent = COLOR_CRIMSON if stage_idx == stage_total else COLOR_AMBER

    draw.rounded_rectangle(
        [x0, y0, x1, y1],
        radius=8,
        fill=(*COLOR_SLATE_DARK, 222),
        outline=(*COLOR_SILVER, 44),
        width=1,
    )
    # Left 3px vertical accent strip
    draw.rectangle([x0, y0 + 12, x0 + 3, y1 - 16], fill=(*accent, 235))

    # Row 1: 01 / 04   Stage Title
    tx = x0 + 24
    ty1 = y0 + 16
    draw.text((tx, ty1 + 2), counter, font=f_counter, fill=(*accent, 250))
    draw.text((tx + counter_w + 20, ty1), title, font=f_title, fill=(*COLOR_IVORY, 252))

    # Row 2: source file cue
    ty2 = y0 + 51
    draw.text((tx, ty2), files_cue, font=f_files, fill=(*COLOR_SILVER, 210))

    # Bottom 4-segment slim progress bar
    bar_y0 = y1 - 11
    bar_y1 = y1 - 8
    bar_x0 = tx
    bar_x1 = x1 - 24
    gap = 8
    seg_w = (bar_x1 - bar_x0 - gap * (stage_total - 1)) / stage_total
    for s in range(1, stage_total + 1):
        sx0 = bar_x0 + (s - 1) * (seg_w + gap)
        sx1 = sx0 + seg_w
        draw.rectangle([sx0, bar_y0, sx1, bar_y1], fill=(*COLOR_SLATE_MID, 220))
        if s < stage_idx:
            draw.rectangle([sx0, bar_y0, sx1, bar_y1], fill=(*COLOR_AMBER, 220))
        elif s == stage_idx:
            fill_x = sx0 + seg_w * clamp01(stage_progress)
            if fill_x > sx0 + 1:
                draw.rectangle([sx0, bar_y0, fill_x, bar_y1], fill=(*accent, 250))

    return layer


def render_callout_overlay(
    t_sec: float,
    start_sec: float,
    end_sec: float,
    text: str,
    fonts: FontBook,
    wash: Image.Image,
) -> Image.Image | None:
    """
    Restrained unboxed cinema callout right before the press-pack end card (33.30s..34.45s).
    Positioned cleanly at upper-center (x~520..1400, y~122..204):
      - >90px clear of top-left make.fun badge (x<=426)
      - >85px clear of top-right watchman readout (x>=1489)
      - >125px above House #4 doorway & tall silhouette
      - >700px above bottom-center crimson 'Come inside.' subtitle
    """
    if t_sec < start_sec or t_sec > end_sec:
        return None

    in_p = ease_out_cubic((t_sec - start_sec) / 0.26)
    out_p = 1.0 if t_sec < (end_sec - 0.18) else clamp01((end_sec - t_sec) / 0.18)
    alpha = in_p * out_p
    if alpha <= 0.004:
        return None

    layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))

    # Scale soft backing wash by current alpha
    wash_arr = np.asarray(wash, dtype=np.uint8).copy()
    wash_arr[:, :, 3] = np.clip(wash_arr[:, :, 3].astype(np.float32) * alpha, 0, 255).astype(np.uint8)
    layer.alpha_composite(Image.fromarray(wash_arr, mode="RGBA"))

    draw = ImageDraw.Draw(layer, "RGBA")
    f_call = fonts.get("georgia_bold", 40)
    tw = f_call.getlength(text)
    cx = WIDTH / 2.0
    tx = cx - tw / 2.0
    ty = 136.0 + (1.0 - in_p) * 8.0

    for ox, oy, sa in ((0, 3, 210), (0, 1, 175)):
        draw.text((tx + ox, ty + oy), text, font=f_call, fill=(5, 11, 18, int(round(sa * alpha))))
    draw.text((tx, ty), text, font=f_call, fill=(*COLOR_IVORY, int(round(252 * alpha))))

    # Subtle warm sodium-amber hairline flourish beneath callout
    half_w = 34.0 * in_p
    hy = ty + 56.0
    draw.line(
        [(cx - half_w, hy), (cx + half_w, hy)],
        fill=(*COLOR_AMBER, int(round(190 * alpha))),
        width=2,
    )
    return layer


def ken_burns_crop(img: Image.Image, zoom: float) -> np.ndarray:
    """Sub-pixel smooth centered Ken Burns zoom returning 1920x1080 RGB uint8 numpy array."""
    if zoom <= 1.0001:
        return np.asarray(img, dtype=np.uint8)
    w, h = img.size
    crop_w = w / zoom
    crop_h = h / zoom
    x0 = (w - crop_w) * 0.5
    y0 = (h - crop_h) * 0.5
    box = (x0, y0, x0 + crop_w, y0 + crop_h)
    resized = img.resize((WIDTH, HEIGHT), resample=Image.Resampling.BICUBIC, box=box)
    return np.asarray(resized, dtype=np.uint8)


def load_mkv_frames(mkv_path: Path, expected_frames: int) -> list[np.ndarray]:
    """Decode all RGB24 frames from a short segment MKV into memory (~6MB/frame)."""
    cmd = [
        "ffmpeg",
        "-v",
        "error",
        "-i",
        str(mkv_path),
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-",
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdout is not None
    frame_bytes = WIDTH * HEIGHT * 3
    frames: list[np.ndarray] = []
    while True:
        buf = proc.stdout.read(frame_bytes)
        if not buf:
            break
        if len(buf) < frame_bytes:
            break
        arr = np.frombuffer(buf, dtype=np.uint8).reshape((HEIGHT, WIDTH, 3)).copy()
        frames.append(arr)
    _, err = proc.communicate(timeout=30)
    if proc.returncode != 0:
        raise RuntimeError(f"Failed decoding {mkv_path}: {err.decode('utf-8', 'replace')}")
    if len(frames) < expected_frames:
        raise RuntimeError(f"{mkv_path} decoded {len(frames)} frames, expected >= {expected_frames}")
    return frames


def stream_mkv_frames(mkv_path: Path) -> Iterator[np.ndarray]:
    """Stream RGB24 frames from a segment MKV one frame at a time to keep RAM tiny."""
    cmd = [
        "ffmpeg",
        "-v",
        "error",
        "-i",
        str(mkv_path),
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-",
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdout is not None
    frame_bytes = WIDTH * HEIGHT * 3
    try:
        while True:
            buf = proc.stdout.read(frame_bytes)
            if not buf or len(buf) < frame_bytes:
                break
            yield np.frombuffer(buf, dtype=np.uint8).reshape((HEIGHT, WIDTH, 3))
    finally:
        proc.stdout.close()
        proc.wait(timeout=30)


def blur_and_darken_backdrop(frame_rgb: np.ndarray, blur_radius: float, darken: float) -> np.ndarray:
    """Create a rich softly blurred dark midnight-slate backdrop for the prompt card."""
    # Downscale 2x -> blur -> upscale 2x is ~4x faster and ultra-smooth with zero banding
    img = Image.fromarray(frame_rgb, mode="RGB")
    small = img.resize((WIDTH // 2, HEIGHT // 2), Image.Resampling.BILINEAR)
    blurred = small.filter(ImageFilter.GaussianBlur(radius=blur_radius * 0.65))
    up = blurred.resize((WIDTH, HEIGHT), Image.Resampling.BILINEAR)
    arr = np.asarray(up, dtype=np.float32)
    # Apply subtle slate-teal tint + darkening so warm ivory serif pops cleanly
    arr *= darken
    arr[:, :, 0] = arr[:, :, 0] * 0.90 + 4.0
    arr[:, :, 1] = arr[:, :, 1] * 0.96 + 8.0
    arr[:, :, 2] = arr[:, :, 2] * 1.04 + 14.0
    return np.clip(arr, 0, 255).astype(np.uint8)


def build_editorial_master(manifest: dict[str, Any]) -> Path:
    """
    Build the exact 2220-frame (37.00s @ 60 fps) editorial master video (without badge/endcard)
    using exact frame-locked segment boundaries and symmetric S-curve cross-dissolves.
    """
    t0 = time.perf_counter()
    fps = int(manifest["video"]["fps"])
    total_frames = int(manifest["video"]["total_frames"])
    segs = manifest["segments"]
    copy = manifest["copy"]

    capture_index_path = RAW_FRAMES_DIR / "capture_index.json"
    if not capture_index_path.exists():
        raise FileNotFoundError(f"Missing {capture_index_path}; run tools/capture_video_frames.py first.")
    capture_index = json.loads(capture_index_path.read_text(encoding="utf-8"))
    clips_meta = capture_index["clips"]

    fonts = FontBook()
    teaser_scrim = make_bottom_scrim(height_px=430, max_alpha=0.86)
    callout_wash = make_soft_elliptical_wash(cx=WIDTH * 0.5, cy=165.0, rx=540.0, ry=92.0, max_alpha=0.72)

    # Preload 4 milestone images (tiny: 4 x 6MB = 24MB)
    milestone_imgs: dict[str, Image.Image] = {}
    for seg in segs:
        if seg["kind"] == "milestone_image":
            p = REPO_ROOT / seg["image_path"]
            milestone_imgs[seg["id"]] = Image.open(p).convert("RGB").resize((WIDTH, HEIGHT))

    # Build segment renderers with cached clip frame buffers (loaded lazily, freed once passed!)
    clip_cache: dict[str, list[np.ndarray]] = {}

    def get_clip_frames(clip_key: str) -> list[np.ndarray]:
        if clip_key not in clip_cache:
            meta = clips_meta[clip_key]
            clip_cache[clip_key] = load_mkv_frames(Path(meta["out_mkv"]), int(meta["frames"]))
        return clip_cache[clip_key]

    def release_unused_clips(current_out_frame: int) -> None:
        # Free any clip whose last needed output frame is strictly in the past
        for k in list(clip_cache.keys()):
            still_needed = False
            for seg in segs:
                c_key = "gp_06_house4_climax" if seg["id"] == "endcard_backdrop" else seg["id"]
                if c_key == k:
                    d_out = int(seg.get("dissolve_out_frames", 0))
                    last_f = int(seg["end_frame"]) + (d_out - d_out // 2) + 2
                    if current_out_frame <= last_f:
                        still_needed = True
                        break
            if not still_needed:
                del clip_cache[k]

    def render_segment_frame(seg: dict[str, Any], out_frame: int) -> np.ndarray:
        """Render one RGB24 frame for `seg` at timeline frame `out_frame` (supports handle frames)."""
        seg_id = seg["id"]
        start_f = int(seg["start_frame"])
        frame_count = int(seg["frame_count"])
        local_f = out_frame - start_f
        local_t = local_f / float(fps)

        if seg["kind"] == "milestone_image":
            # Clamp progress for handle frames smoothly while continuing Ken Burns motion
            u = local_f / max(1.0, float(frame_count - 1))
            z0 = float(seg.get("zoom_start", 1.0))
            z1 = float(seg.get("zoom_end", 1.045))
            zoom = max(1.0, z0 + (z1 - z0) * u)
            frame = ken_burns_crop(milestone_imgs[seg_id], zoom)
            pill = render_timelapse_pill(
                stage_idx=int(seg["stage_index"]),
                stage_total=int(seg["stage_total"]),
                counter=str(seg["stage_counter"]),
                title=str(seg["stage_title"]),
                files_cue=str(seg["stage_files"]),
                stage_progress=clamp01(u),
                fonts=fonts,
            )
            return alpha_composite_rgb(frame, pill)

        # Demo capture clip lookup
        if seg_id == "endcard_backdrop":
            clip_key = "gp_06_house4_climax"
            gp6 = next(s for s in segs if s["id"] == "gp_06_house4_climax")
            meta = clips_meta[clip_key]
            idx = int(meta["handle_in"]) + int(gp6["frame_count"]) + local_f
        else:
            clip_key = seg_id
            meta = clips_meta[clip_key]
            idx = int(meta["handle_in"]) + local_f

        frames = get_clip_frames(clip_key)
        idx = max(0, min(len(frames) - 1, idx))
        frame = frames[idx]

        if seg_id == "teaser":
            ov = render_teaser_overlay(
                local_t=max(0.0, local_t),
                eyebrow=copy["teaser_eyebrow"],
                headline=copy["teaser_headline"],
                fonts=fonts,
                scrim=teaser_scrim,
            )
            return alpha_composite_rgb(frame, ov)

        if seg_id == "prompt_card":
            bg = blur_and_darken_backdrop(
                frame,
                blur_radius=float(seg.get("backdrop_blur_radius", 11.0)),
                darken=float(seg.get("backdrop_darken", 0.56)),
            )
            ov = render_prompt_card_overlay(
                local_t=clamp01(local_t / 3.5) * 3.5,
                tag=copy["prompt_tag"],
                prompt_text=copy["prompt_text"],
                fonts=fonts,
            )
            return alpha_composite_rgb(bg, ov)

        if seg_id == "gp_06_house4_climax":
            t_sec = out_frame / float(fps)
            call_ov = render_callout_overlay(
                t_sec=t_sec,
                start_sec=float(copy["callout_start_sec"]),
                end_sec=float(copy["callout_end_sec"]),
                text=str(copy["callout_text"]),
                fonts=fonts,
                wash=callout_wash,
            )
            if call_ov is not None:
                return alpha_composite_rgb(frame, call_ov)
            return frame

        return frame

    # Build lookup of dissolve windows between consecutive segments
    dissolves: list[tuple[int, int, dict[str, Any], dict[str, Any]]] = []
    for idx in range(len(segs) - 1):
        a = segs[idx]
        b = segs[idx + 1]
        d = int(a.get("dissolve_out_frames", 0))
        if d > 0:
            cut_f = int(a["end_frame"])
            d_pre = d // 2
            d_post = d - d_pre
            dissolves.append((cut_f - d_pre, cut_f + d_post, a, b))

    # Open FFmpeg writer for Stage A editorial master
    EDITORIAL_MASTER_MKV.parent.mkdir(parents=True, exist_ok=True)
    ff_cmd = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{WIDTH}x{HEIGHT}",
        "-r",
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
        str(EDITORIAL_MASTER_MKV),
    ]
    ff_proc = subprocess.Popen(ff_cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    assert ff_proc.stdin is not None

    print(
        f"Stage A: Compositing {total_frames} frames ({total_frames / fps:.2f}s @ {fps} fps) "
        f"into {EDITORIAL_MASTER_MKV.name}...",
        flush=True,
    )

    try:
        for f in range(total_frames):
            # Check if frame `f` falls in a cross-dissolve boundary
            active_dissolve = None
            for d_start, d_end, seg_a, seg_b in dissolves:
                if d_start <= f < d_end:
                    active_dissolve = (d_start, d_end, seg_a, seg_b)
                    break

            if active_dissolve is not None:
                d_start, d_end, seg_a, seg_b = active_dissolve
                d_len = d_end - d_start
                alpha = smoothstep((f - d_start + 1) / float(d_len + 1))
                fa = render_segment_frame(seg_a, f)
                fb = render_segment_frame(seg_b, f)
                blended = (
                    fa.astype(np.float32) * (1.0 - alpha) + fb.astype(np.float32) * alpha
                )
                out_frame = np.clip(blended, 0, 255).astype(np.uint8)
            else:
                # Find active segment
                seg = next(s for s in segs if int(s["start_frame"]) <= f < int(s["end_frame"]))
                out_frame = render_segment_frame(seg, f)

            ff_proc.stdin.write(out_frame.tobytes())

            if (f + 1) % 180 == 0 or (f + 1) == total_frames:
                release_unused_clips(f)
                elapsed = time.perf_counter() - t0
                print(
                    f"  [Stage A] {f + 1}/{total_frames} frames "
                    f"({(f + 1) / fps:.2f}s) | {(f + 1) / max(elapsed, 1e-3):.1f} fps",
                    flush=True,
                )
    finally:
        try:
            ff_proc.stdin.close()
        except Exception:
            pass
        _, err = ff_proc.communicate(timeout=120)
        if ff_proc.returncode != 0:
            raise RuntimeError(
                f"Stage A ffmpeg failed (rc={ff_proc.returncode}): {err.decode('utf-8', 'replace')}"
            )

    print(
        f"Stage A complete in {time.perf_counter() - t0:.2f}s -> {EDITORIAL_MASTER_MKV}",
        flush=True,
    )
    return EDITORIAL_MASTER_MKV


def composite_press_pack_and_mux(
    manifest: dict[str, Any],
    editorial_mkv: Path,
    audio_path: Path | None,
    out_mp4: Path,
) -> dict[str, Any]:
    """
    Stage B: Official unmodified make.fun 16:9 press-pack FFmpeg composite
    strictly matching video/assets/llms.txt + video/assets/account_meta.json.
    """
    t0 = time.perf_counter()
    if not ACCOUNT_META_PATH.exists():
        raise FileNotFoundError(f"Missing {ACCOUNT_META_PATH}; wait for @press-assets.")
    meta = json.loads(ACCOUNT_META_PATH.read_text(encoding="utf-8"))

    code = str(meta["referralCode"]).strip()
    if len(code) != 8:
        raise ValueError(f"Expected 8-char referralCode, got: {code!r}")

    card_rel = str(meta["cardPath"]).replace("\\", "/")
    badge_rel = str(meta["badgePath"]).replace("\\", "/")
    font_rel = str(meta["fontPath"]).replace("\\", "/")
    ed_rel = editorial_mkv.relative_to(REPO_ROOT).as_posix()
    out_rel = out_mp4.relative_to(REPO_ROOT).as_posix()

    for rel in (card_rel, badge_rel, font_rel, ed_rel):
        if not (REPO_ROOT / rel).exists():
            raise FileNotFoundError(f"Missing required Stage B input: {REPO_ROOT / rel}")

    total_sec = float(manifest["video"]["total_duration_sec"])
    endcard_len = float(meta["llmsPipelineNotes"]["endCardDuration_s"])
    rest_offset = float(meta["llmsPipelineNotes"]["fieldRestOffset_s"])
    T = round(total_sec - endcard_len, 6)
    T_rest = round(T + rest_offset, 6)

    caret_box = meta["llmsPipelineNotes"]["caretMaskDrawbox"]["coverBox"]
    draw_spec = meta["llmsPipelineNotes"]["referralCodeDrawtext"]

    # EXACT official press/llms.txt 16:9 filtergraph!
    filter_complex = (
        f"[0:v]scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,setsar=1,"
        f"fps=60,tpad=stop_mode=clone:stop_duration=0[base];"
        f"[base][2:v]overlay=enable='lt(t,{T})',format=yuva420p,split[clip][soft];"
        f"[soft]gblur=sigma=28,eq=saturation=0.35,fade=t=in:st={T}:d=0.8:alpha=1[soft];"
        f"[clip][soft]overlay[bg];"
        f"[1:v]format=yuva420p,setpts=PTS-STARTPTS+{T}/TB[card];"
        f"[bg][card]overlay=eof_action=pass,"
        f"drawbox=x={caret_box['x']}:y={caret_box['y']}:w={caret_box['width']}:h={caret_box['height']}:"
        f"color=white:t=fill:enable='gte(t,{T_rest})',"
        f"drawtext=fontfile={font_rel}:text={code}:fontsize={draw_spec['fontsize']}:"
        f"fontcolor={draw_spec['fontcolor']}:x={draw_spec['x']}:y={draw_spec['y']}:"
        f"enable='gte(t,{T_rest})'[v]"
    )

    cmd = [
        "ffmpeg",
        "-y",
        "-i",
        ed_rel,
        "-c:v",
        "libvpx-vp9",
        "-i",
        card_rel,
        "-i",
        badge_rel,
    ]
    if audio_path is not None:
        audio_rel = audio_path.relative_to(REPO_ROOT).as_posix()
        cmd.extend(["-i", audio_rel])

    cmd.extend(["-filter_complex", filter_complex, "-map", "[v]"])
    if audio_path is not None:
        cmd.extend(
            [
                "-map",
                "3:a:0",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-ar",
                "48000",
                "-ac",
                "2",
            ]
        )
    else:
        cmd.append("-an")

    cmd.extend(
        [
            "-t",
            f"{total_sec:.6f}",
            "-c:v",
            "libx264",
            "-profile:v",
            "high",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            "18",
            "-r",
            "60",
            "-movflags",
            "+faststart",
            out_rel,
        ]
    )

    print(
        f"Stage B: Official press-pack composite (T={T}s, T+REST={T_rest}s, code={code}) "
        f"-> {out_rel}...",
        flush=True,
    )
    proc = subprocess.run(cmd, cwd=str(REPO_ROOT), capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"Stage B ffmpeg failed (rc={proc.returncode}):\n{proc.stderr}")

    # Run ffprobe verification immediately
    probe_cmd = [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration,size,bit_rate:stream=index,codec_type,codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,nb_frames,sample_rate,channels,bit_rate",
        "-of",
        "json",
        str(out_mp4),
    ]
    probe_out = json.loads(subprocess.check_output(probe_cmd, text=True))

    # Verify moov atom precedes mdat (+faststart)
    with out_mp4.open("rb") as fh:
        head = fh.read(2 * 1024 * 1024)
    moov_pos = head.find(b"moov")
    mdat_pos = head.find(b"mdat")
    faststart_ok = moov_pos != -1 and (mdat_pos == -1 or moov_pos < mdat_pos)

    elapsed = round(time.perf_counter() - t0, 2)
    summary = {
        "out_mp4": str(out_mp4),
        "elapsed_sec": elapsed,
        "referral_code": code,
        "T_sec": T,
        "T_rest_sec": T_rest,
        "total_duration_sec": total_sec,
        "has_audio": audio_path is not None,
        "faststart_moov_before_mdat": faststart_ok,
        "moov_offset": moov_pos,
        "mdat_offset": mdat_pos,
        "ffprobe": probe_out,
    }
    print(json.dumps(summary, indent=2), flush=True)
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Build THE FOURTH WINDOW 16:9 60 fps X video")
    parser.add_argument(
        "--skip-stage-a",
        action="store_true",
        help="Reuse existing video/raw_frames/_editorial_master.mkv and run Stage B only",
    )
    parser.add_argument(
        "--stage-a-only",
        action="store_true",
        help="Build Stage A editorial master MKV only (before audio/press-pack mux)",
    )
    parser.add_argument(
        "--allow-silent",
        action="store_true",
        help="Allow Stage B visual preview without master_audio.wav (debug only)",
    )
    parser.add_argument("--out", type=str, default=str(FINAL_MP4_PATH), help="Output MP4 path")
    args = parser.parse_args()

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))

    if args.skip_stage_a and EDITORIAL_MASTER_MKV.exists():
        ed_mkv = EDITORIAL_MASTER_MKV
        print(f"Reusing Stage A master: {ed_mkv}", flush=True)
    else:
        ed_mkv = build_editorial_master(manifest)

    if args.stage_a_only:
        return 0

    audio_path: Path | None = MASTER_AUDIO_PATH
    if not MASTER_AUDIO_PATH.exists():
        if args.allow_silent:
            print("WARNING: Building silent preview (--allow-silent).", file=sys.stderr)
            audio_path = None
        else:
            print(
                f"ERROR: Missing {MASTER_AUDIO_PATH}. Wait for @audio-synth to complete!",
                file=sys.stderr,
            )
            return 2

    composite_press_pack_and_mux(
        manifest=manifest,
        editorial_mkv=ed_mkv,
        audio_path=audio_path,
        out_mp4=Path(args.out),
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
