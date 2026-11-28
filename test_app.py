"""Unit and end-to-end tests for Link Hub & QR Generator."""

import base64
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import db
import qr_gen
from app import LinkHubHandler, decode_logo_data_url, normalize_url, validate_payload

TINY_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc```\x00\x00"
    b"\x00\x04\x00\x01\xf6\x178U\x00\x00\x00\x00IEND\xaeB`\x82"
)


def _compute_bch_format_m(mask_id: int) -> int:
    data = (0b00 << 3) | mask_id
    bits = data << 10
    gen = 0b10100110111
    for shift in range(4, -1, -1):
        if bits & (1 << (shift + 10)):
            bits ^= gen << shift
    return ((data << 10) | bits) ^ 0b101010000010010


def _compute_golay_version(version: int) -> int:
    bits = version << 12
    gen = 0b1111100100101
    for shift in range(5, -1, -1):
        if bits & (1 << (shift + 12)):
            bits ^= gen << shift
    return (version << 12) | bits


class TestQRAndValidation(unittest.TestCase):
    def test_qr_format_and_version_tables(self) -> None:
        for m in range(8):
            self.assertEqual(qr_gen._FORMAT_INFO_M[m], _compute_bch_format_m(m))
        for v in (7, 8, 9, 10):
            self.assertEqual(qr_gen._VERSION_INFO[v], _compute_golay_version(v))

    def test_qr_outputs_png_and_svg(self) -> None:
        for sample in ("http://localhost:8000/p/abc1234", "https://example.com/" + "x" * 90):
            matrix = qr_gen.generate_qr_matrix(sample)
            self.assertEqual(len(matrix), len(matrix[0]))
            self.assertEqual(matrix[0][0], 1)
            png = qr_gen.render_qr_png(sample)
            self.assertTrue(png.startswith(b"\x89PNG\r\n\x1a\n"))
            self.assertIn(b"IHDR", png)
            self.assertIn(b"IEND", png)
            svg = qr_gen.render_qr_svg(sample)
            self.assertIn("<svg", svg)
            self.assertIn("</svg>", svg)

    def test_url_and_logo_validation(self) -> None:
        self.assertEqual(normalize_url("instagram.com/cityheart"), "https://instagram.com/cityheart")
        self.assertIsNone(normalize_url("javascript:alert(1)"))
        self.assertIsNone(normalize_url("not a url"))

        b64_png = "data:image/png;base64," + base64.b64encode(TINY_PNG).decode("ascii")
        raw, mime, err = decode_logo_data_url(b64_png)
        self.assertIsNone(err)
        self.assertEqual(mime, "image/png")
        self.assertEqual(raw, TINY_PNG)

        _, _, bad_err = decode_logo_data_url("data:image/png;base64," + base64.b64encode(b"notpng").decode("ascii"))
        self.assertIsNotNone(bad_err)

        cleaned, err = validate_payload({
            "title": "",
            "links": [{"label": "", "url": "google.com"}],
            "theme_preset": "custom",
            "theme_config": {"bg_start": "#112233", "accent": "#ff5500"},
        })
        self.assertIsNone(err)
        self.assertIsNotNone(cleaned)
        self.assertEqual(cleaned["theme_preset"], "custom")
        self.assertEqual(cleaned["theme_config"]["accent"], "#ff5500")


class TestEndToEndServer(unittest.TestCase):
    def setUp(self) -> None:
        self._orig_db_path = db.DB_PATH
        self._tmp_dir = tempfile.TemporaryDirectory()
        self._test_db = os.path.join(self._tmp_dir.name, "test.db")
        db.DB_PATH = self._test_db
        self._orig_create = db.create_page
        self._orig_get = db.get_page_by_slug
        self._orig_logo = db.get_page_logo
        self._orig_list = db.list_recent_pages

        import app as app_mod
        self._app_mod = app_mod
        app_mod.create_page = lambda **kwargs: self._orig_create(db_path=self._test_db, **kwargs)
        app_mod.get_page_by_slug = lambda slug: self._orig_get(slug, db_path=self._test_db)
        app_mod.get_page_logo = lambda slug: self._orig_logo(slug, db_path=self._test_db)
        app_mod.list_recent_pages = lambda limit=10: self._orig_list(limit=limit, db_path=self._test_db)

        db.init_db(self._test_db)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), LinkHubHandler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self._app_mod.create_page = self._orig_create
        self._app_mod.get_page_by_slug = self._orig_get
        self._app_mod.get_page_logo = self._orig_logo
        self._app_mod.list_recent_pages = self._orig_list
        db.DB_PATH = self._orig_db_path
        self._tmp_dir.cleanup()

    def test_full_flow_with_logo_theme_and_font(self) -> None:
        base = f"http://127.0.0.1:{self.port}"

        with urllib.request.urlopen(f"{base}/") as resp:
            self.assertEqual(resp.status, 200)
            html_body = resp.read().decode("utf-8")
            self.assertIn("Anek+Devanagari", html_body)
            self.assertIn("logoInput", html_body)
            self.assertIn("customThemeBox", html_body)

        b64_png = "data:image/png;base64," + base64.b64encode(TINY_PNG).decode("ascii")
        payload = {
            "title": "CITY heart",
            "subtitle": "We love staying connected",
            "logo_data_url": b64_png,
            "theme_preset": "custom",
            "theme_config": {
                "bg_start": "#eef7ff",
                "bg_end": "#d6e9ff",
                "card_bg": "#ffffff",
                "accent": "#1d4ed8",
                "text": "#0f172a",
            },
            "links": [
                {"label": "Google Review", "url": "https://www.google.com"},
                {"label": "Instagram", "url": "https://www.instagram.com/hotelcityheartshirdi"},
            ],
        }
        req = urllib.request.Request(
            f"{base}/api/pages",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req) as resp:
            self.assertEqual(resp.status, 201)
            created = json.loads(resp.read().decode("utf-8"))

        slug = created["slug"]

        with urllib.request.urlopen(created["url"]) as resp:
            self.assertEqual(resp.status, 200)
            public_html = resp.read().decode("utf-8")
            self.assertIn("Anek+Devanagari", public_html)
            self.assertIn(f"/logo/{slug}", public_html)
            self.assertIn("--accent:#1d4ed8", public_html)

        with urllib.request.urlopen(f"{base}/logo/{slug}") as resp:
            self.assertEqual(resp.status, 200)
            self.assertEqual(resp.headers.get("Content-Type"), "image/png")
            self.assertEqual(resp.read(), TINY_PNG)

        with urllib.request.urlopen(f"{base}/qr/{slug}.png?download=1") as resp:
            self.assertEqual(resp.status, 200)
            self.assertTrue(resp.read().startswith(b"\x89PNG\r\n\x1a\n"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
