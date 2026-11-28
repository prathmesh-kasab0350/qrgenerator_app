"""SQLite persistence layer for Link Hub + QR Generator pages."""

import json
import os
import secrets
import sqlite3
import string
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from themes import DEFAULT_THEME_KEY

DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "qr_pages.db")
SLUG_ALPHABET = string.ascii_lowercase + string.digits


def get_connection(db_path: str = DB_PATH) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db(db_path: str = DB_PATH) -> None:
    with get_connection(db_path) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS pages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                slug TEXT UNIQUE NOT NULL,
                title TEXT NOT NULL,
                subtitle TEXT NOT NULL DEFAULT '',
                logo_data BLOB,
                logo_mime TEXT NOT NULL DEFAULT '',
                theme_preset TEXT NOT NULL DEFAULT 'rose',
                theme_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL
            )
            """
        )
        # Safe schema migration if DB was created before logo/theme columns
        existing_cols = {
            row["name"] for row in conn.execute("PRAGMA table_info(pages)").fetchall()
        }
        migrations = [
            ("logo_data", "ALTER TABLE pages ADD COLUMN logo_data BLOB"),
            ("logo_mime", "ALTER TABLE pages ADD COLUMN logo_mime TEXT NOT NULL DEFAULT ''"),
            ("theme_preset", "ALTER TABLE pages ADD COLUMN theme_preset TEXT NOT NULL DEFAULT 'rose'"),
            ("theme_json", "ALTER TABLE pages ADD COLUMN theme_json TEXT NOT NULL DEFAULT '{}'"),
        ]
        for col_name, ddl in migrations:
            if col_name not in existing_cols:
                conn.execute(ddl)

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS page_links (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                page_id INTEGER NOT NULL,
                position INTEGER NOT NULL,
                label TEXT NOT NULL,
                url TEXT NOT NULL,
                FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_pages_slug ON pages(slug)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_page_links_page_id ON page_links(page_id)")


def _generate_unique_slug(conn: sqlite3.Connection, length: int = 7) -> str:
    for _ in range(20):
        slug = "".join(secrets.choice(SLUG_ALPHABET) for _ in range(length))
        row = conn.execute("SELECT 1 FROM pages WHERE slug = ?", (slug,)).fetchone()
        if row is None:
            return slug
    raise RuntimeError("Could not allocate a unique page slug.")


def create_page(
    title: str,
    subtitle: str,
    links: List[Dict[str, str]],
    logo_data: Optional[bytes] = None,
    logo_mime: str = "",
    theme_preset: str = DEFAULT_THEME_KEY,
    theme_config: Optional[Dict[str, str]] = None,
    db_path: str = DB_PATH,
) -> Dict[str, Any]:
    """Store a landing page, logo, theme, and 1..5 links in SQLite."""
    created_at = datetime.now(timezone.utc).isoformat()
    theme_json = json.dumps(theme_config or {})
    with get_connection(db_path) as conn:
        slug = _generate_unique_slug(conn)
        cur = conn.execute(
            """
            INSERT INTO pages (
                slug, title, subtitle, logo_data, logo_mime,
                theme_preset, theme_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (slug, title, subtitle, logo_data, logo_mime, theme_preset, theme_json, created_at),
        )
        page_id = cur.lastrowid
        for idx, link in enumerate(links, start=1):
            conn.execute(
                "INSERT INTO page_links (page_id, position, label, url) VALUES (?, ?, ?, ?)",
                (page_id, idx, link["label"], link["url"]),
            )
    return get_page_by_slug(slug, db_path=db_path)  # type: ignore[return-value]


def get_page_by_slug(slug: str, db_path: str = DB_PATH) -> Optional[Dict[str, Any]]:
    """Fetch a stored landing page and its ordered links by slug."""
    with get_connection(db_path) as conn:
        page_row = conn.execute(
            """
            SELECT id, slug, title, subtitle,
                   (logo_data IS NOT NULL AND length(logo_data) > 0) AS has_logo,
                   theme_preset, theme_json, created_at
            FROM pages WHERE slug = ?
            """,
            (slug,),
        ).fetchone()
        if page_row is None:
            return None

        link_rows = conn.execute(
            "SELECT position, label, url FROM page_links WHERE page_id = ? ORDER BY position ASC",
            (page_row["id"],),
        ).fetchall()

    try:
        theme_config = json.loads(page_row["theme_json"] or "{}")
    except json.JSONDecodeError:
        theme_config = {}

    return {
        "id": page_row["id"],
        "slug": page_row["slug"],
        "title": page_row["title"],
        "subtitle": page_row["subtitle"],
        "has_logo": bool(page_row["has_logo"]),
        "theme_preset": page_row["theme_preset"] or DEFAULT_THEME_KEY,
        "theme_config": theme_config,
        "created_at": page_row["created_at"],
        "links": [
            {"position": r["position"], "label": r["label"], "url": r["url"]}
            for r in link_rows
        ],
    }


def get_page_logo(slug: str, db_path: str = DB_PATH) -> Optional[Tuple[bytes, str]]:
    """Return raw logo bytes and MIME type for a saved page, or None."""
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT logo_data, logo_mime FROM pages WHERE slug = ?",
            (slug,),
        ).fetchone()
    if row is None or not row["logo_data"]:
        return None
    return bytes(row["logo_data"]), row["logo_mime"] or "image/png"


def list_recent_pages(limit: int = 10, db_path: str = DB_PATH) -> List[Dict[str, Any]]:
    """Return recently created pages (summary) for quick access."""
    with get_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT p.slug, p.title, p.subtitle, p.theme_preset, p.created_at,
                   COUNT(l.id) AS link_count
            FROM pages p
            LEFT JOIN page_links l ON l.page_id = p.id
            GROUP BY p.id
            ORDER BY p.id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return [dict(r) for r in rows]
