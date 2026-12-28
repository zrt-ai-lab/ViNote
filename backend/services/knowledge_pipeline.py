"""Grow AI knowledge outputs from a finished transcript in the background.

Transcription commits deterministic cards first, so an asset is useful offline.
When a model is configured, this pipeline then writes model-authored cards and a
mindmap, and the asset detail reports which outputs are still being prepared.
"""
import asyncio
import logging
import re

from backend.config.ai_config import get_openai_config
from backend.config.settings import PROJECT_ROOT
from backend.repositories import assets, content, pipeline as pipeline_repo
from backend.services import asset_cards, knowledge, mindmap

logger = logging.getLogger(__name__)

_pending: dict[str, set[str]] = {}
_tasks: set[asyncio.Task] = set()


def pending(asset_id: str) -> list[str]:
    return sorted(_pending.get(asset_id, ()))


def _failure_text(exc: BaseException) -> str:
    if isinstance(exc, (asyncio.TimeoutError, TimeoutError)):
        return '模型响应超时'
    message = re.sub(r'https?://\S+', '<链接>', ' '.join(str(exc).split()))
    return (message or type(exc).__name__)[:200]


async def failures(asset_id: str) -> dict[str, str]:
    """Last automatic generation error per stage ('cards' / 'mindmap') for the asset page."""
    try:
        rows = await pipeline_repo.list_failures(asset_id)
    except Exception:
        return {}
    return {row['stage']: row['error'] for row in rows}


async def clear_failure(asset_id: str, stage: str) -> None:
    try:
        await pipeline_repo.clear_failure(asset_id, stage)
    except Exception as exc:
        logger.warning('知识产物失败状态清理失败: asset_id=%s (%s)', asset_id, type(exc).__name__)


async def _record_failure(asset_id: str, stage: str, exc: BaseException) -> None:
    try:
        await pipeline_repo.record_failure(asset_id, stage, _failure_text(exc))
    except Exception as db_exc:
        logger.warning('知识产物失败状态保存失败: asset_id=%s (%s)', asset_id, type(db_exc).__name__)


def mindmap_path(asset_id: str):
    return PROJECT_ROOT / 'temp' / 'artifacts' / asset_id / 'mindmap-v2.json'


async def generate_mindmap(asset_id: str) -> dict:
    asset = await assets.get(asset_id)
    if asset is None:
        raise mindmap.MindmapError(404, '找不到这个资产。')
    rows = await content.list_segments(asset_id)
    document = None
    async for stage, value in mindmap.generate_events(asset_id, asset['title'], rows):
        if stage == 'document':
            document = value
    if document is None:
        raise mindmap.MindmapError(502, '模型未生成可用的导图')
    path = mindmap_path(asset_id)
    mindmap.save(document, path)
    await content.upsert_mindmap_artifact(asset_id, str(path))
    return document


async def _run(asset_id: str, with_mindmap: bool) -> None:
    try:
        try:
            result = await asset_cards.generate_ai_flashcards(asset_id)
            logger.info('AI cards ready: asset_id=%s created=%s', asset_id, result['created_count'])
            await clear_failure(asset_id, 'cards')
        except Exception as exc:
            logger.warning('AI cards skipped: asset_id=%s (%s)', asset_id, type(exc).__name__)
            await _record_failure(asset_id, 'cards', exc)
        finally:
            _pending.get(asset_id, set()).discard('cards')
        if with_mindmap:
            try:
                async with asyncio.timeout(200):
                    await generate_mindmap(asset_id)
                await clear_failure(asset_id, 'mindmap')
            except Exception as exc:
                logger.warning('Auto mindmap skipped: asset_id=%s (%s)', asset_id, type(exc).__name__)
                await _record_failure(asset_id, 'mindmap', exc)
    finally:
        _pending.pop(asset_id, None)
        # Cards and the mindmap are new knowledge forms: refresh the search index.
        try:
            await knowledge.schedule(asset_id, delay=0.5)
        except Exception as exc:
            logger.warning('知识库索引未触发: asset_id=%s (%s)', asset_id, type(exc).__name__)


async def schedule(asset_id: str) -> None:
    """Start the pipeline once per asset; a no-op without a configured model."""
    if asset_id in _pending or not get_openai_config().is_configured:
        return
    artifacts = await content.list_artifacts(asset_id)
    with_mindmap = not any(item['kind'] == 'mindmap' and item['version'] == 2 for item in artifacts)
    _pending[asset_id] = {'cards', 'mindmap'} if with_mindmap else {'cards'}
    task = asyncio.create_task(_run(asset_id, with_mindmap))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)
