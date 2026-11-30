import json
import logging

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse

from backend.agent_runtime.harness import AgentCleanupError
from backend.services import search_session_repository as sessions
from backend.services.import_video import import_result
from backend.services.search_providers.manager import SearchProviderManager
from backend.services.search_session_repository import validate_session_id
from backend.services.video_search_agent import VideoSearchAgent

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v2/search")
_agent: VideoSearchAgent | None = None


def internal_error(message: str) -> HTTPException:
    return HTTPException(status_code=500, detail=message)


def get_agent() -> VideoSearchAgent:
    global _agent
    if _agent is None:
        _agent = VideoSearchAgent(SearchProviderManager())
    return _agent


async def _body(request: Request) -> dict:
    try:
        data = await request.json()
    except (ValueError, UnicodeError):
        raise HTTPException(status_code=400, detail="请求必须是 JSON 对象") from None
    if not isinstance(data, dict):
        raise HTTPException(status_code=400, detail="请求必须是 JSON 对象")
    return data


def _session_id(value):
    try:
        return validate_session_id(value)
    except ValueError:
        raise HTTPException(status_code=400, detail="会话标识格式不正确") from None


@router.get("/sessions")
async def search_agent_sessions(limit: int = 8):
    try:
        return await sessions.list_recent(limit)
    except Exception as exc:
        logger.warning("Agent session list failed (%s)", type(exc).__name__)
        raise internal_error("读取会话列表失败")


@router.post("/sessions/delete")
async def delete_search_sessions(request: Request):
    """Body: {"session_ids": [...]} deletes those sessions; {"all": true} clears every session."""
    data = await _body(request)
    if data.get('all') is True:
        ids = None
    else:
        ids = data.get('session_ids')
        if not isinstance(ids, list) or not 1 <= len(ids) <= 500 or not all(isinstance(item, str) for item in ids):
            raise HTTPException(status_code=400, detail="请选择要删除的会话")
        ids = [_session_id(item) for item in dict.fromkeys(ids)]
    deleted = await get_agent().delete_conversations(ids)
    return {"deleted": deleted}


@router.delete("/sessions/{session_id}", status_code=204)
async def delete_search_session(session_id: str):
    await get_agent().delete_conversations([_session_id(session_id)])


@router.post("/sessions/{session_id}/messages")
async def search_agent_chat(session_id: str, request: Request):
    try:
        data = await _body(request)
        message = data.get("message", "")
        session_id = _session_id(session_id)

        if not isinstance(message, str) or not message.strip() or len(message) > 8000:
            raise HTTPException(status_code=400, detail="请输入 1–8000 字的消息")
        message = message.strip()
        if not get_agent().is_available():
            raise HTTPException(status_code=503, detail="AI服务暂时不可用，请稍后重试")

        async def event_generator():
            try:
                async for event in get_agent().process_message(message, session_id):
                    yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
            except Exception as e:
                logger.warning("Agent chat failed (%s)", type(e).__name__)
                yield f"data: {json.dumps({'type': 'error', 'content': '搜索对话失败，请重试'}, ensure_ascii=False)}\n\n"

        return StreamingResponse(
            event_generator(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.warning("Agent request failed (%s)", type(e).__name__)
        raise internal_error("搜索对话处理失败")


@router.post("/sessions/{session_id}/clear")
async def search_agent_clear_session(session_id: str, request: Request):
    try:
        await _body(request)
        session_id = _session_id(session_id)
        await get_agent().clear_conversation(session_id)
        logger.info(f"已清空会话: {session_id}")
        return {"message": "会话已清空", "session_id": session_id}
    except HTTPException:
        raise
    except ValueError:
        raise HTTPException(status_code=409, detail="会话正在清空，请稍后重试") from None
    except AgentCleanupError:
        raise HTTPException(status_code=503, detail="会话清理未完成，请重启服务后重试") from None
    except Exception as e:
        logger.warning("Agent clear failed (%s)", type(e).__name__)
        raise internal_error("清空搜索会话失败")


@router.get("/sessions/{session_id}")
async def search_agent_session(session_id: str):
    session_id = _session_id(session_id)
    try:
        return await get_agent().get_conversation(session_id)
    except Exception as exc:
        logger.warning("Agent session read failed (%s)", type(exc).__name__)
        raise internal_error("读取搜索会话失败")


@router.post("/sessions/{session_id}/import")
async def import_search_result(session_id: str, request: Request):
    data = await _body(request)
    index = data.get("video_index")
    if type(index) is not int or index < 0:
        raise HTTPException(status_code=400, detail="video_index 不正确")
    record = await sessions.get(_session_id(session_id))
    if record is None or index >= len(record["videos"]):
        raise HTTPException(status_code=404, detail="搜索结果不存在")
    video = record['videos'][index]
    if 'expected_url' in data and data['expected_url'] != video.get('url'):
        raise HTTPException(409, '当前结果已更新，请在最新回复中选择视频')
    try:
        return await import_result(video)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
