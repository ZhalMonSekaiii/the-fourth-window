#!/usr/bin/env python3
"""
THE FOURTH WINDOW — Cinema Stereo X-Video Audio Mixer & Master (48 kHz Stereo)

Reads video/edit_manifest.json dynamically and mixes:
  - Sample-accurate pure-math formant speech from game/voiceSynth.js (intro, warning, whisper)
  - Hybrid organic Foley & cinema atmospheres from earshot + pure-math game/sfxSynth.js
  - Scene-reactive stereo rain/wind/campfire/river/tension ambience with voice sidechain ducking
  - Exact ITU-R BS.1770-4 K-weighted LUFS calibration (~-14.0 LUFS) + 4x true-peak limiter (<= -1.1 dBTP)

Outputs: video/master_audio.wav (48000 Hz, 16-bit PCM Stereo, zero clipping)
"""

from __future__ import annotations

import json
import math
import struct
import subprocess
import wave
from pathlib import Path
from typing import Any

import numpy as np
from scipy import signal

SR = 48000
REPO_ROOT = Path(__file__).resolve().parent.parent
MANIFEST_PATH = REPO_ROOT / "video" / "edit_manifest.json"
STEMS_DIR = REPO_ROOT / "video" / "audio_stems"
OUTPUT_WAV = REPO_ROOT / "video" / "master_audio.wav"
SUMMARY_JSON = STEMS_DIR / "mix_summary.json"


# ---------------------------------------------------------------------------
# Universal PCM/Float WAV Loader (16/24/32-bit int & 32-bit float) + Resampler
# ---------------------------------------------------------------------------
def read_wav_stereo_48k(path: Path) -> np.ndarray:
    """Read any WAV (PCM 16/24/32-bit or IEEE float 32-bit) -> float64 (N, 2) @ 48 kHz."""
    raw_bytes = path.read_bytes()
    if raw_bytes[:4] != b"RIFF" or raw_bytes[8:12] != b"WAVE":
        raise ValueError(f"Not a valid RIFF WAVE file: {path}")

    pos = 12
    fmt_tag = None
    channels = None
    src_sr = None
    bits = None
    data_bytes = None

    while pos + 8 <= len(raw_bytes):
        chunk_id = raw_bytes[pos : pos + 4]
        chunk_size = struct.unpack_from("<I", raw_bytes, pos + 4)[0]
        chunk_start = pos + 8
        chunk_end = min(len(raw_bytes), chunk_start + chunk_size)
        if chunk_id == b"fmt ":
            fmt_tag, channels, src_sr, _, _, bits = struct.unpack_from("<HHIIHH", raw_bytes, chunk_start)
            if fmt_tag == 0xFFFE and chunk_size >= 40:
                sub_fmt = struct.unpack_from("<H", raw_bytes, chunk_start + 24)[0]
                fmt_tag = sub_fmt
        elif chunk_id == b"data":
            data_bytes = raw_bytes[chunk_start:chunk_end]
        pos = chunk_start + chunk_size + (chunk_size & 1)

    if data_bytes is None or channels is None or src_sr is None or bits is None:
        raise ValueError(f"Incomplete WAV chunks in {path}")

    if fmt_tag == 3 and bits == 32:
        arr = np.frombuffer(data_bytes, dtype="<f4").astype(np.float64)
    elif fmt_tag == 1 and bits == 16:
        arr = np.frombuffer(data_bytes, dtype="<i2").astype(np.float64) / 32768.0
    elif fmt_tag == 1 and bits == 24:
        b = np.frombuffer(data_bytes, dtype=np.uint8)
        n_samp = len(b) // 3
        b = b[: n_samp * 3].reshape(n_samp, 3)
        ints = (
            b[:, 0].astype(np.int32)
            | (b[:, 1].astype(np.int32) << 8)
            | (b[:, 2].astype(np.int32) << 16)
        )
        ints = np.where(ints >= 0x800000, ints - 0x1000000, ints)
        arr = ints.astype(np.float64) / 8388608.0
    elif fmt_tag == 1 and bits == 32:
        arr = np.frombuffer(data_bytes, dtype="<i4").astype(np.float64) / 2147483648.0
    else:
        raise ValueError(f"Unsupported WAV format tag={fmt_tag} bits={bits} in {path}")

    frames = len(arr) // channels
    arr = arr[: frames * channels].reshape(frames, channels)
    if channels == 1:
        stereo = np.repeat(arr, 2, axis=1)
    elif channels >= 2:
        stereo = arr[:, :2].copy()
    else:
        raise ValueError(f"Zero channels in {path}")

    if src_sr != SR:
        g = math.gcd(SR, src_sr)
        up = SR // g
        down = src_sr // g
        left = signal.resample_poly(stereo[:, 0], up, down)
        right = signal.resample_poly(stereo[:, 1], up, down)
        stereo = np.column_stack([left, right])

    return stereo


def write_wav_stereo_16(path: Path, stereo: np.ndarray, sr: int = SR) -> None:
    clipped = np.clip(stereo, -1.0, 1.0)
    pcm = np.round(clipped * 32767.0).astype("<i2")
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())


# ---------------------------------------------------------------------------
# Pure-Math Stem Synchronization (Calls game/voiceSynth.js & game/sfxSynth.js)
# ---------------------------------------------------------------------------
def ensure_math_stems() -> None:
    required = [
        "voice_intro.wav",
        "voice_warning.wav",
        "voice_whisper.wav",
        "math_bell.wav",
        "math_thunder.wav",
        "math_door_creak.wav",
        "math_bass_sting.wav",
        "math_lantern_on.wav",
        "math_lantern_off.wav",
        "math_lantern_die.wav",
        "math_radio_static.wav",
        "math_waterwheel.wav",
        "math_tension_drone.wav",
        "math_lantern_crackle.wav",
        "math_rain.wav",
    ]
    if all((STEMS_DIR / f).exists() for f in required):
        return

    STEMS_DIR.mkdir(parents=True, exist_ok=True)
    js_code = """
import fs from 'node:fs';
import path from 'node:path';
import { SAMPLE_RATE, synthesizeUtterance, encodeWavMono16 } from './game/voiceSynth.js';
import {
  generateRainLoop, generateVillageBell, generateThunderCrack, generateFootstep,
  generateLanternClick, generateWaterwheelCreak, generateDoorCreak, generateBassSting,
  generateTensionDrone, generateLanternCrackleLoop, generateRadioStaticSpike, generateLanternDie
} from './game/sfxSynth.js';
const dir = path.resolve('video/audio_stems');
fs.mkdirSync(dir, { recursive: true });
const save = (name, samples) => fs.writeFileSync(path.join(dir, name), encodeWavMono16(samples, SAMPLE_RATE));
for (const id of ['intro', 'warning', 'whisper']) {
  save('voice_' + id + '.wav', synthesizeUtterance(id).samples);
}
save('math_rain.wav', generateRainLoop(8, 101));
save('math_bell.wav', generateVillageBell(202));
save('math_thunder.wav', generateThunderCrack(303));
save('math_lantern_off.wav', generateLanternClick(false));
save('math_lantern_on.wav', generateLanternClick(true));
save('math_waterwheel.wav', generateWaterwheelCreak(4, 606));
save('math_door_creak.wav', generateDoorCreak(2.5, 707));
save('math_bass_sting.wav', generateBassSting(808));
save('math_tension_drone.wav', generateTensionDrone(6, 909));
save('math_lantern_crackle.wav', generateLanternCrackleLoop(4, 1010));
save('math_radio_static.wav', generateRadioStaticSpike(0.35, 1111));
save('math_lantern_die.wav', generateLanternDie(1.9, 1212));
for (let v = 0; v < 4; v++) {
  save('math_step_cobble_' + v + '.wav', generateFootstep('cobble', v));
  save('math_step_bridge_' + v + '.wav', generateFootstep('bridge', v));
}
"""
    subprocess.run(
        ["node", "--input-type=module", "-e", js_code],
        cwd=str(REPO_ROOT),
        check=True,
    )


# ---------------------------------------------------------------------------
# Audio Processing & Stereo Spatial Helpers
# ---------------------------------------------------------------------------
def tile_loop(stereo: np.ndarray, total_samples: int, xfade_sec: float = 0.35) -> np.ndarray:
    """Seamlessly tile a stereo ambience buffer to total_samples with equal-power crossfades."""
    n = len(stereo)
    if n >= total_samples:
        return stereo[:total_samples].copy()

    xf = min(int(xfade_sec * SR), n // 4)
    step = n - xf
    out = np.zeros((total_samples, 2), dtype=np.float64)
    pos = 0
    first = True
    while pos < total_samples:
        chunk_len = min(n, total_samples - pos)
        chunk = stereo[:chunk_len].copy()
        if not first and xf > 0:
            fl = min(xf, chunk_len)
            t = np.linspace(0.0, 0.5 * math.pi, fl, endpoint=False)
            fade_in = np.sin(t)[:, None]
            fade_out = np.cos(t)[:, None]
            out[pos : pos + fl] = out[pos : pos + fl] * fade_out + chunk[:fl] * fade_in
            if chunk_len > fl:
                out[pos + fl : pos + chunk_len] = chunk[fl:]
        else:
            out[pos : pos + chunk_len] = chunk
        pos += step
        first = False
    return out


def butter_filter(stereo: np.ndarray, cutoff_hz: float, btype: str = "lowpass", order: int = 2) -> np.ndarray:
    sos = signal.butter(order, cutoff_hz, btype=btype, fs=SR, output="sos")
    return signal.sosfilt(sos, stereo, axis=0)


def apply_pan(stereo: np.ndarray, pan: float) -> np.ndarray:
    """Equal-power pan (-1 left .. +1 right) preserving stereo correlation."""
    p = max(-1.0, min(1.0, pan))
    angle = (p + 1.0) * 0.25 * math.pi
    gl = math.cos(angle) * math.sqrt(2.0)
    gr = math.sin(angle) * math.sqrt(2.0)
    out = stereo.copy()
    out[:, 0] *= gl
    out[:, 1] *= gr
    return out


def stereo_widen_subtle(mono_or_stereo: np.ndarray, haas_ms: float = 11.0, side_gain: float = 0.28) -> np.ndarray:
    """Add dark-room stereo halo while staying strongly mono-compatible."""
    base = mono_or_stereo.copy()
    delay = max(1, int((haas_ms / 1000.0) * SR))
    delayed = np.zeros_like(base)
    if delay < len(base):
        delayed[delay:] = base[:-delay]
    # Darken the stereo reflections for moody interior depth
    refl = butter_filter(delayed, 2600.0, "lowpass", order=2)
    out = base.copy()
    out[:, 0] += refl[:, 0] * side_gain
    out[:, 1] -= refl[:, 1] * side_gain * 0.85
    # Second reflection tap on opposite side
    d2 = max(1, int(((haas_ms * 1.73) / 1000.0) * SR))
    if d2 < len(base):
        refl2 = np.zeros_like(base)
        refl2[d2:] = base[:-d2]
        refl2 = butter_filter(refl2, 1900.0, "lowpass", order=2)
        out[:, 1] += refl2[:, 1] * (side_gain * 0.72)
        out[:, 0] -= refl2[:, 0] * (side_gain * 0.55)
    return out


def build_curve(total_samples: int, keyframes: list[tuple[float, float]]) -> np.ndarray:
    """Build smooth cosine-interpolated gain automation curve from (sec, gain) pairs."""
    times = np.arange(total_samples, dtype=np.float64) / SR
    out = np.full(total_samples, keyframes[0][1], dtype=np.float64)
    for i in range(len(keyframes) - 1):
        t0, v0 = keyframes[i]
        t1, v1 = keyframes[i + 1]
        if t1 <= t0:
            continue
        mask = (times >= t0) & (times < t1)
        u = (times[mask] - t0) / (t1 - t0)
        s = 0.5 - 0.5 * np.cos(math.pi * u)
        out[mask] = v0 + (v1 - v0) * s
    out[times >= keyframes[-1][0]] = keyframes[-1][1]
    return out


def place_clip(
    bus: np.ndarray,
    clip: np.ndarray,
    start_sec: float,
    gain: float = 1.0,
    pan: float = 0.0,
    fade_in_ms: float = 2.0,
    fade_out_ms: float = 8.0,
    trim_sec: float | None = None,
) -> None:
    """Place a stereo clip sample-accurately onto a stereo bus."""
    c = clip.copy()
    if trim_sec is not None:
        max_len = max(1, int(round(trim_sec * SR)))
        c = c[:max_len]

    n = len(c)
    fi = min(int(round((fade_in_ms / 1000.0) * SR)), n // 4)
    fo = min(int(round((fade_out_ms / 1000.0) * SR)), n // 3)
    if fi > 0:
        c[:fi] *= np.linspace(0.0, 1.0, fi)[:, None]
    if fo > 0:
        c[-fo:] *= np.linspace(1.0, 0.0, fo)[:, None]

    if pan != 0.0:
        c = apply_pan(c, pan)

    start_idx = int(round(start_sec * SR))
    src_offset = 0
    if start_idx < 0:
        src_offset = -start_idx
        start_idx = 0
    if src_offset >= n or start_idx >= len(bus):
        return

    length = min(n - src_offset, len(bus) - start_idx)
    if length > 0:
        bus[start_idx : start_idx + length] += c[src_offset : src_offset + length] * gain


def load_stem(name: str) -> np.ndarray:
    p = STEMS_DIR / name
    if not p.exists():
        raise FileNotFoundError(f"Missing stem: {p}")
    return read_wav_stereo_48k(p)


def align_to_onset(stereo: np.ndarray, pre_ms: float = 12.0, threshold_frac: float = 0.22) -> np.ndarray:
    """Trim leading silence before the transient onset so hits land on the exact target ms."""
    env = np.max(np.abs(stereo), axis=1)
    peak = float(np.max(env))
    if peak < 1e-8:
        return stereo
    hits = np.flatnonzero(env >= peak * threshold_frac)
    if len(hits) == 0:
        return stereo
    start = max(0, int(hits[0]) - int(round((pre_ms / 1000.0) * SR)))
    return stereo[start:].copy()


# ---------------------------------------------------------------------------
# ITU-R BS.1770-4 K-Weighted Integrated Loudness & True-Peak Brickwall Limiter
# ---------------------------------------------------------------------------
def measure_lufs_bs1770(stereo: np.ndarray, sr: int = SR) -> float:
    """Exact ITU-R BS.1770-4 integrated loudness (LKFS/LUFS) for 48 kHz stereo."""
    # Stage 1: K-weighting high-shelf pre-filter (+4 dB above ~1.68 kHz) @ 48 kHz
    b1 = np.array([1.53512485958697, -2.69169618940638, 1.19839281085285])
    a1 = np.array([1.0, -1.69065929318241, 0.73248077421585])
    # Stage 2: RLB highpass (~38 Hz) @ 48 kHz
    b2 = np.array([1.0, -2.0, 1.0])
    a2 = np.array([1.0, -1.99004745483398, 0.99007225036621])

    y = signal.lfilter(b1, a1, stereo, axis=0)
    y = signal.lfilter(b2, a2, y, axis=0)

    block_len = int(0.400 * sr)
    hop = int(0.100 * sr)
    if len(y) < block_len:
        mean_sq = float(np.mean(np.sum(y * y, axis=1)))
        return -0.691 + 10.0 * math.log10(max(mean_sq, 1e-12))

    powers = []
    for start in range(0, len(y) - block_len + 1, hop):
        blk = y[start : start + block_len]
        # Stereo channel sum weights = 1.0 + 1.0
        z = float(np.mean(blk[:, 0] ** 2) + np.mean(blk[:, 1] ** 2))
        powers.append(z)

    powers_arr = np.array(powers, dtype=np.float64)
    # Absolute gate: -70 LUFS
    abs_thresh = 10.0 ** ((-70.0 + 0.691) / 10.0)
    above_abs = powers_arr[powers_arr > abs_thresh]
    if len(above_abs) == 0:
        return -70.0

    ungated_lufs = -0.691 + 10.0 * math.log10(float(np.mean(above_abs)))
    rel_thresh = 10.0 ** (((ungated_lufs - 10.0) + 0.691) / 10.0)
    gated = above_abs[above_abs > rel_thresh]
    if len(gated) == 0:
        return ungated_lufs

    return -0.691 + 10.0 * math.log10(float(np.mean(gated)))


def measure_true_peak_dbtp(stereo: np.ndarray) -> float:
    """4x oversampled true peak in dBTP."""
    up_l = signal.resample_poly(stereo[:, 0], 4, 1)
    up_r = signal.resample_poly(stereo[:, 1], 4, 1)
    tp = max(float(np.max(np.abs(up_l))), float(np.max(np.abs(up_r))))
    return 20.0 * math.log10(max(tp, 1e-12))


def bus_glue_compress(stereo: np.ndarray, thresh_db: float = -12.0, ratio: float = 1.85) -> np.ndarray:
    """Smooth stereo-linked RMS bus glue compressor for cinema cohesion."""
    n = len(stereo)
    mono_sq = 0.5 * (stereo[:, 0] ** 2 + stereo[:, 1] ** 2)
    win = max(1, int(0.015 * SR))
    kernel = np.ones(win, dtype=np.float64) / win
    rms = np.sqrt(np.maximum(signal.convolve(mono_sq, kernel, mode="same"), 1e-12))

    # Smooth attack/release envelope via vectorized lowpass approximation on log level
    level_db = 20.0 * np.log10(rms)
    over_db = np.maximum(0.0, level_db - thresh_db)
    # Soft knee 4 dB
    knee = 4.0
    in_knee = (level_db > thresh_db - knee / 2.0) & (level_db < thresh_db + knee / 2.0)
    reduction_db = np.where(
        in_knee,
        ((level_db - thresh_db + knee / 2.0) ** 2) / (2.0 * knee) * (1.0 - 1.0 / ratio),
        over_db * (1.0 - 1.0 / ratio),
    )
    # Smooth gain reduction (~70 ms release smoothing)
    sos = signal.butter(1, 14.0, btype="lowpass", fs=SR, output="sos")
    smooth_red = np.maximum(0.0, signal.sosfiltfilt(sos, reduction_db))
    gain = 10.0 ** (-smooth_red / 20.0)
    return stereo * gain[:, None]


def true_peak_limiter(stereo: np.ndarray, ceiling_dbtp: float = -1.25) -> np.ndarray:
    """Transparent lookahead true-peak limiter guaranteeing <= ceiling_dbtp & 0 clips."""
    ceiling = 10.0 ** (ceiling_dbtp / 20.0)
    # Detect peaks on 4x oversampled envelope mapped back to 1x peak-per-sample
    up_l = np.abs(signal.resample_poly(stereo[:, 0], 4, 1))
    up_r = np.abs(signal.resample_poly(stereo[:, 1], 4, 1))
    n = len(stereo)
    tp_per_samp = np.maximum(
        up_l[: n * 4].reshape(n, 4).max(axis=1),
        up_r[: n * 4].reshape(n, 4).max(axis=1),
    )

    # Lookahead peak hold (4 ms symmetric window) + smooth release
    look = int(0.004 * SR)
    pad = np.pad(tp_per_samp, (look, look), mode="edge")
    # Fast sliding max via strided rolling blocks (chunked max)
    from scipy.ndimage import maximum_filter1d

    held = maximum_filter1d(tp_per_samp, size=2 * look + 1, mode="nearest")
    desired_gain = np.where(held > ceiling, ceiling / np.maximum(held, 1e-12), 1.0)

    # Smooth release while preserving instant dip down to required peak gain
    rel_coeff = math.exp(-1.0 / (0.055 * SR))
    atk_coeff = math.exp(-1.0 / (0.0012 * SR))
    gain = np.ones(n, dtype=np.float64)
    g = 1.0
    for i in range(n):
        dg = desired_gain[i]
        if dg < g:
            g = atk_coeff * g + (1.0 - atk_coeff) * dg
        else:
            g = rel_coeff * g + (1.0 - rel_coeff) * dg
        if g > dg:
            g = dg
        gain[i] = g

    out = stereo * gain[:, None]
    # Final safety true-peak pass in case sharp transients overshot by <0.1 dB
    tp_db = measure_true_peak_dbtp(out)
    if tp_db > ceiling_dbtp:
        out *= 10.0 ** ((ceiling_dbtp - tp_db - 0.05) / 20.0)
    return out


# ---------------------------------------------------------------------------
# Main Composition & Mastering Pipeline
# ---------------------------------------------------------------------------
def build_master_audio() -> dict[str, Any]:
    ensure_math_stems()
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    video_cfg = manifest["video"]
    total_sec = float(video_cfg["total_duration_sec"])
    t_endcard = float(video_cfg["endcard_start_sec"])
    total_samples = int(round(total_sec * SR))

    cues = manifest["audio_cues"]
    voice_cues = cues["voice_lines"]
    sfx_cues = cues["sfx_events"]

    # 1. Load ambience stems
    rain_street = tile_loop(load_stem("es_rain_street.wav"), total_samples)
    rain_water = tile_loop(load_stem("es_rain_water.wav"), total_samples)
    math_rain = tile_loop(load_stem("math_rain.wav"), total_samples)
    wind_trees = tile_loop(load_stem("es_wind_trees.wav"), total_samples)
    fire_camp = tile_loop(load_stem("es_fire_camp.wav"), total_samples)
    fire_lantern = tile_loop(load_stem("es_fire_lantern.wav"), total_samples)
    math_lantern_crackle = tile_loop(load_stem("math_lantern_crackle.wav"), total_samples)
    stream_river = tile_loop(load_stem("es_stream_river.wav"), total_samples)
    math_waterwheel = tile_loop(load_stem("math_waterwheel.wav"), total_samples)
    drone_dark = tile_loop(load_stem("es_drone_dark.wav"), total_samples)
    math_tension = tile_loop(load_stem("math_tension_drone.wav"), total_samples)

    # Pre-filter rain for calm warm prompt card & end-card blurred rain softness
    rain_full = (
        rain_street * 0.56
        + rain_water * 0.36
        + math_rain * 0.14
    )
    rain_full = butter_filter(rain_full, 120.0, "highpass", order=2)
    rain_muffled = butter_filter(rain_full, 1750.0, "lowpass", order=2)

    # Blend warm organic + subtle pure-math beds
    lantern_bed = apply_pan(fire_lantern * 0.65 + math_lantern_crackle * 0.45, -0.06)
    campfire_bed = apply_pan(butter_filter(fire_camp, 140.0, "highpass", order=2), -0.24)
    river_bed = apply_pan(
        butter_filter(stream_river, 110.0, "highpass", order=2) * 0.62 + math_waterwheel * 0.42,
        0.26,
    )
    wind_bed = butter_filter(wind_trees, 95.0, "highpass", order=2)
    tension_bed = butter_filter(drone_dark * 0.60 + math_tension * 0.52, 920.0, "lowpass", order=2)

    # 2. Scene-driven Ambience Automation Curves (locked to edit_manifest.json segments)
    # Calibrated for cohesive X-mobile launch-film LRA (~8-11 LU) with zero quiet drop-outs
    rain_bright_env = build_curve(
        total_samples,
        [
            (0.00, 0.72),   # Teaser: vivid midnight rain on bridge (strong scroll-stopper)
            (1.90, 0.72),
            (2.25, 0.14),   # Prompt card: smoothly crossfade into rich warm muffled rain
            (5.30, 0.14),
            (5.65, 0.28),   # Stage 1 greybox: cool midnight mist + rain
            (7.45, 0.32),
            (7.70, 0.40),   # Stage 2 lantern
            (9.45, 0.42),
            (9.70, 0.68),   # Stage 3 water + GPU rain blooms!
            (11.45, 0.68),
            (11.70, 0.56),  # Stage 4 final HUD
            (13.45, 0.58),
            (13.65, 0.50),  # Gameplay Beat 1: campfire + intro (ducked smoothly during voice)
            (17.65, 0.58),  # Beat 2: Cottage 1 + lantern stow
            (20.65, 0.66),  # Beat 3: Bridge & river rain
            (23.15, 0.58),  # Beat 4: Glide
            (24.55, 0.48),  # Beat 5: House #4 warning
            (28.80, 0.46),  # Beat 6: Porch climax
            (31.34, 0.14),  # 140ms breath right before thunder slam!
            (31.48, 0.48),  # Thunder crashes in rain
            (33.85, 0.58),  # Cold rain takes over as lantern dies
            (t_endcard, 0.44),
            (t_endcard + 0.55, 0.10),  # Blurred end-card softens into muffled rain
            (total_sec, 0.0),
        ],
    )

    rain_muffled_env = build_curve(
        total_samples,
        [
            (0.00, 0.10),
            (1.85, 0.10),
            (2.25, 0.68),   # Prompt card: warm intimate muffled rain (audible on phones!)
            (5.30, 0.68),
            (5.65, 0.26),
            (9.50, 0.08),
            (t_endcard - 0.10, 0.08),
            (t_endcard + 0.55, 0.42),  # Soft desaturated rain behind end card
            (t_endcard + 1.15, 0.34),
            (total_sec - 0.08, 0.0),
            (total_sec, 0.0),
        ],
    )

    campfire_env = build_curve(
        total_samples,
        [
            (0.00, 0.0),
            (2.10, 0.40),   # Warm crackling campfire under blurred prompt card
            (5.35, 0.40),
            (5.65, 0.0),
            (7.45, 0.0),
            (7.75, 0.42),   # Stage 2 lantern/campfire reveal
            (9.45, 0.38),
            (9.75, 0.10),
            (13.35, 0.10),
            (13.65, 0.46),  # Beat 1 live campfire start!
            (17.40, 0.42),
            (17.80, 0.0),   # Cut away to Cottage 1
            (total_sec, 0.0),
        ],
    )

    lantern_env = build_curve(
        total_samples,
        [
            (0.00, 0.16),
            (1.90, 0.16),
            (2.20, 0.0),
            (13.50, 0.0),
            (13.75, 0.26),
            (17.65, 0.34),
            (17.80, 0.34),
            (17.90, 0.0),   # Lantern STOWED at 17.817s -> crackle drops instantly!
            (19.68, 0.0),
            (19.82, 0.38),  # Lantern RE-EQUIPPED at 19.717s -> warmth returns!
            (28.80, 0.28),
            (33.85, 0.24),
            (34.35, 0.0),   # Lantern dies
            (total_sec, 0.0),
        ],
    )

    river_env = build_curve(
        total_samples,
        [
            (0.00, 0.56),   # Teaser opens directly on the bridge & river!
            (1.90, 0.56),
            (2.25, 0.0),
            (9.45, 0.0),
            (9.75, 0.52),   # Stage 3 water shader + river timelapse bloom!
            (11.45, 0.48),
            (11.75, 0.12),
            (13.45, 0.0),
            (20.50, 0.0),
            (20.80, 0.66),  # Beat 3: Bridge + waterwheel full river presence!
            (23.05, 0.60),
            (23.40, 0.12),
            (24.50, 0.0),
            (total_sec, 0.0),
        ],
    )

    wind_env = build_curve(
        total_samples,
        [
            (0.00, 0.24),
            (2.10, 0.26),
            (5.50, 0.40),
            (13.50, 0.20),
            (17.75, 0.24),
            (18.05, 0.52),  # Darkness swells with cold night wind while lantern stowed!
            (19.65, 0.52),
            (19.95, 0.24),
            (24.55, 0.32),
            (28.80, 0.36),
            (31.34, 0.10),
            (31.55, 0.36),
            (t_endcard, 0.28),
            (total_sec - 0.10, 0.0),
            (total_sec, 0.0),
        ],
    )

    tension_env = build_curve(
        total_samples,
        [
            (0.00, 0.26),   # Subtle cinematic dread from Frame 0
            (2.10, 0.34),   # Dark atmospheric bed keeps prompt card gripping on phones
            (5.50, 0.36),   # Timelapse stage 1-4 rising pulse
            (11.50, 0.44),  # Stage 4 final builds into gameplay
            (13.50, 0.20),
            (17.85, 0.36),  # Dark swell during lantern stow
            (19.75, 0.20),
            (23.15, 0.28),  # Beat 4 glide: creeping tension ramp!
            (24.55, 0.42),  # Beat 5: House #4 crimson 4/3 twist!
            (28.80, 0.50),  # Beat 6: Porch zoom & door creak dread
            (31.32, 0.58),  # Peak tension right before lightning
            (31.46, 0.06),  # Brief dramatic vacuum right on lightning impact!
            (31.90, 0.30),  # Low hollow dread under "Come inside."
            (33.75, 0.34),
            (t_endcard, 0.24),
            (t_endcard + 1.25, 0.08),
            (total_sec - 0.10, 0.0),
            (total_sec, 0.0),
        ],
    )

    bus_ambience = (
        rain_full * rain_bright_env[:, None]
        + rain_muffled * rain_muffled_env[:, None]
        + campfire_bed * campfire_env[:, None]
        + lantern_bed * lantern_env[:, None]
        + river_bed * river_env[:, None]
        + wind_bed * wind_env[:, None]
        + tension_bed * tension_env[:, None]
    )

    # 3. Foreground Voice Bus (100% Sample-Accurate game/voiceSynth.js stems!)
    bus_voice = np.zeros((total_samples, 2), dtype=np.float64)
    voice_duck_mask = np.zeros(total_samples, dtype=np.float64)

    for vc in voice_cues:
        vid = vc["id"]
        t_sec = float(vc["video_time_ms"]) / 1000.0
        v_stem = load_stem(f"voice_{vid}.wav")

        if vc["preset"] == "whisper":
            # Haunting wide dark-room halo around House #4's whisper while keeping strong center presence
            v_proc = stereo_widen_subtle(v_stem, haas_ms=14.0, side_gain=0.34)
            v_gain = 1.05
            duck_depth = 0.64  # Deeper hush so the eerie whisper owns the room
        else:
            # Crisp radio transmission dead-center with subtle breath of air
            v_proc = butter_filter(v_stem, 100.0, "highpass", order=2)
            v_gain = 0.86
            duck_depth = 0.60

        place_clip(bus_voice, v_proc, t_sec, gain=v_gain, pan=0.0, fade_in_ms=2.0, fade_out_ms=6.0)

        # Build smooth voice ducking envelope spanning this voice line
        s0 = max(0, int(round((t_sec - 0.12) * SR)))
        s1 = min(total_samples, int(round((t_sec + len(v_stem) / SR + 0.16) * SR)))
        if s1 > s0:
            span = s1 - s0
            att = min(int(0.14 * SR), span // 3)
            rel = min(int(0.22 * SR), span // 3)
            env = np.full(span, duck_depth, dtype=np.float64)
            if att > 0:
                env[:att] *= np.linspace(0.0, 1.0, att)
            if rel > 0:
                env[-rel:] *= np.linspace(1.0, 0.0, rel)
            voice_duck_mask[s0:s1] = np.maximum(voice_duck_mask[s0:s1], env)

    # Apply smooth sidechain ducking to ambience bus when voice speaks
    ambience_duck_gain = 1.0 - voice_duck_mask
    bus_ambience *= ambience_duck_gain[:, None]

    # 4. Hybrid SFX Bus (Organic earshot Foley + Pure-Math sfxSynth.js)
    bus_sfx = np.zeros((total_samples, 2), dtype=np.float64)

    # Pre-load one-shot stems
    es_bell = load_stem("es_bell.wav")
    math_bell = load_stem("math_bell.wav")
    es_thunder = load_stem("es_thunder.wav")
    math_thunder = load_stem("math_thunder.wav")
    es_door_creak = load_stem("es_door_creak.wav")
    math_door_creak = load_stem("math_door_creak.wav")
    es_gong = load_stem("es_gong_swell.wav")
    es_sub_drop = load_stem("es_sub_drop.wav")
    math_bass_sting = load_stem("math_bass_sting.wav")
    es_latch = load_stem("es_latch.wav")
    es_flame = load_stem("es_flame_whoosh.wav")
    math_lantern_on = load_stem("math_lantern_on.wav")
    math_lantern_off = load_stem("math_lantern_off.wav")
    math_lantern_die = load_stem("math_lantern_die.wav")
    math_radio_static = load_stem("math_radio_static.wav")

    es_cobble = [align_to_onset(load_stem(f"es_step_cobble_{i}.wav"), pre_ms=8.0) for i in range(1, 5)]
    es_puddle = [align_to_onset(load_stem(f"es_step_puddle_{i}.wav"), pre_ms=10.0) for i in range(1, 5)]
    es_bridge = [align_to_onset(load_stem(f"es_step_bridge_{i}.wav"), pre_ms=8.0) for i in range(1, 5)]
    math_cobble = [load_stem(f"math_step_cobble_{i}.wav") for i in range(4)]
    math_bridge = [load_stem(f"math_step_bridge_{i}.wav") for i in range(4)]

    # Trim lead-in on earshot thunder, latch, and sub_drop so their sharpest hits land on the exact frame!
    es_thunder_aligned = align_to_onset(es_thunder, pre_ms=16.0, threshold_frac=0.35)
    es_sub_drop = align_to_onset(es_sub_drop, pre_ms=14.0, threshold_frac=0.40)
    es_latch = align_to_onset(es_latch, pre_ms=6.0, threshold_frac=0.28)

    step_lr_toggle = 0
    for ev in sfx_cues:
        eid = ev["id"]
        t_sec = float(ev["video_time_ms"]) / 1000.0
        params = ev.get("params") or {}

        if eid == "bell":
            vol = float(params.get("volume", 0.72))
            is_teaser = params.get("context") == "teaser_hook_chime"
            bell_trim = 2.1 if is_teaser else 4.8
            scale = 1.38 if is_teaser else 1.24
            place_clip(bus_sfx, math_bell, t_sec, gain=vol * 0.56 * scale, pan=0.22, trim_sec=bell_trim, fade_out_ms=260)
            place_clip(
                bus_sfx,
                butter_filter(es_bell, 3200.0, "lowpass", order=2),
                t_sec,
                gain=vol * 0.46 * scale,
                pan=0.26,
                trim_sec=bell_trim,
                fade_out_ms=260,
            )

        elif eid == "footstep":
            surf = params.get("surface", "cobble")
            var = int(params.get("variant", 0)) % 4
            is_glide = bool(params.get("glide", False))
            pan = -0.09 if (step_lr_toggle % 2 == 0) else 0.09
            step_lr_toggle += 1
            base_g = 0.30 if is_glide else 0.56

            if surf == "bridge":
                place_clip(bus_sfx, es_bridge[var], t_sec, gain=base_g * 0.64, pan=pan, trim_sec=0.34, fade_out_ms=35)
                place_clip(bus_sfx, math_bridge[var], t_sec, gain=base_g * 0.54, pan=pan, trim_sec=0.26)
            else:
                place_clip(bus_sfx, es_cobble[var], t_sec, gain=base_g * 0.58, pan=pan, trim_sec=0.28, fade_out_ms=30)
                place_clip(bus_sfx, es_puddle[var], t_sec, gain=base_g * 0.28, pan=pan, trim_sec=0.32, fade_out_ms=40)
                place_clip(bus_sfx, math_cobble[var], t_sec, gain=base_g * 0.30, pan=pan, trim_sec=0.25)

        elif eid == "lanternClick":
            equip = params.get("equip", True) is not False
            if equip:
                place_clip(bus_sfx, math_lantern_on, t_sec, gain=0.72, pan=-0.10)
                place_clip(bus_sfx, es_latch, t_sec, gain=0.44, pan=-0.12, trim_sec=0.24)
                place_clip(
                    bus_sfx,
                    butter_filter(es_flame, 2400.0, "lowpass", order=2),
                    t_sec + 0.025,
                    gain=0.38,
                    pan=-0.08,
                    trim_sec=0.45,
                    fade_out_ms=90,
                )
            else:
                place_clip(bus_sfx, math_lantern_off, t_sec, gain=0.74, pan=-0.10)
                place_clip(
                    bus_sfx,
                    butter_filter(es_latch, 2600.0, "lowpass", order=2),
                    t_sec,
                    gain=0.46,
                    pan=-0.12,
                    trim_sec=0.22,
                )

        elif eid == "radioStatic":
            dur = float(params.get("durationSec", 0.35))
            place_clip(bus_sfx, math_radio_static, t_sec, gain=0.52, pan=0.0, trim_sec=dur, fade_out_ms=28)

        elif eid == "doorCreak":
            dur = float(params.get("durationSec", 2.5))
            # Layer authentic recording-learned wooden door hinge creak + eerie stick-slip rusty iron squeal
            place_clip(
                bus_sfx,
                stereo_widen_subtle(es_door_creak, haas_ms=9.0, side_gain=0.22),
                t_sec,
                gain=0.66,
                pan=0.18,
                trim_sec=dur,
                fade_out_ms=110,
            )
            place_clip(
                bus_sfx,
                math_door_creak,
                t_sec,
                gain=0.48,
                pan=0.14,
                trim_sec=dur,
                fade_out_ms=110,
            )

        elif eid == "thunder":
            # Crisp lightning crack right on the white silhouette flash (31.483s),
            # then gracefully tucked back slightly by 31.85s so crimson "Come inside." cuts clearly!
            thunder_mix = np.zeros((int(4.8 * SR), 2), dtype=np.float64)
            place_clip(thunder_mix, es_thunder_aligned, 0.0, gain=0.72, pan=-0.06, trim_sec=4.6, fade_out_ms=350)
            place_clip(thunder_mix, math_thunder, 0.0, gain=0.62, pan=0.08, trim_sec=4.5, fade_out_ms=350)
            # Gentle duck inside thunder tail during "Come inside." (0.36s..1.90s after lightning)
            t_env = build_curve(
                len(thunder_mix),
                [(0.0, 1.0), (0.30, 0.92), (0.50, 0.44), (1.95, 0.48), (2.50, 0.62), (4.80, 0.25)],
            )
            place_clip(bus_sfx, thunder_mix * t_env[:, None], t_sec, gain=0.92, pan=0.0)

        elif eid == "bassSting":
            sting_mix = np.zeros((int(3.5 * SR), 2), dtype=np.float64)
            place_clip(sting_mix, math_bass_sting, 0.0, gain=0.66, pan=0.0)
            place_clip(sting_mix, es_sub_drop, 0.0, gain=0.52, pan=0.0, trim_sec=1.8)
            place_clip(
                sting_mix,
                butter_filter(es_gong, 2400.0, "lowpass", order=2),
                0.02,
                gain=0.32,
                pan=0.12,
                trim_sec=3.2,
                fade_out_ms=420,
            )
            s_env = build_curve(
                len(sting_mix),
                [(0.0, 1.0), (0.34, 0.85), (0.55, 0.36), (1.95, 0.34), (3.50, 0.0)],
            )
            place_clip(bus_sfx, sting_mix * s_env[:, None], t_sec, gain=0.88, pan=0.0)

        elif eid == "lanternDie":
            dur = float(params.get("durationSec", 1.9))
            place_clip(bus_sfx, math_lantern_die, t_sec, gain=0.68, pan=-0.06, trim_sec=dur, fade_out_ms=140)

    # 5. Restrained Editorial Transition & Pacing Bus (Matches Cuts Without Cheesy Arcade Noises)
    bus_trans = np.zeros((total_samples, 2), dtype=np.float64)

    es_whoosh_teaser = load_stem("es_whoosh_teaser.wav")
    es_whoosh_cut = load_stem("es_whoosh_cut.wav")
    es_shutter = load_stem("es_shutter_tick.wav")
    es_cut_sub = load_stem("es_cut_sub.wav")
    es_riser_dark = load_stem("es_riser_dark.wav")
    es_endcard_sting = load_stem("es_endcard_sting.wav")

    # 0.00s Teaser open: immediate cinematic low sub-impact presence (peak right at 0.04s)
    place_clip(
        bus_trans,
        butter_filter(es_cut_sub, 340.0, "lowpass", order=2),
        0.00,
        gain=0.68,
        fade_in_ms=3.0,
        fade_out_ms=40.0,
    )

    # 2.00s Prompt card enter: soft warm air transition peaking right at 2.00s (apex=0.28s)
    place_clip(
        bus_trans,
        butter_filter(es_whoosh_cut, 1800.0, "lowpass", order=2),
        2.00 - 0.28,
        gain=0.40,
        fade_in_ms=15.0,
        fade_out_ms=45.0,
    )

    # 5.50 / 7.50 / 9.50 / 11.50s 4-Stage Real Build Timelapse architectural cues
    timelapse_times = [5.50, 7.50, 9.50, 11.50]
    for idx, tt in enumerate(timelapse_times):
        # Crisp restrained mechanical film shutter tick + solid low architectural thump
        shutter_g = 0.42 + idx * 0.05
        sub_g = 0.44 + idx * 0.06
        place_clip(bus_trans, butter_filter(es_shutter, 4200.0, "lowpass", order=2), tt, gain=shutter_g, pan=(-0.10 + idx * 0.06))
        place_clip(bus_trans, butter_filter(es_cut_sub, 280.0, "lowpass", order=2), tt, gain=sub_g)

    # Stage 2 (7.50s) lantern warmth bloom
    place_clip(
        bus_trans,
        butter_filter(es_flame, 2100.0, "lowpass", order=2),
        7.52,
        gain=0.38,
        pan=-0.10,
        trim_sec=0.55,
        fade_out_ms=120,
    )
    # Stage 3 (9.50s) river & rain shimmer whoosh
    place_clip(
        bus_trans,
        butter_filter(es_whoosh_teaser, 2600.0, "lowpass", order=2),
        9.50 - 0.42,
        gain=0.44,
        fade_out_ms=80,
    )
    # Stage 4 (11.50s) subtle VHF radio teaser flutter building into 13.50s live gameplay
    place_clip(
        bus_trans,
        butter_filter(math_radio_static, 2600.0, "lowpass", order=2),
        11.55,
        gain=0.30,
        trim_sec=0.28,
        fade_out_ms=60,
    )
    place_clip(
        bus_trans,
        butter_filter(es_riser_dark, 2000.0, "lowpass", order=2),
        13.50 - 1.55,
        gain=0.40,
        fade_out_ms=40,
    )

    # 23.15s -> 24.55s Beat 4 glide riser swelling straight into House #4's 4/3 crimson twist!
    place_clip(
        bus_trans,
        butter_filter(es_riser_dark, 2200.0, "lowpass", order=2),
        24.55 - 1.45,
        gain=0.38,
        trim_sec=1.50,
        fade_out_ms=35,
    )
    place_clip(
        bus_trans,
        butter_filter(es_cut_sub, 240.0, "lowpass", order=2),
        24.55,
        gain=0.44,
    )

    # End card (T = 34.50s): dark restrained brand resolution bloom over blurred rain
    place_clip(
        bus_trans,
        butter_filter(es_endcard_sting, 2400.0, "lowpass", order=2),
        t_endcard,
        gain=0.24,
        trim_sec=1.40,
        fade_in_ms=25,
        fade_out_ms=240,
    )

    # 6. Sum All Buses & Master to -14.0 LUFS / <= -1.25 dBTP
    raw_mix = bus_ambience + bus_trans + bus_sfx + bus_voice

    # Master high-pass sub-rumble safety (26 Hz) + gentle stereo bus glue
    clean_mix = butter_filter(raw_mix, 26.0, "highpass", order=2)
    glued = bus_glue_compress(clean_mix, thresh_db=-13.0, ratio=1.80)

    # Smooth micro fade-in (15 ms) & clean tail fade-out over final 1.25s of end card
    fade_in_n = int(0.015 * SR)
    glued[:fade_in_n] *= np.linspace(0.0, 1.0, fade_in_n)[:, None]

    tail_start = int(round(max(t_endcard + 1.05, total_sec - 1.35) * SR))
    tail_len = total_samples - tail_start
    if tail_len > 0:
        t_tail = np.linspace(0.0, 1.0, tail_len)
        tail_curve = np.cos(0.5 * math.pi * t_tail) ** 1.4
        glued[tail_start:] *= tail_curve[:, None]

    # Calibrate iteratively to target integrated loudness (-14.0 LUFS) through true-peak limiter
    target_lufs = -14.0
    ceiling_dbtp = -1.25
    cur = glued.copy()
    for _ in range(3):
        est_lufs = measure_lufs_bs1770(cur, SR)
        gain_db = max(-12.0, min(14.0, target_lufs - est_lufs))
        cur = true_peak_limiter(cur * (10.0 ** (gain_db / 20.0)), ceiling_dbtp=ceiling_dbtp)

    # Final verification metrics
    final_lufs = measure_lufs_bs1770(cur, SR)
    final_tp = measure_true_peak_dbtp(cur)
    peak_sample = float(np.max(np.abs(cur)))
    clipped_samples = int(np.sum(np.abs(cur) >= 0.999))
    rms_l = float(np.sqrt(np.mean(cur[:, 0] ** 2)))
    rms_r = float(np.sqrt(np.mean(cur[:, 1] ** 2)))
    corr = float(
        np.sum(cur[:, 0] * cur[:, 1])
        / max(1e-12, math.sqrt(float(np.sum(cur[:, 0] ** 2) * np.sum(cur[:, 1] ** 2))))
    )

    write_wav_stereo_16(OUTPUT_WAV, cur, SR)

    summary = {
        "output_wav": str(OUTPUT_WAV),
        "sample_rate": SR,
        "channels": 2,
        "total_samples": total_samples,
        "duration_sec": round(total_samples / SR, 4),
        "endcard_start_sec": t_endcard,
        "integrated_lufs_est": round(final_lufs, 2),
        "true_peak_dbtp_est": round(final_tp, 2),
        "peak_sample": round(peak_sample, 4),
        "clipped_samples": clipped_samples,
        "rms_dbfs_left": round(20.0 * math.log10(max(rms_l, 1e-12)), 2),
        "rms_dbfs_right": round(20.0 * math.log10(max(rms_r, 1e-12)), 2),
        "stereo_correlation": round(corr, 4),
        "voice_cues_placed": [
            {"id": v["id"], "video_time_ms": v["video_time_ms"], "duration_ms": v["duration_ms"]}
            for v in voice_cues
        ],
        "sfx_cues_placed": len(sfx_cues),
    }
    SUMMARY_JSON.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2))
    return summary


if __name__ == "__main__":
    build_master_audio()
