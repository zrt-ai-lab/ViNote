"""Processing task views for the ViNote 2.0 task center."""
from fastapi import APIRouter
from backend.db.connection import get_db
from backend.repositories import jobs
import json

router = APIRouter(prefix="/api/v2/tasks", tags=["v2 tasks"])

@router.get("")
async def list_tasks(limit: int = 50):
    limit = min(max(limit, 1), 200)
    async with get_db() as db:
        async with db.execute(
            """SELECT jobs.*, assets.title AS asset_title, assets.source_type,
                      assets.source_uri, latest.progress AS latest_progress,
                      latest.message AS latest_message, latest.preview_json AS latest_preview
               FROM processing_jobs AS jobs
               JOIN media_assets AS assets ON assets.id = jobs.asset_id
               LEFT JOIN job_events AS latest ON latest.id = (
                 SELECT event.id FROM job_events AS event
                 WHERE event.job_id = jobs.id ORDER BY event.id DESC LIMIT 1
               )
               WHERE assets.deleted_at IS NULL
               ORDER BY jobs.updated_at DESC, jobs.id DESC LIMIT ?""",
            (limit,),
        ) as cursor:
            rows = [dict(row) for row in await cursor.fetchall()]
    for row in rows:
        preview = row.pop('latest_preview', None)
        row['progress'] = row.pop('latest_progress', None)
        row['message'] = row.pop('latest_message', None)
        row['preview'] = json.loads(preview) if preview else None
    return rows

@router.get("/{job_id}/events")
async def task_events(job_id: str, after_id: int = 0):
    return await jobs.list_events(job_id, after_id=after_id)
