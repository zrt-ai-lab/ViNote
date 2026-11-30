"""Review queue: what is due across every video, and how rating a card reschedules it."""
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from backend.db.connection import get_db
from backend.domain import ReviewState
from backend.repositories import content
from backend.services import review

router = APIRouter(prefix="/api/v2/review", tags=["v2 review"])

DUE = "((f.next_review_at IS NULL AND f.review_state = 'new') OR f.next_review_at <= ?)"


def _now() -> str:
    return datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S')


class Rating(BaseModel):
    state: ReviewState


@router.get("")
async def queue(limit: int = Query(default=30, ge=1, le=100), asset_id: str | None = None):
    """Cards to study now: never-reviewed ones first, then those whose date has come."""
    now = _now()
    where = "a.deleted_at IS NULL AND " + DUE
    params: list = [now]
    if asset_id:
        where += " AND f.asset_id = ?"
        params.append(asset_id)
    params.append(limit)
    async with get_db() as db, db.execute(
        "SELECT f.*, a.title AS asset_title, s.start_ms AS start_ms "
        "FROM flashcards f JOIN media_assets a ON a.id = f.asset_id "
        "LEFT JOIN transcript_segments s ON s.id = f.segment_id AND s.asset_id = f.asset_id "
        "WHERE " + where + " ORDER BY (f.next_review_at IS NULL) DESC, f.next_review_at, f.created_at, f.id LIMIT ?",
        tuple(params),
    ) as cursor:
        rows = [dict(row) for row in await cursor.fetchall()]
    return [content.decode_flashcard(row) for row in rows]


@router.get("/summary")
async def summary():
    now = _now()
    async with get_db() as db:
        due = (await (await db.execute(
            "SELECT COUNT(*) FROM flashcards f JOIN media_assets a ON a.id = f.asset_id "
            "WHERE a.deleted_at IS NULL AND " + DUE, (now,))).fetchone())[0]
        total = (await (await db.execute(
            "SELECT COUNT(*) FROM flashcards f JOIN media_assets a ON a.id = f.asset_id "
            "WHERE a.deleted_at IS NULL")).fetchone())[0]
        learned = (await (await db.execute(
            "SELECT COUNT(*) FROM flashcards f JOIN media_assets a ON a.id = f.asset_id "
            "WHERE a.deleted_at IS NULL AND f.review_state = 'remembered'")).fetchone())[0]
        rows = await (await db.execute(
            "SELECT f.asset_id, a.title, COUNT(*) AS due FROM flashcards f "
            "JOIN media_assets a ON a.id = f.asset_id WHERE a.deleted_at IS NULL AND " + DUE +
            " GROUP BY f.asset_id, a.title ORDER BY due DESC LIMIT 12", (now,))).fetchall()
    return {"due": due, "total": total, "learned": learned,
            "by_asset": [{"asset_id": row[0], "title": row[1], "due": row[2]} for row in rows]}


@router.post("/{card_id}")
async def rate(card_id: str, payload: Rating):
    card = await content.get_flashcard(card_id)
    if card is None:
        raise HTTPException(status_code=404, detail="Flashcard not found")
    next_at, streak = review.schedule(payload.state.value, int(card.get("review_streak") or 0))
    updated = await content.review_flashcard(card_id, payload.state, next_review_at=next_at, streak=streak)
    if updated is None:
        raise HTTPException(status_code=404, detail="Flashcard not found")
    updated["review_hint"] = review.describe(updated["next_review_at"], updated["review_state"])
    return updated
