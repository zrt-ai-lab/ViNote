"""Create the ViNote 2.0 schema on SQLite or PostgreSQL.

One SQLite-flavoured definition is the source of truth; PostgreSQL DDL is derived
from it, and the embedding column becomes a pgvector column when available.
"""
import logging

from backend.db.connection import DB_PATH, backend_name, database_label, get_db
from backend.db.dialect import postgres_ddl

logger = logging.getLogger(__name__)

_state = {"vector": "blob"}


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    source_type TEXT NOT NULL CHECK (source_type IN ('url', 'upload', 'local')),
    source_uri TEXT,
    platform TEXT,
    platform_video_id TEXT,
    source_key TEXT,
    content_hash TEXT,
    duration_ms INTEGER CHECK (duration_ms >= 0),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS processing_jobs (
    id TEXT PRIMARY KEY NOT NULL,
    asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN (
        'queued', 'running', 'completed', 'partial_success', 'failed', 'cancel_requested', 'cancelled'
    )),
    stage TEXT,
    error TEXT,
    attempt INTEGER NOT NULL DEFAULT 1 CHECK (attempt >= 1),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (asset_id, id)
);

CREATE TABLE IF NOT EXISTS job_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id TEXT NOT NULL REFERENCES processing_jobs(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    stage TEXT,
    error TEXT,
    attempt INTEGER NOT NULL,
    progress REAL,
    message TEXT,
    preview_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS artifacts (
    id TEXT PRIMARY KEY NOT NULL,
    asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
    job_id TEXT,
    kind TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    path TEXT NOT NULL,
    content_hash TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (asset_id, kind, version),
    FOREIGN KEY (asset_id, job_id) REFERENCES processing_jobs(asset_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS transcript_segments (
    id TEXT PRIMARY KEY NOT NULL,
    asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
    start_ms INTEGER NOT NULL CHECK (start_ms >= 0),
    end_ms INTEGER NOT NULL CHECK (end_ms > start_ms),
    text TEXT NOT NULL,
    edited_text TEXT,
    speaker TEXT,
    language TEXT,
    confidence REAL CHECK (confidence BETWEEN 0 AND 1),
    UNIQUE (asset_id, id)
);

CREATE TABLE IF NOT EXISTS highlights (
    id TEXT PRIMARY KEY NOT NULL,
    asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
    segment_id TEXT,
    start_ms INTEGER NOT NULL CHECK (start_ms >= 0),
    end_ms INTEGER NOT NULL CHECK (end_ms > start_ms),
    text_snapshot TEXT NOT NULL,
    user_note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (asset_id, segment_id) REFERENCES transcript_segments(asset_id, id)
);

CREATE TABLE IF NOT EXISTS flashcards (
    id TEXT PRIMARY KEY NOT NULL,
    asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
    segment_id TEXT,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    kind TEXT,
    detail_json TEXT,
    review_state TEXT NOT NULL DEFAULT 'new'
        CHECK (review_state IN ('new', 'remembered', 'unsure', 'forgotten')),
    next_review_at TEXT,
    review_streak INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (asset_id, segment_id) REFERENCES transcript_segments(asset_id, id)
);

CREATE TABLE IF NOT EXISTS search_agent_sessions (
    session_id TEXT PRIMARY KEY,
    runtime_session_id TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL DEFAULT '新对话',
    messages_json TEXT NOT NULL DEFAULT '[]',
    videos_json TEXT NOT NULL DEFAULT '[]',
    search_state_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS asset_qa_turns (
    id INTEGER PRIMARY KEY,
    asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    citations_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_asset_qa_history ON asset_qa_turns(asset_id, id);

CREATE TABLE IF NOT EXISTS asset_summaries (
    asset_id TEXT PRIMARY KEY NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
    notes_json TEXT NOT NULL DEFAULT '[]',
    summary TEXT NOT NULL DEFAULT '',
    covered_ms INTEGER NOT NULL DEFAULT 0,
    model TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS asset_pipeline_failures (
    asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
    stage TEXT NOT NULL,
    error TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (asset_id, stage)
);

CREATE TABLE IF NOT EXISTS kb_documents (
    asset_id TEXT PRIMARY KEY NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
    content_hash TEXT NOT NULL,
    chunk_count INTEGER NOT NULL DEFAULT 0,
    indexed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS kb_chunks (
    id TEXT PRIMARY KEY NOT NULL,
    asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('title', 'transcript', 'card', 'mindmap', 'highlight', 'qa')),
    ref_id TEXT,
    start_ms INTEGER,
    end_ms INTEGER,
    text TEXT NOT NULL,
    token_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS kb_postings (
    term TEXT NOT NULL,
    chunk_id TEXT NOT NULL REFERENCES kb_chunks(id) ON DELETE CASCADE,
    tf INTEGER NOT NULL CHECK (tf > 0),
    PRIMARY KEY (term, chunk_id)
);

CREATE TABLE IF NOT EXISTS kb_vectors (
    chunk_id TEXT PRIMARY KEY NOT NULL REFERENCES kb_chunks(id) ON DELETE CASCADE,
    model TEXT NOT NULL,
    embedding BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS kb_threads (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL DEFAULT '新问答',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS kb_turns (
    id INTEGER PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES kb_threads(id) ON DELETE CASCADE,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    citations_json TEXT NOT NULL DEFAULT '[]',
    sources_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_asset ON kb_chunks(asset_id, kind);
CREATE INDEX IF NOT EXISTS idx_kb_postings_chunk ON kb_postings(chunk_id);
CREATE INDEX IF NOT EXISTS idx_kb_turns_thread ON kb_turns(thread_id, id);
CREATE INDEX IF NOT EXISTS idx_kb_threads_updated ON kb_threads(updated_at);

CREATE INDEX IF NOT EXISTS idx_v2_jobs_asset ON processing_jobs(asset_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_v2_jobs_status ON processing_jobs(status, created_at, id);
CREATE INDEX IF NOT EXISTS idx_v2_events_job ON job_events(job_id, id);
CREATE INDEX IF NOT EXISTS idx_v2_artifacts_job ON artifacts(asset_id, job_id);
CREATE INDEX IF NOT EXISTS idx_v2_segments_timeline ON transcript_segments(asset_id, start_ms, end_ms, id);
CREATE INDEX IF NOT EXISTS idx_v2_highlights_segment ON highlights(asset_id, segment_id);
CREATE INDEX IF NOT EXISTS idx_v2_flashcards_segment ON flashcards(asset_id, segment_id);
CREATE INDEX IF NOT EXISTS idx_v2_assets_source_key ON media_assets(source_key);
CREATE INDEX IF NOT EXISTS idx_v2_search_updated ON search_agent_sessions(updated_at);
"""


def vector_backend() -> str:
    """'pgvector' when PostgreSQL has the extension, otherwise 'blob' (numpy scan)."""
    return _state["vector"]


async def _enable_pgvector(db) -> bool:
    try:
        await db.executescript("CREATE EXTENSION IF NOT EXISTS vector")
    except Exception as exc:  # missing package or privilege: keep BM25 + numpy vectors
        logger.warning("pgvector 不可用，向量检索改用内置计算 (%s)", type(exc).__name__)
    rows = await (await db.execute("SELECT 1 FROM pg_extension WHERE extname = 'vector'")).fetchall()
    return bool(rows)


async def _init_postgres(db) -> None:
    exists = await (await db.execute(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'media_assets'"
    )).fetchone()
    if exists:
        await _add_missing_columns(db, True)
    ddl = postgres_ddl(SCHEMA_SQL)
    if await _enable_pgvector(db):
        ddl = ddl.replace("embedding BYTEA NOT NULL", "embedding vector NOT NULL")
    await db.executescript(ddl)
    rows = await (await db.execute(
        "SELECT udt_name FROM information_schema.columns "
        "WHERE table_schema = current_schema() AND table_name = 'kb_vectors' AND column_name = 'embedding'"
    )).fetchall()
    _state["vector"] = "pgvector" if rows and rows[0][0] == "vector" else "blob"


# Columns added after a table first shipped: (table, column, type).
_ADDED_COLUMNS = (
    ("flashcards", "review_streak", "INTEGER NOT NULL DEFAULT 0"),
    ("media_assets", "source_key", "TEXT"),
    # A downloaded Douyin video stays on disk while the platform link is kept for dedupe.
    ("media_assets", "media_path", "TEXT"),
    ("flashcards", "kind", "TEXT"),
    ("flashcards", "detail_json", "TEXT"),
)


async def _add_missing_columns(db, postgres: bool) -> None:
    for table, column, kind in _ADDED_COLUMNS:
        if postgres:
            await db.execute(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {column} {kind}")
            continue
        rows = await (await db.execute(f"PRAGMA table_info({table})")).fetchall()
        if column not in {row[1] for row in rows}:
            await db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {kind}")


async def _backfill_source_keys(db) -> None:
    """Older rows predate source_key; give them one so duplicate checks see them."""
    from backend.services.video_link import video_key

    rows = await (await db.execute(
        "SELECT id, source_uri FROM media_assets WHERE source_type = 'url' AND source_key IS NULL AND source_uri IS NOT NULL"
    )).fetchall()
    for row in rows:
        key = video_key(row[1])
        if key:
            await db.execute("UPDATE media_assets SET source_key = ? WHERE id = ?", (key, row[0]))


async def init_db():
    """Create every table idempotently on the configured database."""
    async with get_db() as db:
        if backend_name() == "postgres":
            await _init_postgres(db)
            await _add_missing_columns(db, True)
        else:
            _state["vector"] = "blob"
            # Columns first: an older database must gain them before indexes refer to them.
            exists = await (await db.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'media_assets'")).fetchone()
            if exists:
                await _add_missing_columns(db, False)
            await db.executescript(SCHEMA_SQL)
            await _add_missing_columns(db, False)
        await _backfill_source_keys(db)
        await db.commit()
    logger.info("数据库初始化完成: %s", database_label())


__all__ = ["DB_PATH", "SCHEMA_SQL", "init_db", "vector_backend"]

