/**
 * Predefined and custom theme helpers shared by Builder and Public Landing Page.
 */
(function (global) {
  "use strict";

  const HEX_RE = /^#[0-9a-fA-F]{6}$/;

  const PREDEFINED_THEMES = {
    rose: {
      name: "City Heart Rose",
      bg_start: "#fff8f5",
      bg_end: "#f4dce3",
      card_bg: "#ffffff",
      accent: "#8f1738",
      text: "#321b24",
      muted: "#7c616b",
    },
    indigo: {
      name: "Royal Indigo",
      bg_start: "#f5f7ff",
      bg_end: "#dfe6ff",
      card_bg: "#ffffff",
      accent: "#3730a3",
      text: "#1e1b4b",
      muted: "#5b5882",
    },
    emerald: {
      name: "Emerald Forest",
      bg_start: "#f2fbf7",
      bg_end: "#d4f0e2",
      card_bg: "#ffffff",
      accent: "#0f766e",
      text: "#132a24",
      muted: "#4b6b62",
    },
    saffron: {
      name: "Sunset Saffron",
      bg_start: "#fff8f0",
      bg_end: "#fde1c8",
      card_bg: "#ffffff",
      accent: "#c2410c",
      text: "#3b1f14",
      muted: "#7c5a4b",
    },
    midnight: {
      name: "Midnight Gold",
      bg_start: "#141218",
      bg_end: "#271f2e",
      card_bg: "#1f1b26",
      accent: "#d4a017",
      text: "#f8f4ec",
      muted: "#b8aebf",
    },
  };

  function sanitizeHex(val, fallback) {
    const clean = String(val || "").trim();
    return HEX_RE.test(clean) ? clean.toLowerCase() : fallback;
  }

  function shiftHex(hex, factor) {
    const clean = sanitizeHex(hex, "#8f1738").slice(1);
    let r = parseInt(clean.slice(0, 2), 16);
    let g = parseInt(clean.slice(2, 4), 16);
    let b = parseInt(clean.slice(4, 6), 16);
    if (factor >= 0) {
      r = Math.round(r + (255 - r) * factor);
      g = Math.round(g + (255 - g) * factor);
      b = Math.round(b + (255 - b) * factor);
    } else {
      const s = 1 + factor;
      r = Math.round(r * s);
      g = Math.round(g * s);
      b = Math.round(b * s);
    }
    const h = (n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
    return "#" + h(r) + h(g) + h(b);
  }

  function isDarkHex(hex) {
    const clean = sanitizeHex(hex, "#ffffff").slice(1);
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.5;
  }

  function resolveTheme(preset, custom) {
    if (preset && PREDEFINED_THEMES[preset]) {
      return Object.assign({ preset }, PREDEFINED_THEMES[preset]);
    }
    const def = PREDEFINED_THEMES.rose;
    const cfg = custom || {};
    const bgStart = sanitizeHex(cfg.bg_start, def.bg_start);
    const bgEnd = sanitizeHex(cfg.bg_end, shiftHex(bgStart, -0.09));
    const cardBg = sanitizeHex(cfg.card_bg, def.card_bg);
    const accent = sanitizeHex(cfg.accent, def.accent);
    const text = sanitizeHex(cfg.text, def.text);
    const muted = shiftHex(text, isDarkHex(cardBg) ? -0.22 : 0.32);
    return {
      preset: "custom",
      name: "Custom Theme",
      bg_start: bgStart,
      bg_end: bgEnd,
      card_bg: cardBg,
      accent,
      text,
      muted,
    };
  }

  function applyTheme(theme) {
    const root = document.documentElement.style;
    root.setProperty("--bg-top", theme.bg_start);
    root.setProperty("--bg-mid", theme.bg_start);
    root.setProperty("--bg-end", theme.bg_end);
    root.setProperty("--card-bg", theme.card_bg);
    root.setProperty("--accent", theme.accent);
    root.setProperty("--accent-dark", shiftHex(theme.accent, -0.2));
    root.setProperty("--accent-light", shiftHex(theme.accent, 0.18));
    root.setProperty("--ink", theme.text);
    root.setProperty("--muted", theme.muted);
    document.body.classList.toggle("is-dark", isDarkHex(theme.card_bg));
  }

  global.ThemeEngine = {
    PREDEFINED_THEMES,
    shiftHex,
    isDarkHex,
    resolveTheme,
    applyTheme,
  };
})(window);
