"""Predefined and custom theme definitions for Link Hub & QR Generator."""

import re
from typing import Dict

HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")

PREDEFINED_THEMES: Dict[str, Dict[str, str]] = {
    "rose": {
        "name": "City Heart Rose",
        "bg_start": "#fff8f5",
        "bg_end": "#f4dce3",
        "card_bg": "#ffffff",
        "accent": "#8f1738",
        "text": "#321b24",
        "muted": "#7c616b",
    },
    "indigo": {
        "name": "Royal Indigo",
        "bg_start": "#f5f7ff",
        "bg_end": "#dfe6ff",
        "card_bg": "#ffffff",
        "accent": "#3730a3",
        "text": "#1e1b4b",
        "muted": "#5b5882",
    },
    "emerald": {
        "name": "Emerald Forest",
        "bg_start": "#f2fbf7",
        "bg_end": "#d4f0e2",
        "card_bg": "#ffffff",
        "accent": "#0f766e",
        "text": "#132a24",
        "muted": "#4b6b62",
    },
    "saffron": {
        "name": "Sunset Saffron",
        "bg_start": "#fff8f0",
        "bg_end": "#fde1c8",
        "card_bg": "#ffffff",
        "accent": "#c2410c",
        "text": "#3b1f14",
        "muted": "#7c5a4b",
    },
    "midnight": {
        "name": "Midnight Gold",
        "bg_start": "#141218",
        "bg_end": "#271f2e",
        "card_bg": "#1f1b26",
        "accent": "#d4a017",
        "text": "#f8f4ec",
        "muted": "#b8aebf",
    },
}

DEFAULT_THEME_KEY = "rose"


def sanitize_hex(value: str, fallback: str) -> str:
    val = (value or "").strip()
    return val.lower() if HEX_COLOR_RE.match(val) else fallback


def shift_hex(hex_color: str, factor: float) -> str:
    """Lighten (factor > 0) or darken (factor < 0) a #rrggbb color."""
    c = sanitize_hex(hex_color, "#8f1738").lstrip("#")
    r, g, b = int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)
    if factor >= 0:
        r = round(r + (255 - r) * factor)
        g = round(g + (255 - g) * factor)
        b = round(b + (255 - b) * factor)
    else:
        scale = 1.0 + factor
        r = round(r * scale)
        g = round(g * scale)
        b = round(b * scale)
    return f"#{max(0, min(255, r)):02x}{max(0, min(255, g)):02x}{max(0, min(255, b)):02x}"


def is_dark_hex(hex_color: str) -> bool:
    c = sanitize_hex(hex_color, "#ffffff").lstrip("#")
    r, g, b = int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)
    luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
    return luminance < 0.5


def resolve_theme(preset: str, custom: Dict[str, str]) -> Dict[str, str]:
    """Return a complete resolved theme dictionary for CSS custom properties."""
    if preset in PREDEFINED_THEMES:
        base = dict(PREDEFINED_THEMES[preset])
        base["preset"] = preset
    else:
        defaults = PREDEFINED_THEMES[DEFAULT_THEME_KEY]
        bg_start = sanitize_hex(custom.get("bg_start", ""), defaults["bg_start"])
        bg_end = sanitize_hex(custom.get("bg_end", ""), shift_hex(bg_start, -0.08))
        card_bg = sanitize_hex(custom.get("card_bg", ""), defaults["card_bg"])
        accent = sanitize_hex(custom.get("accent", ""), defaults["accent"])
        text = sanitize_hex(custom.get("text", ""), defaults["text"])
        muted = shift_hex(text, -0.22 if is_dark_hex(card_bg) else 0.32)
        base = {
            "name": "Custom Theme",
            "preset": "custom",
            "bg_start": bg_start,
            "bg_end": bg_end,
            "card_bg": card_bg,
            "accent": accent,
            "text": text,
            "muted": muted,
        }

    base["accent_dark"] = shift_hex(base["accent"], -0.2)
    base["accent_light"] = shift_hex(base["accent"], 0.18)
    base["is_dark"] = "1" if is_dark_hex(base["card_bg"]) else "0"
    return base
