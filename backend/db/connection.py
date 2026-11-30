"""Database connections: SQLite by default, PostgreSQL when DATABASE_URL is set.

SQLite needs no setup and keeps everything in temp/vinote.db. Setting
DATABASE_URL=postgresql://user:pass@host:5432/db switches every repository to
PostgreSQL through backend.db.pg, which mirrors the aiosqlite interface.
"""
import logging
import os
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

import aiosqlite

from backend.config.settings import PROJECT_ROOT

logger = logging.getLogger(__name__)

DB_PATH = PROJECT_ROOT / "temp" / "vinote.db"
DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
_POSTGRES_SCHEMES = ("postgres://", "postgresql://")
_unsupported_warned = False


def backend_name() -> str:
    """'postgres' for a postgresql:// URL, otherwise 'sqlite'.

    An unrelated DATABASE_URL (another tool's MySQL URL, for example) must never
    stop the app from starting: it is reported and ignored.
    """
    global _unsupported_warned
    if not DATABASE_URL:
        return "sqlite"
    if DATABASE_URL.startswith(_POSTGRES_SCHEMES):
        return "postgres"
    if not _unsupported_warned:
        _unsupported_warned = True
        logger.warning("DATABASE_URL 不是 postgresql:// 地址，已忽略并使用内置 SQLite")
    return "sqlite"


def ignored_url() -> bool:
    """True when DATABASE_URL is set but cannot be used."""
    return bool(DATABASE_URL) and not DATABASE_URL.startswith(_POSTGRES_SCHEMES)


def database_label() -> str:
    """Human-readable location without credentials."""
    if backend_name() == "sqlite":
        return f"SQLite · {DB_PATH.name}"
    parts = urlsplit(DATABASE_URL)
    host = parts.hostname or "localhost"
    port = f":{parts.port}" if parts.port else ""
    return f"PostgreSQL · {host}{port}{parts.path or ''}"


@asynccontextmanager
async def get_db():
    """Yield a connection; callers commit explicitly, anything else rolls back."""
    if backend_name() == "postgres":
        from backend.db import pg

        async with pg.connect(DATABASE_URL) as db:
            yield db
        return
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = await aiosqlite.connect(str(DB_PATH))
    db.row_factory = aiosqlite.Row
    await db.execute("PRAGMA journal_mode=WAL")
    await db.execute("PRAGMA foreign_keys=ON")
    await db.execute("PRAGMA busy_timeout=5000")
    try:
        yield db
    finally:
        await db.close()

