"""HTTP server for the Link Hub & QR Code Generator application."""

import base64
import binascii
import json
import os
import re
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse

from db import create_page, get_page_by_slug, get_page_logo, init_db, list_recent_pages
from qr_gen import render_qr_png, render_qr_svg
from templates import render_builder_page, render_not_found_page, render_public_page
from themes import DEFAULT_THEME_KEY, PREDEFINED_THEMES, sanitize_hex

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
SLUG_RE = re.compile(r"^[a-z0-9]{4,20}$")
DATA_URL_RE = re.compile(r"^data:(image/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$")
MAX_LOGO_BYTES = 2 * 1024 * 1024
MAX_BODY_BYTES = 3 * 1024 * 1024


def normalize_url(raw_url: str) -> Optional[str]:
    """Validate and normalize a user-supplied URL (allow only http/https)."""
    cleaned = raw_url.strip()
    if not cleaned:
        return None
    if "://" not in cleaned:
        cleaned = "https://" + cleaned
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc or (
        "." not in parsed.netloc and "localhost" not in parsed.netloc
    ):
        return None
    return cleaned


def derive_label(raw_label: str, normalized_url: str, index: int) -> str:
    """Use the user's label or derive a friendly label from the URL host."""
    label = raw_label.strip()
    if label:
        return label[:60]
    host = urlparse(normalized_url).netloc.lower().replace("www.", "")
    if "instagram" in host:
        return "Instagram"
    if "google" in host or "g.page" in host:
        return "Google Link"
    if "wa.me" in host or "whatsapp" in host:
        return "WhatsApp"
    if "facebook" in host or "fb.com" in host:
        return "Facebook"
    if "youtube" in host or "youtu.be" in host:
        return "YouTube"
    return host.split(":")[0].capitalize() if host else f"Link {index}"


def _matches_image_magic(raw: bytes, mime: str) -> bool:
    if mime == "image/png":
        return raw.startswith(b"\x89PNG\r\n\x1a\n")
    if mime == "image/jpeg":
        return raw.startswith(b"\xff\xd8\xff")
    if mime == "image/gif":
        return raw.startswith((b"GIF87a", b"GIF89a"))
    if mime == "image/webp":
        return len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP"
    return False


def decode_logo_data_url(data_url: str) -> Tuple[Optional[bytes], str, Optional[str]]:
    """Decode and validate an optional base64 data URL logo image."""
    cleaned = (data_url or "").strip()
    if not cleaned:
        return None, "", None
    match = DATA_URL_RE.match(cleaned)
    if not match:
        return None, "", "Invalid logo format. Please upload PNG, JPG, WEBP, or GIF."
    mime, b64_part = match.group(1), match.group(2)
    try:
        raw = base64.b64decode(b64_part, validate=True)
    except (binascii.Error, ValueError):
        return None, "", "Corrupted logo image data."
    if len(raw) == 0 or len(raw) > MAX_LOGO_BYTES:
        return None, "", "Logo image must be 2 MB or smaller."
    if not _matches_image_magic(raw, mime):
        return None, "", "Uploaded file contents do not match a valid image."
    return raw, mime, None


def validate_theme(preset: Any, raw_config: Any) -> Tuple[str, Dict[str, str]]:
    """Normalize selected theme preset and optional custom colors."""
    preset_str = str(preset or DEFAULT_THEME_KEY).strip().lower()
    if preset_str in PREDEFINED_THEMES:
        return preset_str, {}
    if preset_str != "custom":
        return DEFAULT_THEME_KEY, {}

    cfg = raw_config if isinstance(raw_config, dict) else {}
    defaults = PREDEFINED_THEMES[DEFAULT_THEME_KEY]
    cleaned_cfg = {
        "bg_start": sanitize_hex(str(cfg.get("bg_start") or ""), defaults["bg_start"]),
        "bg_end": sanitize_hex(str(cfg.get("bg_end") or ""), defaults["bg_end"]),
        "card_bg": sanitize_hex(str(cfg.get("card_bg") or ""), defaults["card_bg"]),
        "accent": sanitize_hex(str(cfg.get("accent") or ""), defaults["accent"]),
        "text": sanitize_hex(str(cfg.get("text") or ""), defaults["text"]),
    }
    return "custom", cleaned_cfg


def validate_payload(payload: Dict[str, Any]) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """Validate incoming POST /api/pages payload."""
    title = str(payload.get("title") or "").strip()[:80] or "Connect With Us"
    subtitle = str(payload.get("subtitle") or "").strip()[:140]
    raw_links = payload.get("links")

    if not isinstance(raw_links, list) or len(raw_links) == 0:
        return None, "At least 1 link (Link 1) is required."
    if len(raw_links) > 5:
        return None, "You can add at most 5 links."

    cleaned_links: List[Dict[str, str]] = []
    for idx, item in enumerate(raw_links, start=1):
        if not isinstance(item, dict):
            return None, f"Invalid format for Link {idx}."
        raw_url = str(item.get("url") or "").strip()
        if not raw_url:
            continue
        norm_url = normalize_url(raw_url)
        if not norm_url:
            return None, f"Link {idx} has an invalid URL. Please use a valid web link (e.g. https://example.com)."
        label = derive_label(str(item.get("label") or ""), norm_url, idx)
        cleaned_links.append({"label": label, "url": norm_url})

    if not cleaned_links:
        return None, "Link 1 URL is required."

    logo_data, logo_mime, logo_err = decode_logo_data_url(str(payload.get("logo_data_url") or ""))
    if logo_err:
        return None, logo_err

    theme_preset, theme_config = validate_theme(
        payload.get("theme_preset"), payload.get("theme_config")
    )

    return {
        "title": title,
        "subtitle": subtitle,
        "links": cleaned_links,
        "logo_data": logo_data,
        "logo_mime": logo_mime,
        "theme_preset": theme_preset,
        "theme_config": theme_config,
    }, None


class LinkHubHandler(BaseHTTPRequestHandler):
    """Serves builder UI, public /p/<slug> pages, logos, QR codes, and JSON API."""

    server_version = "LinkHubQR/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        print(f"[{self.address_string()}] {format % args}")

    def _base_url(self) -> str:
        host = self.headers.get("Host") or f"localhost:{self.server.server_address[1]}"
        proto = self.headers.get("X-Forwarded-Proto", "http")
        return f"{proto}://{host}"

    def _send_bytes(
        self,
        status: int,
        content_type: str,
        data: bytes,
        extra_headers: Optional[Dict[str, str]] = None,
    ) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def _send_json(self, status: int, obj: Any) -> None:
        self._send_bytes(status, "application/json; charset=utf-8", json.dumps(obj).encode("utf-8"))

    def _send_html(self, status: int, markup: str) -> None:
        self._send_bytes(status, "text/html; charset=utf-8", markup.encode("utf-8"))

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        if path == "/":
            recent = list_recent_pages(limit=8)
            self._send_html(HTTPStatus.OK, render_builder_page(recent))
            return

        if path.startswith("/static/"):
            filename = os.path.basename(path[len("/static/"):])
            file_path = os.path.join(STATIC_DIR, filename)
            if not os.path.isfile(file_path):
                self._send_bytes(HTTPStatus.NOT_FOUND, "text/plain", b"Not found")
                return
            ctype = "text/css; charset=utf-8" if filename.endswith(".css") else "application/javascript; charset=utf-8"
            with open(file_path, "rb") as f:
                self._send_bytes(HTTPStatus.OK, ctype, f.read())
            return

        if path.startswith("/p/"):
            slug = path[len("/p/"):].strip("/")
            if not SLUG_RE.match(slug):
                self._send_html(HTTPStatus.NOT_FOUND, render_not_found_page(slug))
                return
            page = get_page_by_slug(slug)
            if page is None:
                self._send_html(HTTPStatus.NOT_FOUND, render_not_found_page(slug))
                return
            self._send_html(HTTPStatus.OK, render_public_page(page))
            return

        if path.startswith("/logo/"):
            slug = path[len("/logo/"):].strip("/")
            if not SLUG_RE.match(slug):
                self._send_bytes(HTTPStatus.NOT_FOUND, "text/plain", b"Logo not found")
                return
            logo = get_page_logo(slug)
            if logo is None:
                self._send_bytes(HTTPStatus.NOT_FOUND, "text/plain", b"Logo not found")
                return
            raw, mime = logo
            self._send_bytes(
                HTTPStatus.OK,
                mime,
                raw,
                extra_headers={"X-Content-Type-Options": "nosniff"},
            )
            return

        if path.startswith("/api/pages/"):
            slug = path[len("/api/pages/"):].strip("/")
            if not SLUG_RE.match(slug):
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Page not found."})
                return
            page = get_page_by_slug(slug)
            if page is None:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Page not found."})
                return
            self._send_json(HTTPStatus.OK, page)
            return

        if path.startswith("/qr/") and (path.endswith(".png") or path.endswith(".svg")):
            is_png = path.endswith(".png")
            slug = path[len("/qr/"):-4]
            if not SLUG_RE.match(slug) or get_page_by_slug(slug) is None:
                self._send_bytes(HTTPStatus.NOT_FOUND, "text/plain", b"QR target not found")
                return
            target_url = f"{self._base_url()}/p/{slug}"
            download = query.get("download", ["0"])[0] == "1"
            ext = "png" if is_png else "svg"
            headers = {}
            if download:
                headers["Content-Disposition"] = f'attachment; filename="{slug}-qr.{ext}"'
            if is_png:
                png_bytes = render_qr_png(target_url)
                self._send_bytes(HTTPStatus.OK, "image/png", png_bytes, extra_headers=headers)
            else:
                svg_str = render_qr_svg(target_url)
                self._send_bytes(
                    HTTPStatus.OK,
                    "image/svg+xml; charset=utf-8",
                    svg_str.encode("utf-8"),
                    extra_headers=headers,
                )
            return

        self._send_bytes(HTTPStatus.NOT_FOUND, "text/plain", b"Not found")

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path != "/api/pages":
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found."})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid Content-Length."})
            return

        if length <= 0 or length > MAX_BODY_BYTES:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Request body is empty or too large (max 3 MB)."})
            return

        raw_body = self.rfile.read(length)
        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body."})
            return

        cleaned, error = validate_payload(payload)
        if error or cleaned is None:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": error})
            return

        saved = create_page(
            title=cleaned["title"],
            subtitle=cleaned["subtitle"],
            links=cleaned["links"],
            logo_data=cleaned["logo_data"],
            logo_mime=cleaned["logo_mime"],
            theme_preset=cleaned["theme_preset"],
            theme_config=cleaned["theme_config"],
        )
        slug = saved["slug"]
        base_url = self._base_url()
        self._send_json(
            HTTPStatus.CREATED,
            {
                "slug": slug,
                "url": f"{base_url}/p/{slug}",
                "qr_png_url": f"/qr/{slug}.png",
                "qr_svg_url": f"/qr/{slug}.svg",
                "data": saved,
            },
        )


def run_server(host: str = "0.0.0.0", port: int = 8000) -> None:
    init_db()
    server = ThreadingHTTPServer((host, port), LinkHubHandler)
    print(f"Link Hub & QR Generator running at http://localhost:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server.")
        server.server_close()


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    run_server(port=port)
