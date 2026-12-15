"""Parsing helpers for FFmpeg -progress output."""
from typing import Optional, Tuple


def parse_line(line: str) -> Optional[Tuple[str, str]]:
    if "=" not in line:
        return None
    key, _, value = line.partition("=")
    return key.strip(), value.strip()


def parse_out_time_us(value: str) -> Optional[int]:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def parse_speed(value: str) -> Optional[float]:
    if not value:
        return None
    try:
        return float(value.rstrip("x"))
    except (TypeError, ValueError):
        return None


def compute_percent(out_time_us: Optional[int], duration_seconds: Optional[float]) -> Optional[float]:
    if out_time_us is None or not duration_seconds:
        return None
    if duration_seconds <= 0:
        return None
    total = duration_seconds * 1_000_000.0
    pct = (out_time_us / total) * 100.0
    if pct < 0:
        pct = 0.0
    if pct > 99.9:
        pct = 99.9
    return round(pct, 1)


def compute_eta(elapsed_seconds: Optional[float], percent: Optional[float]) -> Optional[float]:
    """Return estimated seconds remaining, or None if unreliable."""
    if elapsed_seconds is None or percent is None:
        return None
    if percent < 1.0:
        return None
    remaining = elapsed_seconds * (100.0 - percent) / percent
    if remaining <= 0:
        return None
    if remaining > 3600 * 12:
        return None
    return round(remaining, 1)