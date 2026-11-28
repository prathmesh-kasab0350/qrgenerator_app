"""HTML template rendering for the Builder Landing Page and Public Link Pages."""

import html
import json
from typing import Any, Dict, List, Tuple
from urllib.parse import urlparse

from themes import DEFAULT_THEME_KEY, PREDEFINED_THEMES, resolve_theme

FONT_LINK_TAG = (
    '<link rel="preconnect" href="https://fonts.googleapis.com">\n'
    '  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n'
    '  <link href="https://fonts.googleapis.com/css2?family=Anek+Devanagari:wght@400;600;700;800&display=swap" rel="stylesheet">'
)


def _detect_link_visual(label: str, url: str) -> Tuple[str, str, str]:
    """Return (css_theme_class, icon_char, helper_caption) for a saved link."""
    haystack = f"{label} {url}".lower()
    host = urlparse(url).netloc.replace("www.", "")

    if "instagram" in haystack:
        return "theme-instagram", "◎", "Follow & stay updated"
    if "review" in haystack or "google" in haystack or "g.page" in haystack:
        return "theme-review", "★", "Share your feedback"
    if "whatsapp" in haystack or "wa.me" in haystack:
        return "theme-whatsapp", "✉", "Chat with us on WhatsApp"
    if "facebook" in haystack or "fb.com" in haystack:
        return "theme-facebook", "f", "Connect on Facebook"
    if "youtube" in haystack or "youtu.be" in haystack:
        return "theme-youtube", "▶", "Watch on YouTube"
    if "maps" in haystack or "goo.gl/maps" in haystack:
        return "theme-maps", "⌖", "Get directions"
    return "theme-default", "↗", host or "Open link"


def _theme_style_block(theme: Dict[str, str]) -> str:
    return (
        "<style>:root{"
        f"--bg-top:{theme['bg_start']};"
        f"--bg-mid:{theme['bg_start']};"
        f"--bg-end:{theme['bg_end']};"
        f"--card-bg:{theme['card_bg']};"
        f"--accent:{theme['accent']};"
        f"--accent-dark:{theme['accent_dark']};"
        f"--accent-light:{theme['accent_light']};"
        f"--ink:{theme['text']};"
        f"--muted:{theme['muted']};"
        "}</style>"
    )


def render_builder_page(recent_pages: List[Dict[str, Any]]) -> str:
    """Render the main landing page (logo upload, themes, 5 link inputs)."""
    placeholders = [
        ("Google Review", "https://www.google.com/... (Required)"),
        ("Instagram", "https://www.instagram.com/... (Optional)"),
        ("Website", "https://yourwebsite.com (Optional)"),
        ("WhatsApp", "https://wa.me/... (Optional)"),
        ("YouTube / Maps", "https://... (Optional)"),
    ]

    slots_html = []
    for idx, (label_ph, url_ph) in enumerate(placeholders, start=1):
        is_req = idx == 1
        badge_cls = "required" if is_req else "optional"
        badge_txt = "Required" if is_req else "Optional"
        req_attr = "required" if is_req else ""
        slot_cls = "link-slot is-required" if is_req else "link-slot"
        slots_html.append(
            f"""
            <div class="{slot_cls}">
              <div class="link-slot-head">
                <span>Link {idx}</span>
                <span class="badge {badge_cls}">{badge_txt}</span>
              </div>
              <div class="link-slot-inputs">
                <input type="text" id="linkLabel{idx}" placeholder="Label (e.g. {html.escape(label_ph)})" maxlength="60">
                <input type="text" id="linkUrl{idx}" placeholder="{html.escape(url_ph)}" {req_attr}>
              </div>
            </div>
            """
        )

    theme_chips_html = []
    for key, preset in PREDEFINED_THEMES.items():
        active_cls = " active" if key == DEFAULT_THEME_KEY else ""
        swatch_bg = f"linear-gradient(135deg, {preset['accent']}, {preset['bg_end']})"
        theme_chips_html.append(
            f"""
            <button type="button" class="theme-chip{active_cls}" data-theme="{html.escape(key)}">
              <span class="theme-swatch" style="background:{swatch_bg}"></span>
              <span>{html.escape(preset['name'])}</span>
            </button>
            """
        )
    theme_chips_html.append(
        """
        <button type="button" class="theme-chip" data-theme="custom">
          <span class="theme-swatch" style="background:conic-gradient(#8f1738,#3730a3,#0f766e,#c2410c,#8f1738)"></span>
          <span>Custom Theme</span>
        </button>
        """
    )

    recent_section = ""
    if recent_pages:
        items = []
        for p in recent_pages:
            slug = html.escape(p["slug"])
            title = html.escape(p["title"])
            count = int(p["link_count"])
            suffix = "link" if count == 1 else "links"
            items.append(
                f"""
                <a class="recent-item" href="/p/{slug}">
                  <span><strong>{title}</strong></span>
                  <span class="recent-meta">{count} {suffix} · /p/{slug} ›</span>
                </a>
                """
            )
        recent_section = f"""
        <section class="recent-box">
          <h3>Recently Created Pages (Saved in DB)</h3>
          <div class="recent-list">
            {"".join(items)}
          </div>
        </section>
        """

    default_theme = PREDEFINED_THEMES[DEFAULT_THEME_KEY]

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="theme-color" content="#8f1738">
  <title>Link Hub &amp; QR Generator</title>
  {FONT_LINK_TAG}
  <link rel="stylesheet" href="/static/styles.css">
</head>
<body>
  <main class="page">
    <div id="brandMark" class="mark" aria-hidden="true">♥</div>
    <h1>Link Hub &amp; QR Builder</h1>
    <p class="sub">Upload a logo, pick or customize your theme, add up to 5 links (1 required + 4 optional), and generate your shareable page &amp; QR code.</p>

    <form id="builderForm" class="builder-form" novalidate>
      <div class="field-group">
        <label for="pageTitle">
          <span>Business / Page Name</span>
          <span class="badge optional">Optional</span>
        </label>
        <input type="text" id="pageTitle" placeholder="e.g. CITY heart / सिटी हार्ट" maxlength="80">
      </div>

      <div class="field-group">
        <label for="pageSubtitle">
          <span>Tagline / Subtitle</span>
          <span class="badge optional">Optional</span>
        </label>
        <input type="text" id="pageSubtitle" placeholder="e.g. We’d love to stay connected with you." maxlength="140">
      </div>

      <div class="field-group">
        <div class="section-head">
          <span>Brand Logo</span>
          <span class="badge optional">Optional</span>
        </div>
        <div class="logo-upload-box">
          <label class="upload-btn" for="logoInput">
            Upload Logo
            <input type="file" id="logoInput" accept="image/png,image/jpeg,image/webp,image/gif">
          </label>
          <span id="logoFileName" class="logo-file-name">No logo chosen (uses ♥ icon)</span>
          <button type="button" id="removeLogoBtn" class="btn-remove-logo">Remove</button>
        </div>
      </div>

      <div class="theme-section">
        <div class="section-head">
          <span>Page Theme</span>
          <span class="badge optional">Preset / Custom</span>
        </div>
        <div class="theme-grid">
          {"".join(theme_chips_html)}
        </div>
        <div id="customThemeBox" class="custom-theme-box">
          <div class="color-grid">
            <label class="color-item">
              <span>Background</span>
              <input type="color" id="customBg" value="{default_theme['bg_start']}">
            </label>
            <label class="color-item">
              <span>Card Color</span>
              <input type="color" id="customCard" value="{default_theme['card_bg']}">
            </label>
            <label class="color-item">
              <span>Accent</span>
              <input type="color" id="customAccent" value="{default_theme['accent']}">
            </label>
            <label class="color-item">
              <span>Text Color</span>
              <input type="color" id="customText" value="{default_theme['text']}">
            </label>
          </div>
        </div>
      </div>

      <div class="links-section">
        <p class="section-title">Your Links (1 Required + 4 Optional)</p>
        {"".join(slots_html)}
      </div>

      <button type="submit" id="submitBtn" class="btn-primary">OK — Generate Link &amp; QR</button>
      <div id="errorBanner" class="error-banner" role="alert"></div>
    </form>

    <section id="resultPanel" class="result-panel" aria-live="polite">
      <h2>Saved &amp; Ready to Share!</h2>
      <p class="result-sub">Open this link or scan the QR code to load your saved page from the database.</p>

      <div class="generated-link-box">
        <a id="generatedLink" href="#" target="_blank" rel="noopener noreferrer"></a>
        <button type="button" id="copyLinkBtn" class="btn-chip">Copy</button>
        <a id="openPageBtn" href="#" target="_blank" rel="noopener noreferrer" class="btn-chip">Open ↗</a>
      </div>

      <div class="qr-frame">
        <img id="qrPreviewImg" src="" alt="Generated QR Code">
      </div>

      <div class="download-row">
        <a id="downloadPngBtn" class="btn-download" href="#" download>⬇ Download QR (PNG)</a>
        <a id="downloadSvgBtn" class="btn-download secondary" href="#" download>⬇ Download QR (SVG)</a>
      </div>
    </section>

    {recent_section}

    <footer>All links, logos &amp; themes are stored in SQLite and served dynamically via <code>/p/&lt;id&gt;</code>.</footer>
  </main>
  <script>window.THEME_PRESETS = {json.dumps(PREDEFINED_THEMES)};</script>
  <script src="/static/builder.js"></script>
</body>
</html>
"""


def render_public_page(page: Dict[str, Any]) -> str:
    """Render the saved landing page retrieved from SQLite DB for /p/<slug>."""
    title = html.escape(page["title"])
    subtitle = html.escape(page["subtitle"] or "We’d love to stay connected with you.")
    slug = html.escape(page["slug"])

    theme = resolve_theme(
        page.get("theme_preset", DEFAULT_THEME_KEY),
        page.get("theme_config", {}),
    )
    body_cls = ' class="is-dark"' if theme["is_dark"] == "1" else ""

    if page.get("has_logo"):
        mark_html = f'<div class="mark has-logo"><img src="/logo/{slug}" alt="{title} logo"></div>'
    else:
        mark_html = '<div class="mark" aria-hidden="true">♥</div>'

    buttons = []
    for link in page["links"]:
        label = html.escape(link["label"])
        url = html.escape(link["url"], quote=True)
        theme_cls, icon_char, caption = _detect_link_visual(link["label"], link["url"])
        buttons.append(
            f"""
            <a class="action {theme_cls}" href="{url}" target="_blank" rel="noopener noreferrer">
              <span class="ico" aria-hidden="true">{icon_char}</span>
              <span><strong>{label}</strong><small>{html.escape(caption)}</small></span>
              <span class="arrow" aria-hidden="true">›</span>
            </a>
            """
        )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="theme-color" content="{html.escape(theme['accent'])}">
  <title>{title} | Connect With Us</title>
  {FONT_LINK_TAG}
  <link rel="stylesheet" href="/static/styles.css">
  {_theme_style_block(theme)}
</head>
<body{body_cls}>
  <main class="page public-page">
    {mark_html}
    <h1>{title}</h1>
    <p class="sub">{subtitle}</p>

    <p class="intro">Thank you for choosing us!</p>
    <p class="hint">Choose an option below</p>

    {"".join(buttons)}

    <section class="qr-wrap">
      <p>Scan or share this page with {title}</p>
      <img src="/qr/{slug}.png" alt="QR code for {title}">
      <div class="download-row">
        <a class="btn-chip" href="/qr/{slug}.png?download=1" download="{slug}-qr.png">Download QR (PNG)</a>
      </div>
    </section>

    <footer>
      Thank you for connecting with {title}. · <a href="/">Create another page</a>
    </footer>
  </main>
</body>
</html>
"""


def render_not_found_page(slug: str) -> str:
    safe_slug = html.escape(slug)
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Page Not Found</title>
  {FONT_LINK_TAG}
  <link rel="stylesheet" href="/static/styles.css">
</head>
<body>
  <main class="page public-page">
    <div class="mark" aria-hidden="true">!</div>
    <h1>Page Not Found</h1>
    <p class="sub">No saved landing page exists for <code>/p/{safe_slug}</code>.</p>
    <a class="btn-primary" style="display:inline-block; text-decoration:none;" href="/">Go to Main Builder</a>
  </main>
</body>
</html>
"""
