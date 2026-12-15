"""Runtime detection of FFmpeg encoders. Cached once per process."""
import logging
import shutil
import subprocess

logger = logging.getLogger("qorvex.encoders")

_cached = None


def detect_encoders() -> dict:
    global _cached
    if _cached is not None:
        return _cached

    encoders = {"h264": False, "h265": False, "aac": False}

    if not shutil.which("ffmpeg"):
        _cached = encoders
        return encoders

    try:
        result = subprocess.run(
            ["ffmpeg", "-hide_banner", "-encoders"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        output = (result.stdout or "") + (result.stderr or "")
        encoders["h264"] = "libx264" in output
        encoders["h265"] = "libx265" in output
        encoders["aac"] = " aac " in output or "libfdk_aac" in output
    except Exception as exc:
        logger.warning("Encoder detection failed: %s", exc)

    _cached = encoders
    logger.info("Detected encoders: %s", encoders)
    return encoders


def get_encoder_capabilities() -> dict:
    enc = detect_encoders()
    return {
        "h264": {"available": enc["h264"], "encoder": "libx264"},
        "h265": {"available": enc["h265"], "encoder": "libx265"},
        "aac": {"available": enc["aac"], "encoder": "aac"},
    }