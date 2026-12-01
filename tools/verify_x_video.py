#!/usr/bin/env python3
"""
Step 4 Verification Harness for "THE FOURTH WINDOW" 16:9 X Demo Video.

Verifies:
  1. ffprobe stream & container compliance:
       - 1920x1080, 60 fps, H.264 (yuv420p)
       - AAC stereo 48000 Hz
       - Duration in [32.0, 38.0] sec
       - MP4 +faststart (moov atom precedes mdat atom)
  2. Extracts 8 full-res/crop verification PNGs into capture/video_verify/:
       - 01_frame0_badge_teaser.png     (exact Frame 0)
       - 02_prompt_card.png             (prompt card mid)
       - 03_timelapse.png               (4-stage build timelapse mid)
       - 04_bridge_water_reflection.png (60 fps gameplay bridge + waterwheel + reflections)
       - 05_house4_twist.png            (House #4 backlit silhouette + crimson whisper + 4/3)
       - 06_callout_pre_endcard.png     (right before T: callout + badge still active)
       - 07_final_endcard.png           (T + 2.20s: badge off, blurred backdrop, masked caret, referral code)
       - 07b_endcard_code_crop.png      (2x zoomed tight crop around referral code & copy button)
  3. Runs earshot measure + earshot timeline on the final muxed MP4 and saves JSON reports.
  4. Writes capture/video_verify/video_verify_report.json.
"""

from __future__ import annotations

import argparse
import json
import shutil
import struct
import subprocess
import sys
from fractions import Fraction
from pathlib import Path
from typing import Any

from PIL import Image, ImageChops, ImageStat

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_VIDEO = REPO_ROOT / "video" / "the_fourth_window_x_demo.mp4"
DEFAULT_MANIFEST = REPO_ROOT / "video" / "edit_manifest.json"
DEFAULT_ACCOUNT_META = REPO_ROOT / "video" / "assets" / "account_meta.json"
VERIFY_DIR = REPO_ROOT / "capture" / "video_verify"


def run_cmd(cmd: list[str], timeout: int = 180) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
    )


def inspect_mp4_atoms(mp4_path: Path) -> dict[str, Any]:
    """Scan top-level MP4 boxes to confirm +faststart (moov before mdat)."""
    atoms: list[dict[str, Any]] = []
    size_total = mp4_path.stat().st_size
    with mp4_path.open("rb") as fh:
        pos = 0
        while pos + 8 <= size_total:
            fh.seek(pos)
            header = fh.read(8)
            if len(header) < 8:
                break
            box_size, box_type_b = struct.unpack(">I4s", header)
            box_type = box_type_b.decode("ascii", errors="replace")
            if box_size == 1:
                ext = fh.read(8)
                if len(ext) < 8:
                    break
                box_size = struct.unpack(">Q", ext)[0]
            elif box_size == 0:
                box_size = size_total - pos
            atoms.append({"type": box_type, "offset": pos, "size": box_size})
            if box_size < 8:
                break
            pos += box_size

    moov_offset = next((a["offset"] for a in atoms if a["type"] == "moov"), None)
    mdat_offset = next((a["offset"] for a in atoms if a["type"] == "mdat"), None)
    faststart = (
        moov_offset is not None
        and mdat_offset is not None
        and moov_offset < mdat_offset
    )
    return {
        "faststart_moov_before_mdat": faststart,
        "moov_offset": moov_offset,
        "mdat_offset": mdat_offset,
        "top_level_atoms": atoms,
    }


def probe_video(mp4_path: Path) -> dict[str, Any]:
    proc = run_cmd(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_format",
            "-show_streams",
            "-print_format",
            "json",
            str(mp4_path),
        ],
        timeout=30,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"ffprobe failed: {proc.stderr.strip()}")
    data = json.loads(proc.stdout)
    streams = data.get("streams", [])
    v_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    a_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)
    fmt = data.get("format", {})

    def parse_fps(val: str | None) -> float | None:
        if not val or val == "0/0":
            return None
        try:
            return round(float(Fraction(val)), 4)
        except Exception:
            return None

    duration = float(fmt.get("duration") or 0.0)
    size_bytes = int(fmt.get("size") or mp4_path.stat().st_size)

    return {
        "duration_sec": round(duration, 4),
        "size_bytes": size_bytes,
        "size_mb": round(size_bytes / (1024 * 1024), 3),
        "bit_rate_kbps": round(float(fmt.get("bit_rate") or 0) / 1000.0, 1),
        "video": (
            {
                "codec_name": v_stream.get("codec_name"),
                "profile": v_stream.get("profile"),
                "width": v_stream.get("width"),
                "height": v_stream.get("height"),
                "pix_fmt": v_stream.get("pix_fmt"),
                "avg_frame_rate": v_stream.get("avg_frame_rate"),
                "r_frame_rate": v_stream.get("r_frame_rate"),
                "fps": parse_fps(v_stream.get("avg_frame_rate"))
                or parse_fps(v_stream.get("r_frame_rate")),
                "nb_frames": v_stream.get("nb_frames"),
                "duration": v_stream.get("duration"),
            }
            if v_stream
            else None
        ),
        "audio": (
            {
                "codec_name": a_stream.get("codec_name"),
                "channels": a_stream.get("channels"),
                "channel_layout": a_stream.get("channel_layout"),
                "sample_rate": a_stream.get("sample_rate"),
                "bit_rate_kbps": round(float(a_stream.get("bit_rate") or 0) / 1000.0, 1),
                "duration": a_stream.get("duration"),
            }
            if a_stream
            else None
        ),
    }


def extract_frame(mp4_path: Path, time_sec: float | None, out_path: Path, exact_frame0: bool = False) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if exact_frame0:
        cmd = [
            "ffmpeg",
            "-y",
            "-v",
            "error",
            "-i",
            str(mp4_path),
            "-vf",
            "select=eq(n\\,0)",
            "-frames:v",
            "1",
            str(out_path),
        ]
    else:
        t = max(0.0, float(time_sec or 0.0))
        cmd = [
            "ffmpeg",
            "-y",
            "-v",
            "error",
            "-ss",
            f"{t:.4f}",
            "-i",
            str(mp4_path),
            "-frames:v",
            "1",
            str(out_path),
        ]
    proc = run_cmd(cmd, timeout=60)
    if proc.returncode != 0 or not out_path.exists():
        raise RuntimeError(f"ffmpeg frame extract failed for {out_path.name}: {proc.stderr.strip()}")


def analyze_png(path: Path) -> dict[str, Any]:
    with Image.open(path) as img:
        rgb = img.convert("RGB")
        w, h = rgb.size
        gray = rgb.convert("L")
        stat_l = ImageStat.Stat(gray)
        stat_rgb = ImageStat.Stat(rgb)
        # Exact press-pack makefun-badge-16x9.png bbox: x=[96..426], y=[96..224] (330x128).
        badge_crop = rgb.crop((96, 96, 426, 224))
        badge_l = ImageStat.Stat(badge_crop.convert("L"))
        return {
            "path": str(path),
            "width": w,
            "height": h,
            "mean_rgb": [round(float(v), 2) for v in stat_rgb.mean],
            "mean_luma": round(float(stat_l.mean[0]), 2),
            "std_luma": round(float(stat_l.stddev[0]), 2),
            "top_left_badge_luma": round(float(badge_l.mean[0]), 2),
            "top_left_badge_std": round(float(badge_l.stddev[0]), 2),
            "is_blank": float(stat_l.stddev[0]) < 2.0 or float(stat_l.mean[0]) < 1.0,
        }


def resolve_sample_times(
    duration: float, manifest: dict[str, Any] | None
) -> dict[str, float]:
    """Derive exact frame timestamps from edit_manifest.json with sensible defaults."""
    t_endcard = 34.50
    prompt_t = 3.75
    timelapse_t = 8.50
    bridge_t = 21.80
    twist_t = 32.80
    callout_t = 34.05

    if isinstance(manifest, dict):
        vid_blk = manifest.get("video") if isinstance(manifest.get("video"), dict) else {}
        if isinstance(vid_blk.get("endcard_start_sec"), (int, float)):
            t_endcard = float(vid_blk["endcard_start_sec"])

        vt_blk = manifest.get("verification_timestamps_sec")
        if isinstance(vt_blk, dict):
            if isinstance(vt_blk.get("02_prompt_card"), (int, float)):
                prompt_t = float(vt_blk["02_prompt_card"])
            if isinstance(vt_blk.get("03_timelapse"), (int, float)):
                timelapse_t = float(vt_blk["03_timelapse"])
            if isinstance(vt_blk.get("04_bridge_water_reflection"), (int, float)):
                bridge_t = float(vt_blk["04_bridge_water_reflection"])
            if isinstance(vt_blk.get("05_house4_twist"), (int, float)):
                twist_t = float(vt_blk["05_house4_twist"])
            if isinstance(vt_blk.get("06_callout_pre_endcard"), (int, float)):
                callout_t = float(vt_blk["06_callout_pre_endcard"])
            if isinstance(vt_blk.get("07_final_endcard"), (int, float)):
                final_endcard_override = float(vt_blk["07_final_endcard"])
            else:
                final_endcard_override = None
        else:
            final_endcard_override = None
    else:
        final_endcard_override = None

    final_endcard_t = (
        min(final_endcard_override, max(0.0, duration - 0.12))
        if final_endcard_override is not None
        else min(max(t_endcard + 2.20, t_endcard + 1.65), max(0.0, duration - 0.12))
    )
    return {
        "T_endcard_start": round(t_endcard, 3),
        "02_prompt_card": round(min(prompt_t, duration - 0.2), 3),
        "03_timelapse": round(min(timelapse_t, duration - 0.2), 3),
        "04_bridge_water_reflection": round(min(bridge_t, duration - 0.2), 3),
        "05_house4_twist": round(min(twist_t, duration - 0.2), 3),
        "06_callout_pre_endcard": round(min(callout_t, t_endcard - 0.12), 3),
        "07_final_endcard": round(final_endcard_t, 3),
    }


def make_endcard_crop(
    endcard_png: Path, crop_out: Path, account_meta: dict[str, Any] | None
) -> dict[str, Any]:
    """Create a crisp 2x zoomed crop around the referral box (x=432, y=733) & copy button (x=1393)."""
    x0, y0, x1, y1 = 380, 650, 1600, 825
    with Image.open(endcard_png) as img:
        crop = img.crop((x0, y0, x1, y1))
        zoomed = crop.resize((crop.width * 2, crop.height * 2), Image.Resampling.LANCZOS)
        zoomed.save(crop_out)
    return {"box": [x0, y0, x1, y1], "zoomed_size": [zoomed.width, zoomed.height], "path": str(crop_out)}


def extract_earshot_metrics(m_obj: Any) -> dict[str, Any]:
    if isinstance(m_obj, list) and m_obj:
        m_obj = m_obj[0]
    if isinstance(m_obj, dict) and isinstance(m_obj.get("files"), list) and m_obj["files"]:
        m_obj = m_obj["files"][0]
    if not isinstance(m_obj, dict):
        return {}
    loud = m_obj.get("loudness") if isinstance(m_obj.get("loudness"), dict) else m_obj
    stereo = m_obj.get("stereo") if isinstance(m_obj.get("stereo"), dict) else m_obj
    out: dict[str, Any] = {}
    for target, keys, src in (
        ("integrated_lufs", ("integrated_lufs", "lufs_i", "lufs", "integrated"), loud),
        ("true_peak_dbtp", ("true_peak_dbtp", "dbtp", "true_peak_db", "true_peak"), loud),
        ("lra_lu", ("lra_lu", "lra", "loudness_range"), loud),
        ("peak_dbfs", ("peak_dbfs", "peak_db", "sample_peak_dbfs"), m_obj),
        ("clipped_samples", ("clipped_samples", "clipped"), m_obj),
        ("duration_s", ("duration_s", "duration", "dur"), m_obj),
        ("correlation", ("correlation", "stereo_correlation"), stereo),
    ):
        for k in keys:
            if isinstance(src.get(k), (int, float)):
                out[target] = float(src[k])
                break
            if isinstance(m_obj.get(k), (int, float)):
                out[target] = float(m_obj[k])
                break
    return out


def run_earshot_audits(
    mp4_path: Path, out_dir: Path, manifest: dict[str, Any] | None
) -> dict[str, Any]:
    measure_out = out_dir / "earshot_measure.json"
    timeline_out = out_dir / "earshot_timeline.json"
    decoded_wav = out_dir / "_muxed_audio_audit.wav"

    # Decode the actual muxed AAC audio track from the final MP4 to 48 kHz stereo PCM WAV
    # so earshot measures the exact post-AAC-encode audio users hear on X.
    dec_proc = run_cmd(
        [
            "ffmpeg",
            "-y",
            "-v",
            "error",
            "-i",
            str(mp4_path),
            "-vn",
            "-acodec",
            "pcm_s16le",
            "-ar",
            "48000",
            "-ac",
            "2",
            str(decoded_wav),
        ],
        timeout=60,
    )
    audit_target = decoded_wav if (dec_proc.returncode == 0 and decoded_wav.exists()) else mp4_path

    try:
        res_m = run_cmd(
            ["earshot", "measure", "--json", "--out", str(measure_out), str(audit_target)],
            timeout=120,
        )
        measure_data: Any = None
        if measure_out.exists():
            measure_data = json.loads(measure_out.read_text(encoding="utf-8"))
        elif res_m.returncode == 0 and res_m.stdout.strip():
            measure_data = json.loads(res_m.stdout)

        metrics = extract_earshot_metrics(measure_data)

        # Per-section loudness & peak verification on the final muxed MP4 audio.
        section_windows = [
            ("teaser", 0.0, 2.0),
            ("prompt_card", 2.0, 5.5),
            ("timelapse", 5.5, 13.5),
            ("intro_radio", 13.5, 17.65),
            ("lantern_bridge", 17.65, 23.15),
            ("house4_warning", 24.55, 28.8),
            ("house4_climax", 28.8, 34.5),
            ("endcard_tail", 34.5, 37.0),
        ]
        section_metrics: dict[str, Any] = {}
        for sec_name, s0, s1 in section_windows:
            sr = run_cmd(
                [
                    "earshot",
                    "measure",
                    "--light",
                    "--json",
                    "--start",
                    f"{s0:.2f}",
                    "--end",
                    f"{s1:.2f}",
                    str(audit_target),
                ],
                timeout=30,
            )
            if sr.returncode == 0 and sr.stdout.strip():
                try:
                    sm = extract_earshot_metrics(json.loads(sr.stdout))
                    section_metrics[sec_name] = sm
                except Exception:
                    pass

        # Run earshot sfx check on the final muxed audio.
        sfx_check = run_cmd(["earshot", "sfx", "check", str(audit_target)], timeout=30)

        # Attempt earshot timeline (--detail low); gracefully record if [listen] extra is unavailable.
        tl_cmd = [
            "earshot",
            "timeline",
            "--detail",
            "low",
            "--json",
            "--out",
            str(timeline_out),
            str(mp4_path),
        ]
        res_t = run_cmd(tl_cmd, timeout=120)
        timeline_ok = res_t.returncode == 0 and timeline_out.exists()
        timeline_summary: dict[str, Any] = {
            "ok": timeline_ok,
            "path": str(timeline_out) if timeline_out.exists() else None,
        }
        if timeline_out.exists():
            try:
                tl_json = json.loads(timeline_out.read_text(encoding="utf-8"))
                if isinstance(tl_json, dict):
                    timeline_summary["keys"] = sorted(list(tl_json.keys()))
                    timeline_summary["event_count"] = len(tl_json.get("events") or [])
                    timeline_summary["section_count"] = len(tl_json.get("sections") or [])
            except Exception as exc:
                timeline_summary["parse_error"] = str(exc)

        return {
            "measure_returncode": res_m.returncode,
            "measure_stderr": res_m.stderr.strip()[:500] if res_m.returncode != 0 else "",
            "measure_path": str(measure_out),
            "integrated_lufs": metrics.get("integrated_lufs"),
            "true_peak_dbtp": metrics.get("true_peak_dbtp"),
            "lra_lu": metrics.get("lra_lu"),
            "peak_dbfs": metrics.get("peak_dbfs"),
            "clipped_samples": metrics.get("clipped_samples"),
            "correlation": metrics.get("correlation"),
            "audio_duration_s": metrics.get("duration_s"),
            "sections": section_metrics,
            "sfx_check_returncode": sfx_check.returncode,
            "sfx_check_output": (sfx_check.stdout.strip() or sfx_check.stderr.strip())[:300],
            "timeline_returncode": res_t.returncode,
            "timeline_stderr": res_t.stderr.strip()[:400] if res_t.returncode != 0 else "",
            "timeline": timeline_summary,
        }
    finally:
        if decoded_wav.exists():
            try:
                decoded_wav.unlink()
            except Exception:
                pass


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify final 16:9 X video for THE FOURTH WINDOW")
    parser.add_argument("--video", default=str(DEFAULT_VIDEO), help="Path to final MP4")
    parser.add_argument("--manifest", default=str(DEFAULT_MANIFEST), help="Path to edit_manifest.json")
    parser.add_argument("--account-meta", default=str(DEFAULT_ACCOUNT_META), help="Path to account_meta.json")
    parser.add_argument("--out-dir", default=str(VERIFY_DIR), help="Directory for extracted frames & report")
    parser.add_argument("--copy-to", default=None, help="Optional artifact directory to copy extracted PNGs into")
    parser.add_argument("--skip-earshot-timeline", action="store_true", help="Skip earshot timeline model step")
    args = parser.parse_args()

    mp4_path = Path(args.video)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    copy_to = Path(args.copy_to) if args.copy_to else None

    if not mp4_path.exists():
        print(json.dumps({"passed": False, "error": f"Video not found: {mp4_path}"}, indent=2))
        return 1

    manifest = (
        json.loads(Path(args.manifest).read_text(encoding="utf-8"))
        if Path(args.manifest).exists()
        else None
    )
    account_meta = (
        json.loads(Path(args.account_meta).read_text(encoding="utf-8"))
        if Path(args.account_meta).exists()
        else None
    )

    probe = probe_video(mp4_path)
    atoms = inspect_mp4_atoms(mp4_path)
    times = resolve_sample_times(probe["duration_sec"], manifest)

    frame_specs = [
        ("01_frame0_badge_teaser", 0.0, True),
        ("02_prompt_card", times["02_prompt_card"], False),
        ("03_timelapse", times["03_timelapse"], False),
        ("04_bridge_water_reflection", times["04_bridge_water_reflection"], False),
        ("05_house4_twist", times["05_house4_twist"], False),
        ("06_callout_pre_endcard", times["06_callout_pre_endcard"], False),
        ("07_final_endcard", times["07_final_endcard"], False),
    ]

    frames_report: dict[str, Any] = {}
    copied: dict[str, str] = {}
    for key, t_sec, is_f0 in frame_specs:
        out_png = out_dir / f"{key}.png"
        extract_frame(mp4_path, t_sec, out_png, exact_frame0=is_f0)
        stats = analyze_png(out_png)
        stats["sample_time_sec"] = t_sec
        frames_report[key] = stats
        if copy_to:
            copy_to.mkdir(parents=True, exist_ok=True)
            dst = copy_to / out_png.name
            shutil.copy2(out_png, dst)
            copied[key] = str(dst)

    # Tight 2x zoomed endcard referral box crop.
    crop_path = out_dir / "07b_endcard_code_crop.png"
    crop_info = make_endcard_crop(out_dir / "07_final_endcard.png", crop_path, account_meta)
    if copy_to:
        dst = copy_to / crop_path.name
        shutil.copy2(crop_path, dst)
        copied["07b_endcard_code_crop"] = str(dst)

    # Exact makefun-badge-16x9.png region pixel diff between pre-endcard (badge ON) and final endcard (badge OFF).
    with Image.open(out_dir / "06_callout_pre_endcard.png") as i_pre, Image.open(
        out_dir / "07_final_endcard.png"
    ) as i_end:
        b_pre = i_pre.convert("RGB").crop((96, 96, 426, 224))
        b_end = i_end.convert("RGB").crop((96, 96, 426, 224))
        badge_region_diff = round(float(ImageStat.Stat(ImageChops.difference(b_pre, b_end).convert("L")).mean[0]), 2)

    earshot_audit = run_earshot_audits(mp4_path, out_dir, manifest)

    # Evaluate strict pass/fail gates.
    issues: list[str] = []
    warnings: list[str] = []

    v = probe.get("video") or {}
    a = probe.get("audio") or {}
    if v.get("codec_name") != "h264":
        issues.append(f"Expected video codec h264, got {v.get('codec_name')}")
    if v.get("width") != 1920 or v.get("height") != 1080:
        issues.append(f"Expected 1920x1080, got {v.get('width')}x{v.get('height')}")
    if v.get("pix_fmt") != "yuv420p":
        issues.append(f"Expected pix_fmt yuv420p, got {v.get('pix_fmt')}")
    fps = v.get("fps")
    if fps is None or abs(fps - 60.0) > 0.1:
        issues.append(f"Expected 60 fps, got {fps}")
    if a.get("codec_name") != "aac":
        issues.append(f"Expected audio codec aac, got {a.get('codec_name')}")
    if a.get("channels") != 2:
        issues.append(f"Expected stereo audio (2 ch), got {a.get('channels')}")
    if str(a.get("sample_rate")) != "48000":
        issues.append(f"Expected 48000 Hz audio, got {a.get('sample_rate')}")
    dur = probe["duration_sec"]
    if not (32.0 <= dur <= 38.5):
        issues.append(f"Expected duration in 32-38s range, got {dur}s")
    if not atoms["faststart_moov_before_mdat"]:
        issues.append("MP4 is not +faststart (moov atom must precede mdat)")

    for key, fstat in frames_report.items():
        if fstat["is_blank"]:
            issues.append(f"Extracted frame {key} appears blank")
        if fstat["width"] != 1920 or fstat["height"] != 1080:
            issues.append(f"Extracted frame {key} has unexpected dimensions {fstat['width']}x{fstat['height']}")

    if earshot_audit["measure_returncode"] != 0:
        issues.append(f"earshot measure failed: {earshot_audit['measure_stderr']}")
    dbtp = earshot_audit["true_peak_dbtp"]
    lufs = earshot_audit["integrated_lufs"]
    if dbtp is not None:
        if dbtp > -0.3:
            issues.append(f"Audio true peak {dbtp:.2f} dBTP risks clipping (> -0.3 dBTP)")
        elif dbtp > -1.0:
            warnings.append(f"Audio true peak {dbtp:.2f} dBTP slightly above -1.0 dBTP target")
    if lufs is not None:
        if lufs < -21.0 or lufs > -10.0:
            issues.append(f"Audio loudness {lufs:.2f} LUFS out of target range [-21, -10]")
    if earshot_audit["timeline_returncode"] != 0:
        warnings.append(f"earshot timeline returned code {earshot_audit['timeline_returncode']}: {earshot_audit['timeline_stderr']}")

    report = {
        "passed": len(issues) == 0,
        "issues": issues,
        "warnings": warnings,
        "video_path": str(mp4_path),
        "expected_referral_code": (account_meta or {}).get("referralCode"),
        "expected_play_code": (account_meta or {}).get("playCode"),
        "probe": probe,
        "atoms": atoms,
        "sample_times": times,
        "badge_region_diff_pre_vs_endcard": badge_region_diff,
        "frames": frames_report,
        "endcard_crop": crop_info,
        "copied_artifacts": copied,
        "earshot": earshot_audit,
    }
    report_path = out_dir / "video_verify_report.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
