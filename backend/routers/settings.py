"""Local, redacted runtime settings for the ViNote desktop UI."""
import os
from urllib.parse import urlsplit, urlunsplit

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, field_validator

from backend.config.settings import get_settings
from backend.config.ai_config import (
    get_openai_config,
    get_openai_config_source,
    save_openai_config,
)

router = APIRouter(prefix="/api/v2/settings", tags=["settings"])


def _normalise_base_url(value: str) -> str:
    value = value.strip().rstrip('/')
    parsed = urlsplit(value)
    if parsed.scheme not in {'http', 'https'} or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError('API 地址必须是 http(s) URL，且不能包含账号密码')
    if parsed.query or parsed.fragment:
        raise ValueError('API 地址不能包含 query 或 fragment')
    return urlunsplit((parsed.scheme, parsed.netloc, parsed.path.rstrip('/'), '', ''))


class AISettingsUpdate(BaseModel):
    base_url: str = Field(min_length=1, max_length=2048)
    model: str = Field(min_length=1, max_length=256)
    reasoning_effort: str | None = Field(default=None, max_length=32)
    api_key: str | None = Field(default=None, max_length=4096)
    clear_api_key: bool = False
    # Knowledge-base vectors: '' auto-detects an embedding model, 'off' keeps BM25 only.
    embedding_model: str | None = Field(default=None, max_length=256)

    @field_validator('base_url')
    @classmethod
    def validate_base_url(cls, value: str) -> str:
        return _normalise_base_url(value)

    @field_validator('model')
    @classmethod
    def validate_model(cls, value: str) -> str:
        value = value.strip()
        if not value or any(ord(char) < 32 for char in value):
            raise ValueError('模型名称不能为空')
        return value


class AISettingsTest(BaseModel):
    base_url: str = Field(min_length=1, max_length=2048)
    model: str = Field(min_length=1, max_length=256)
    api_key: str | None = Field(default=None, max_length=4096)

    @field_validator('base_url')
    @classmethod
    def validate_base_url(cls, value: str) -> str:
        return _normalise_base_url(value)


class AIModelsRequest(BaseModel):
    base_url: str = Field(min_length=1, max_length=2048)
    api_key: str | None = Field(default=None, max_length=4096)

    @field_validator('base_url')
    @classmethod
    def validate_base_url(cls, value: str) -> str:
        return _normalise_base_url(value)


def _public_settings() -> dict:
    config = get_openai_config()
    return {
        'configured': config.is_configured,
        'base_url': config.base_url,
        'model': config.model,
        'reasoning_effort': config.reasoning_effort,
        'embedding_model': config.embedding_model,
        'api_key_saved': bool(config.api_key),
        'source': get_openai_config_source(),
    }


@router.get('/ai')
async def get_ai_settings():
    return _public_settings()


@router.put('/ai')
async def update_ai_settings(payload: AISettingsUpdate):
    current = get_openai_config()
    if not payload.api_key and not current.api_key and not payload.clear_api_key:
        raise HTTPException(status_code=422, detail='请填写 API Key')
    if payload.clear_api_key and not payload.api_key:
        saved_key = None
    else:
        saved_key = payload.api_key or current.api_key
    save_openai_config(
        base_url=payload.base_url,
        model=payload.model,
        reasoning_effort=payload.reasoning_effort,
        api_key=saved_key,
        clear_api_key=payload.clear_api_key,
        embedding_model=payload.embedding_model,
    )
    return _public_settings()


@router.post('/ai/test')
async def test_ai_settings(payload: AISettingsTest):
    current = get_openai_config()
    api_key = payload.api_key or current.api_key
    if not api_key:
        raise HTTPException(status_code=422, detail='请填写 API Key')
    url = payload.base_url.rstrip('/') + '/models'
    try:
        async with httpx.AsyncClient(timeout=12, follow_redirects=False) as client:
            response = await client.get(url, headers={'Authorization': 'Bearer ' + api_key, 'Accept': 'application/json'})
    except (httpx.HTTPError, OSError):
        raise HTTPException(status_code=502, detail='无法连接模型服务，请检查 API 地址') from None
    if response.status_code in {401, 403}:
        raise HTTPException(status_code=502, detail='模型服务已连接，但 API Key 无效或无权限')
    if response.status_code >= 400:
        raise HTTPException(status_code=502, detail=f'模型服务返回 HTTP {response.status_code}，请检查 API 地址和模型网关配置')
    return {'ok': True, 'message': '模型服务连接成功', 'model': payload.model}


@router.post('/ai/models')
async def list_ai_models(payload: AIModelsRequest):
    """Read model IDs from an OpenAI-compatible gateway without exposing the key."""
    current = get_openai_config()
    api_key = payload.api_key or current.api_key
    if not api_key:
        raise HTTPException(status_code=422, detail='请先填写 API Key 或保存配置')
    url = payload.base_url.rstrip('/') + '/models'
    try:
        async with httpx.AsyncClient(timeout=12, follow_redirects=False) as client:
            response = await client.get(url, headers={'Authorization': 'Bearer ' + api_key, 'Accept': 'application/json'})
    except (httpx.HTTPError, OSError):
        raise HTTPException(status_code=502, detail='无法连接模型服务，请检查 API 地址') from None
    if response.status_code in {401, 403}:
        raise HTTPException(status_code=502, detail='模型服务已连接，但 API Key 无效或无权限')
    if response.status_code >= 400:
        raise HTTPException(status_code=502, detail=f'模型服务返回 HTTP {response.status_code}')
    try:
        body = response.json()
    except ValueError:
        raise HTTPException(status_code=502, detail='模型服务返回了无法解析的数据') from None
    raw_models = body.get('data') if isinstance(body, dict) else None
    if not isinstance(raw_models, list):
        raw_models = body.get('models') if isinstance(body, dict) else None
    models = sorted({
        item.get('id').strip()
        for item in (raw_models or [])
        if isinstance(item, dict) and isinstance(item.get('id'), str) and item.get('id').strip()
    })
    if not models:
        raise HTTPException(status_code=502, detail='模型服务没有返回可用模型列表，请手动输入模型名称')
    return {'models': models}


# ---------------------------------------------------------------------------
# Platform cookies: optional, pasted in the UI, stored only under temp/.

COOKIE_PLATFORMS = {
    'bilibili': ('.bilibili.com', ('bilibili.com', 'www.bilibili.com', 'api.bilibili.com')),
    'douyin': ('.douyin.com', ('douyin.com', 'www.douyin.com')),
}


class CookieUpdate(BaseModel):
    content: str = Field(min_length=1, max_length=40000)


def _cookie_path(platform: str):
    from backend.config.settings import get_settings

    if platform not in COOKIE_PLATFORMS:
        raise HTTPException(status_code=404, detail='不支持这个平台的 Cookie')
    return get_settings().BILIBILI_COOKIES if platform == 'bilibili' else get_settings().DOUYIN_COOKIES


def _netscape_cookie_file(raw: str, platform: str) -> str:
    """Accept a Netscape cookies.txt export or a browser "name=value; ..." header."""
    domain, hosts = COOKIE_PLATFORMS[platform]
    text = raw.replace('\r', '').strip()
    rows: list[str] = []
    if '\t' in text:
        for line in text.split('\n'):
            line = line.strip()
            if not line:
                continue
            body = line[len('#HttpOnly_'):] if line.startswith('#HttpOnly_') else line
            if body.startswith('#'):
                continue
            parts = body.split('\t')
            if len(parts) >= 7 and parts[0].lstrip('.').lower() in hosts and parts[5]:
                rows.append(line)
    else:
        for pair in text.removeprefix('Cookie:').split(';'):
            name, sep, value = pair.strip().partition('=')
            name, value = name.strip(), value.strip()
            if not sep or not name or any(c in name + value for c in '\t\n'):
                continue
            rows.append('\t'.join((domain, 'TRUE', '/', 'FALSE', '0', name, value)))
    if not rows:
        raise HTTPException(status_code=422, detail='没有识别到 Cookie：请粘贴 cookies.txt 导出内容，或浏览器请求头里的 Cookie 值')
    return '# Netscape HTTP Cookie File\n' + '\n'.join(rows) + '\n'


def _cookie_status() -> dict:
    return {platform: _cookie_path(platform).is_file() and _cookie_path(platform).stat().st_size > 0
            for platform in COOKIE_PLATFORMS}


@router.get('/cookies')
async def get_cookie_settings():
    return _cookie_status()


@router.put('/cookies/{platform}')
async def save_cookie_settings(platform: str, payload: CookieUpdate):
    path = _cookie_path(platform)
    temporary = path.with_suffix('.tmp')
    temporary.write_text(_netscape_cookie_file(payload.content, platform), encoding='utf-8')
    try:
        os.chmod(temporary, 0o600)
    except OSError:
        pass
    temporary.replace(path)
    return _cookie_status()


@router.delete('/cookies/{platform}')
async def clear_cookie_settings(platform: str):
    _cookie_path(platform).unlink(missing_ok=True)
    return _cookie_status()
