"""Asset-bound knowledge outputs for ViNote 2.0."""
import asyncio
import json
import logging
from contextlib import aclosing

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from backend.config.ai_config import get_openai_config
from backend.domain import ReviewState
from backend.repositories import asset_qa as qa_history
from backend.repositories import assets, content
from backend.services import asset_qa, knowledge, knowledge_pipeline, live_summary, mindmap, review
from backend.services.asset_cards import AssetCardsError, generate_ai_flashcards, generate_basic_flashcards

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v2/assets", tags=["v2 knowledge"])


class Question(BaseModel):
    question: str = Field(min_length=1, max_length=4000)


class Highlight(BaseModel):
    start_ms: int = Field(ge=0)
    end_ms: int = Field(gt=0)
    text_snapshot: str = Field(min_length=1, max_length=20000)
    segment_id: str | None = None
    user_note: str | None = Field(default=None, max_length=4000)


class Flashcard(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    answer: str = Field(min_length=1, max_length=10000)
    segment_id: str | None = None


class FlashcardReview(BaseModel):
    state: ReviewState


async def _mindmap_events(asset_id: str):
    yield {'type': 'stage', 'stage': 'preparing'}
    asset = await assets.get(asset_id)
    if asset is None:
        raise mindmap.MindmapError(404, '找不到这个资产。')
    rows = await content.list_segments(asset_id)
    async with aclosing(mindmap.generate_events(asset_id, asset['title'], rows)) as events:
        async for stage, document in events:
            if stage != 'document':
                if stage != 'preparing':
                    yield {'type': 'stage', 'stage': stage}
                continue
            yield {'type': 'stage', 'stage': 'saving'}
            path = knowledge_pipeline.mindmap_path(asset_id)
            mindmap.save(document, path)
            artifact = await content.upsert_mindmap_artifact(asset_id, str(path))
            await knowledge_pipeline.clear_failure(asset_id, 'mindmap')
            await knowledge.schedule(asset_id)
            yield {'type': 'done', 'document': document, 'artifact': artifact}


@router.post("/{asset_id}/mindmap/generate/stream")
async def stream_mindmap(asset_id: str):
    async def stream():
        def frame(event):
            return 'data: ' + json.dumps(event, ensure_ascii=False) + '\n\n'

        try:
            async with asyncio.timeout(200), aclosing(_mindmap_events(asset_id)) as events:
                async for event in events:
                    if event['type'] == 'done':
                        event = {'type': 'done', 'document': event['document']}
                    yield frame(event)
        except TimeoutError:
            yield frame({'type': 'error', 'content': '生成导图超时，请重试。'})
        except mindmap.MindmapError as exc:
            yield frame({'type': 'error', 'content': str(exc)})
        except OSError:
            yield frame({'type': 'error', 'content': '导图保存失败，请重试。'})

    return StreamingResponse(stream(), media_type='text/event-stream',
                             headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})


async def _visible(asset_id: str) -> None:
    if await assets.get(asset_id) is None:
        raise HTTPException(404, '找不到这个资产。')


@router.get("/{asset_id}/summary")
async def get_summary(asset_id: str):
    """Live notes and the final summary; starts one for a transcribed asset that has none."""
    await _visible(asset_id)
    return await live_summary.snapshot(asset_id)


@router.post("/{asset_id}/summary/regenerate")
async def regenerate_summary(asset_id: str):
    await _visible(asset_id)
    if not get_openai_config().is_configured:
        raise HTTPException(503, '请先在设置中配置大模型。')
    return await live_summary.regenerate(asset_id)


@router.get("/{asset_id}/summary/stream")
async def stream_summary(asset_id: str):
    """Server-sent snapshots until the summary is done; notes stream in as they are written."""
    await _visible(asset_id)

    async def stream():
        version = -1
        yield 'retry: 1500\n\n'
        while True:
            value = await live_summary.changes(asset_id, version)
            if value is None:
                yield ': heartbeat\n\n'
                continue
            version = value['version']
            yield 'data: ' + json.dumps(value, ensure_ascii=False) + '\n\n'
            if value['status'] != 'running':
                return

    return StreamingResponse(stream(), media_type='text/event-stream',
                             headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})


@router.post("/{asset_id}/flashcards/generate")
async def generate_flashcards(asset_id: str):
    """Model-distilled cards when a model is configured; transcript cards only offline."""
    if get_openai_config().is_configured:
        try:
            result = await generate_ai_flashcards(asset_id)
        except AssetCardsError as exc:
            status = {"asset_not_found": 404, "transcript_not_ready": 409, "model_timeout": 504}.get(exc.code, 502)
            raise HTTPException(status_code=status, detail=str(exc)) from exc
        await knowledge_pipeline.clear_failure(asset_id, "cards")
        await knowledge.schedule(asset_id)
        return result
    try:
        result = await generate_basic_flashcards(asset_id)
    except AssetCardsError as exc:
        status = 404 if exc.code == "asset_not_found" else 409
        raise HTTPException(status_code=status, detail=str(exc)) from exc
    await knowledge_pipeline.clear_failure(asset_id, "cards")
    await knowledge.schedule(asset_id)
    return {**result, "mode": "basic", "warning": "还没有配置大模型，先从原文摘取了句子卡片；配置模型后点「重新提炼」。"}


async def _prepare_question(asset_id: str, payload: Question):
    try:
        return await asset_qa.prepare(asset_id, payload.question)
    except asset_qa.QuestionError as exc:
        raise HTTPException(exc.status, str(exc)) from None


@router.get("/{asset_id}/questions")
async def list_questions(asset_id: str):
    if await assets.get(asset_id) is None:
        raise HTTPException(404, '找不到这个资产。')
    return {'messages': await qa_history.messages(asset_id)}


@router.post("/{asset_id}/questions")
async def ask_asset(asset_id: str, payload: Question):
    ctx = await _prepare_question(asset_id, payload)
    try:
        async with aclosing(asset_qa.events(ctx)) as events:
            async for event in events:
                if event['type'] == 'done':
                    return {'answer': event['answer'], 'citations': event['citations']}
    except asset_qa.QuestionError as exc:
        raise HTTPException(exc.status, str(exc)) from None


@router.post("/{asset_id}/questions/stream")
async def stream_asset_question(asset_id: str, payload: Question):
    ctx = await _prepare_question(asset_id, payload)

    async def stream():
        try:
            async with aclosing(asset_qa.events(ctx)) as events:
                async for event in events:
                    yield 'data: ' + json.dumps(event, ensure_ascii=False) + '\n\n'
        except asset_qa.QuestionError as exc:
            yield 'data: ' + json.dumps({'type': 'error', 'content': str(exc)}, ensure_ascii=False) + '\n\n'
        except Exception:
            yield 'data: ' + json.dumps({'type': 'error', 'content': '未能完成并保存问答，请重试。'}, ensure_ascii=False) + '\n\n'

    return StreamingResponse(stream(), media_type='text/event-stream',
                             headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})


@router.post("/{asset_id}/highlights", status_code=201)
async def create_highlight(asset_id: str, payload: Highlight):
    if await assets.get(asset_id) is None:
        raise HTTPException(status_code=404, detail="Asset not found")
    if payload.end_ms <= payload.start_ms:
        raise HTTPException(status_code=422, detail="end_ms must be greater than start_ms")
    highlight = await content.create_highlight(asset_id, **payload.model_dump())
    await knowledge.schedule(asset_id)
    return highlight


@router.post("/{asset_id}/flashcards", status_code=201)
async def create_flashcard(asset_id: str, payload: Flashcard):
    if await assets.get(asset_id) is None:
        raise HTTPException(status_code=404, detail="Asset not found")
    card = await content.create_flashcard(asset_id, **payload.model_dump())
    await knowledge.schedule(asset_id)
    return card


@router.post("/{asset_id}/flashcards/{card_id}/review")
async def review_flashcard(asset_id: str, card_id: str, payload: FlashcardReview):
    if await assets.get(asset_id) is None:
        raise HTTPException(status_code=404, detail="Asset not found")
    cards = await content.list_flashcards(asset_id)
    if not any(card["id"] == card_id for card in cards):
        raise HTTPException(status_code=404, detail="Flashcard not found")
    current = next((card for card in cards if card["id"] == card_id), None)
    next_at, streak = review.schedule(payload.state.value, int((current or {}).get("review_streak") or 0))
    card = await content.review_flashcard(card_id, payload.state, next_review_at=next_at, streak=streak)
    if card is None:
        raise HTTPException(status_code=404, detail="Flashcard not found")
    card["review_hint"] = review.describe(card["next_review_at"], card["review_state"])
    return card
