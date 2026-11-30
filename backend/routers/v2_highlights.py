"""Highlights collected across every video."""
from fastapi import APIRouter, Query

from backend.db.connection import get_db
from backend.repositories import content

router = APIRouter(prefix="/api/v2/highlights", tags=["v2 highlights"])


@router.get("")
async def list_all(q: str = Query(default="", max_length=200), limit: int = Query(default=200, ge=1, le=500)):
    """Every highlight with the video it came from, newest first."""
    needle = q.strip()
    sql = ("SELECT h.id, h.asset_id, h.segment_id, h.start_ms, h.end_ms, h.text_snapshot, h.user_note, "
           "h.created_at, a.title AS asset_title, a.platform, a.source_uri, a.source_type "
           "FROM highlights h JOIN media_assets a ON a.id = h.asset_id WHERE a.deleted_at IS NULL")
    params: list = []
    if needle:
        sql += " AND (h.text_snapshot LIKE ? OR COALESCE(h.user_note, '') LIKE ? OR a.title LIKE ?)"
        like = f"%{needle}%"
        params.extend([like, like, like])
    sql += " ORDER BY h.created_at DESC, h.id DESC LIMIT ?"
    params.append(limit)
    async with get_db() as db, db.execute(sql, tuple(params)) as cursor:
        return [dict(row) for row in await cursor.fetchall()]


@router.delete("/{highlight_id}", status_code=204)
async def remove(highlight_id: str):
    await content.delete_highlight(highlight_id)
