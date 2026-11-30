"""Serve bounded raster covers from known platform CDNs, including legacy BV/av records."""
import asyncio
import json
import re
from urllib.parse import urlsplit, urlunsplit

import httpx
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response

router = APIRouter(prefix='/api', tags=['media'])
BILI_CDNS = {'i0.hdslb.com', 'i1.hdslb.com', 'i2.hdslb.com'}
IMAGE_HOSTS = BILI_CDNS | {
    'i.ytimg.com', 'i1.ytimg.com', 'i2.ytimg.com', 'i3.ytimg.com', 'i4.ytimg.com',
    'img.youtube.com', 'yt3.ggpht.com', 'yt3.googleusercontent.com',
}
BILI_VIEW = 'https://api.bilibili.com/x/web-interface/view'
MAX_IMAGE = 4 * 1024 * 1024
MAX_METADATA = 256 * 1024
RASTER_TYPES = {'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'}


def _cdn_url(value: str, hosts: set[str]) -> str:
    if not isinstance(value, str) or len(value) > 2048 or any(c.isspace() or ord(c) < 32 for c in value):
        raise ValueError('Invalid cover URL')
    parsed = urlsplit('https:' + value if value.startswith('//') else value)
    if (parsed.scheme not in ('http', 'https') or parsed.netloc.lower() != parsed.hostname
            or parsed.hostname not in hosts):
        raise ValueError('Unknown cover origin')
    return urlunsplit(('https', parsed.hostname, parsed.path, parsed.query, ''))


async def _read(client, url, *, types, limit, referer):
    async with client.stream('GET', url, follow_redirects=False, headers={'Referer': referer}) as res:
        mime = res.headers.get('content-type', '').split(';', 1)[0].strip().lower()
        if res.status_code != 200 or mime not in types or res.headers.get('content-encoding', 'identity').lower() != 'identity':
            raise ValueError('Invalid upstream response')
        declared = res.headers.get('content-length')
        if declared is not None and not 0 < int(declared) <= limit:
            raise ValueError('Invalid response size')
        body = bytearray()
        async for chunk in res.aiter_raw():
            if len(chunk) > limit - len(body):
                raise ValueError('Response too large')
            body.extend(chunk)
        return bytes(body), mime


def _is_raster(data: bytes, mime: str) -> bool:
    if mime == 'image/webp':
        return data.startswith(b'RIFF') and data[8:12] == b'WEBP'
    if mime == 'image/avif':
        return data[4:8] == b'ftyp' and data[8:12] in (b'avif', b'avis')
    signatures = {'image/jpeg': (bytes.fromhex('ffd8ff'),), 'image/png': (bytes.fromhex('89504e470d0a1a0a'),),
                  'image/gif': (b'GIF87a', b'GIF89a')}
    return data.startswith(signatures[mime])


async def _fetch(url: str | None, bili_id: str | None):
    async with httpx.AsyncClient(timeout=6, headers={'Accept-Encoding': 'identity', 'User-Agent': 'Mozilla/5.0'}) as client:
        if bili_id is not None:
            query = 'bvid=' + bili_id if bili_id.startswith('BV') else 'aid=' + bili_id[2:]
            raw, _ = await _read(client, BILI_VIEW + '?' + query, types={'application/json'},
                                 limit=MAX_METADATA, referer='https://www.bilibili.com/')
            result = json.loads(raw)
            if not isinstance(result, dict) or result.get('code') != 0 or not isinstance(result.get('data'), dict):
                raise ValueError('No video metadata')
            url = _cdn_url(result['data'].get('pic'), BILI_CDNS)
        referer = 'https://www.bilibili.com/' if urlsplit(url).hostname in BILI_CDNS else 'https://www.youtube.com/'
        data, mime = await _read(client, url, types=RASTER_TYPES, limit=MAX_IMAGE, referer=referer)
        if not _is_raster(data, mime):
            raise ValueError('Invalid image data')
        return Response(data, media_type=mime, headers={'Cache-Control': 'public, max-age=3600',
                                                       'X-Content-Type-Options': 'nosniff'})


@router.get('/proxy-image')
async def proxy_image(url: str | None = Query(None, max_length=2048), bili_id: str | None = Query(None, max_length=24)):
    if (url is None) == (bili_id is None):
        raise HTTPException(400, '请选择图片地址或 B 站视频编号')
    if url is not None:
        try:
            url = _cdn_url(url, IMAGE_HOSTS)
        except ValueError:
            raise HTTPException(400, '不支持的图片来源') from None
    elif not re.fullmatch(r'BV[A-Za-z0-9]{10}|av[1-9][0-9]{0,18}', bili_id):
        raise HTTPException(400, '无效的 B 站视频编号')
    try:
        return await asyncio.wait_for(_fetch(url, bili_id), timeout=12)
    except (ValueError, httpx.HTTPError, asyncio.TimeoutError):
        raise HTTPException(502, '图片暂时无法加载') from None
