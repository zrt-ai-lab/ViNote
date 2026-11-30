"""Cross-video knowledge base: hybrid search and library-wide answers."""
import json
import logging
from contextlib import aclosing

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from backend.services import knowledge

logger = logging.getLogger(__name__)
router = APIRouter(prefix='/api/v2/knowledge', tags=['v2 knowledge base'])


class AskPayload(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    thread_id: str | None = Field(default=None, max_length=64)


class ThreadDelete(BaseModel):
    thread_ids: list[str] = Field(default_factory=list, max_length=500)
    all: bool = False


class ThreadPayload(BaseModel):
    title: str = Field(default='新问答', max_length=40)


@router.get('/stats')
async def knowledge_stats():
    return await knowledge.stats()


@router.post('/reindex')
async def reindex_knowledge():
    return await knowledge.reindex_all()


@router.get('/search')
async def knowledge_search(q: str = Query(min_length=1, max_length=500),
                           limit: int = Query(default=12, ge=1, le=60)):
    return await knowledge.search(q, limit=limit)


@router.get('/threads')
async def list_threads(limit: int = Query(default=20, ge=1, le=100)):
    return await knowledge.list_threads(limit)


@router.post('/threads', status_code=201)
async def create_thread(payload: ThreadPayload):
    return await knowledge.create_thread(payload.title)


@router.post('/threads/delete')
async def delete_threads(payload: ThreadDelete):
    if not payload.all and not payload.thread_ids:
        raise HTTPException(400, '请选择要删除的问答记录。')
    ids = None if payload.all else [item[:64] for item in dict.fromkeys(payload.thread_ids)]
    return {'deleted': await knowledge.delete_threads(ids)}


@router.get('/threads/{thread_id}')
async def get_thread(thread_id: str):
    thread = await knowledge.get_thread(thread_id)
    if thread is None:
        raise HTTPException(404, '找不到这个问答。')
    return thread


@router.delete('/threads/{thread_id}', status_code=204)
async def delete_thread(thread_id: str):
    if not await knowledge.delete_thread(thread_id):
        raise HTTPException(404, '找不到这个问答。')


@router.post('/ask/stream')
async def ask_stream(payload: AskPayload):
    def frame(event):
        return 'data: ' + json.dumps(event, ensure_ascii=False) + '\n\n'

    async def stream():
        try:
            async with aclosing(knowledge.events(payload.question, payload.thread_id)) as events:
                async for event in events:
                    yield frame(event)
        except knowledge.KnowledgeError as exc:
            yield frame({'type': 'error', 'content': str(exc)})
        except Exception:
            logger.exception('知识库问答失败')
            yield frame({'type': 'error', 'content': '未能完成这次问答，请重试。'})

    return StreamingResponse(stream(), media_type='text/event-stream',
                             headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})

