"""Replayable SSE backed by the same committed events as the fallback JSON API."""
import asyncio
import json
import time
from typing import Annotated

from fastapi import APIRouter, Header, HTTPException, Query, Request
from fastapi.responses import Response, StreamingResponse

from backend.services.v2_assets import get_visible_job
from backend.repositories import jobs

router = APIRouter(prefix='/api/v2/jobs', tags=['job progress'])
TERMINAL = {'completed', 'failed', 'cancelled', 'partial_success'}


@router.get('/{job_id}/events/stream')
async def stream_job(job_id: str, request: Request, after_id: Annotated[int, Query(ge=0, le=2**63-1)] = 0,
                     last_event_id: Annotated[int | None, Header(ge=0, le=2**63-1)] = None):
    job = await get_visible_job(job_id)
    if job is None:
        raise HTTPException(404, '找不到这次转录')
    cursor = max(last_event_id or 0, after_id)
    if job['status'] in TERMINAL and not await jobs.list_events(job_id, after_id=cursor, limit=1):
        return Response(status_code=204)  # EventSource must not reconnect past EOF.

    async def generate():
        nonlocal cursor
        yield ': connected\nretry: 1000\n\n'
        last_write = time.monotonic()
        while not await request.is_disconnected():
            current = await get_visible_job(job_id)
            if current is None:
                return
            events = await jobs.list_events(job_id, after_id=cursor, limit=100)
            for event in events:
                cursor = event['id']
                yield f'id: {cursor}\ndata: {json.dumps(event, ensure_ascii=False)}\n\n'
                last_write = time.monotonic()
            if len(events) == 100:
                continue
            if current['status'] in TERMINAL:
                return
            if time.monotonic() - last_write >= 12:
                yield ': heartbeat\n\n'
                last_write = time.monotonic()
            await asyncio.sleep(0.4)
    return StreamingResponse(generate(), media_type='text/event-stream', headers={
        'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no',
    })
