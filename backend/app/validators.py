"""Server-side validation for QORVEX export options."""
from typing import Optional

ALLOWED_RESOLUTIONS = {"source", "480", "720", "1080", "1440", "2160"}
ALLOWED_FPS = {"source", "24", "30", "60"}
ALLOWED_CODECS = {"h264", "h265"}
ALLOWED_QUALITY = {"draft", "balanced", "high"}
ALLOWED_AUDIO_MODES = {"preserve", "remove"}


class ValidationError(ValueError):
    pass


def _as_str(value, default=""):
    if value is None:
        return default
    return str(value).strip()


def validate_resolution(value) -> str:
    v = _as_str(value, "source").lower()
    if v not in ALLOWED_RESOLUTIONS:
        raise ValidationError(f"Invalid resolution: {v}")
    return v


def validate_fps(value) -> str:
    v = _as_str(value, "source").lower()
    if v not in ALLOWED_FPS:
        raise ValidationError(f"Invalid fps: {v}")
    return v


def validate_codec(value) -> str:
    v = _as_str(value, "h264").lower()
    if v not in ALLOWED_CODECS:
        raise ValidationError(f"Invalid codec: {v}")
    return v


def validate_quality(value) -> str:
    v = _as_str(value, "balanced").lower()
    if v not in ALLOWED_QUALITY:
        raise ValidationError(f"Invalid quality: {v}")
    return v


def validate_audio_mode(value) -> str:
    v = _as_str(value, "preserve").lower()
    if v not in ALLOWED_AUDIO_MODES:
        raise ValidationError(f"Invalid audio mode: {v}")
    return v


def _num(value, field: str) -> float:
    try:
        return float(_as_str(value, "0"))
    except (TypeError, ValueError):
        raise ValidationError(f"{field} must be a number")


def validate_brightness(value) -> float:
    v = _num(value, "Brightness")
    if v < -30 or v > 30:
        raise ValidationError("Brightness must be between -30 and 30")
    return v


def validate_contrast(value) -> float:
    v = _num(value, "Contrast")
    if v < 50 or v > 150:
        raise ValidationError("Contrast must be between 50 and 150")
    return v


def validate_saturation(value) -> float:
    v = _num(value, "Saturation")
    if v < 0 or v > 180:
        raise ValidationError("Saturation must be between 0 and 180")
    return v


def validate_sharpen(value) -> float:
    v = _num(value, "Sharpen")
    if v < 0 or v > 10:
        raise ValidationError("Sharpen must be between 0 and 10")
    return v


def validate_bitrate(value, field: str, min_kbps: int, max_kbps: int) -> Optional[int]:
    s = _as_str(value, "")
    if s == "" or s == "0":
        return None
    try:
        v = int(s)
    except (TypeError, ValueError):
        raise ValidationError(f"{field} must be an integer")
    if v < min_kbps or v > max_kbps:
        raise ValidationError(f"{field} must be between {min_kbps} and {max_kbps} kbps")
    return v


def validate_bool(value, default: bool = True) -> bool:
    if value is None or value == "":
        return default
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() in ("true", "1", "yes", "on")


def sanitize_filename(name: Optional[str]) -> Optional[str]:
    if not name:
        return None
    out = "".join(ch for ch in name if ch not in '/\\:*?"<>|' and ord(ch) >= 32).strip()
    if not out:
        return None
    if len(out) > 100:
        base = out[:-5] if out.lower().endswith(".mp4") else out
        out = base[:96] + ".mp4" if out.lower().endswith(".mp4") else base[:100]
    return out


def validate_output_filename(value) -> Optional[str]:
    name = sanitize_filename(_as_str(value, ""))
    if name is None:
        return None
    if not name.lower().endswith(".mp4"):
        name += ".mp4"
    return name