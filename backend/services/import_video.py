"""Import one video or a whole multi-part course from a pasted link."""
import logging

from backend.repositories import assets, jobs
from backend.services.v2_ingestion import schedule_job
from backend.services.video_link import normalize_source_url, part_url, platform_of, supported, video_key

logger = logging.getLogger(__name__)

MAX_SERIES_ITEMS = 200


class ImportError_(ValueError):
    """A link that cannot be imported, with a message safe to show in the UI."""


def supported_url(url: str | None) -> bool:
    return supported(url)


def _require(url: str | None) -> str:
    url = normalize_source_url(url)
    if not supported(url):
        raise ImportError_('目前支持 B 站、YouTube 和抖音的视频链接，请换一个链接')
    return url


async def start_url_job(asset: dict) -> dict:
    url = _require(asset.get('source_uri'))
    job = await jobs.create(asset['id'], 'transcribe')
    schedule_job(job, url, is_url=True)
    return job


async def ensure_asset(url: str, title: str | None = None) -> tuple[dict, bool]:
    """Return (asset, already_exists). The same video is never imported twice."""
    url = _require(url)
    existing = await assets.find_by_source(url)
    if existing is not None:
        return existing, True
    asset = await assets.create(
        (title or url)[:500], 'url', source_uri=url,
        platform=platform_of(url), platform_video_id=video_key(url),
    )
    return asset, False


async def import_result(video: dict) -> dict:
    """Import a search result; an existing asset is reused instead of transcribed twice."""
    asset, duplicate = await ensure_asset(video.get('url') or '', video.get('title'))
    if duplicate:
        return {'asset_id': asset['id'], 'job_id': None, 'title': asset['title'],
                'url': asset['source_uri'], 'duplicate': True}
    job = await start_url_job(asset)
    return {'asset_id': asset['id'], 'job_id': job['id'], 'title': asset['title'],
            'url': asset['source_uri'], 'duplicate': False}


async def import_many(items: list[dict]) -> dict:
    """Import the chosen parts of a course. Existing parts are reported, not re-transcribed."""
    if not items:
        raise ImportError_('请至少选择一集')
    if len(items) > MAX_SERIES_ITEMS:
        raise ImportError_(f'一次最多导入 {MAX_SERIES_ITEMS} 集')
    created: list[dict] = []
    for item in items:
        asset, duplicate = await ensure_asset(item.get('url') or '', item.get('title'))
        if not duplicate:
            await start_url_job(asset)
        created.append({'asset_id': asset['id'], 'title': asset['title'], 'duplicate': duplicate})
    return {
        'created': sum(1 for item in created if not item['duplicate']),
        'skipped': sum(1 for item in created if item['duplicate']),
        'assets': created,
    }


class _QuietLog:
    def debug(self, *_args): pass
    info = warning = error = debug


def cookiefile_for(url: str | None):
    """Cookies belong to one platform; never hand Bilibili's jar to Douyin or the reverse."""
    from backend.config.settings import get_settings

    settings = get_settings()
    platform = platform_of(url)
    path = settings.BILIBILI_COOKIES if platform == 'bilibili' else settings.DOUYIN_COOKIES if platform == 'douyin' else None
    if path is not None and path.is_file():
        return path
    return None


def cookie_hint(url: str | None) -> str:
    platform = platform_of(url)
    name = {'bilibili': 'B 站', 'douyin': '抖音'}.get(platform or '', '平台')
    return f'{name}需要 Cookies 才能读取：打开「设置」→「平台 Cookie」填入后重试' 


def _probe_options(url: str) -> dict:
    options = dict(quiet=True, logger=_QuietLog(), socket_timeout=15, retries=1,
                   extractor_retries=1, noplaylist=False, extract_flat='in_playlist')
    cookies = cookiefile_for(url)
    if cookies is not None:
        options['cookiefile'] = str(cookies)
    return options


BILIBILI_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) '
                  'Chrome/124.0 Safari/537.36',
    'Referer': 'https://www.bilibili.com/',
}


def _bilibili_cookie_dict() -> dict:
    from backend.config.settings import get_settings

    path = get_settings().BILIBILI_COOKIES
    jar: dict[str, str] = {}
    if not path.is_file():
        return jar
    try:
        for line in path.read_text(encoding='utf-8').splitlines():
            body = line[len('#HttpOnly_'):] if line.startswith('#HttpOnly_') else line
            if not body.strip() or body.startswith('#'):
                continue
            parts = body.split('	')
            if len(parts) >= 7:
                jar[parts[5]] = parts[6]
    except OSError:
        pass
    return jar


def _bilibili_parts(url: str, limit: int = MAX_SERIES_ITEMS) -> dict | None:
    """One request gives every part of a Bilibili video, with its real title and length."""
    import requests

    key = video_key(url) or ''
    if not key.startswith('bili:'):
        return None
    identifier = key.split(':')[1]
    params = {'aid': identifier[2:]} if identifier.lower().startswith('av') else {'bvid': identifier}
    try:
        response = requests.get('https://api.bilibili.com/x/web-interface/view', params=params,
                                headers=BILIBILI_HEADERS, cookies=_bilibili_cookie_dict(), timeout=12)
        payload = response.json()
    except (requests.RequestException, ValueError, OSError):
        return None
    data = payload.get('data') if isinstance(payload, dict) and payload.get('code') == 0 else None
    if not isinstance(data, dict):
        return None
    title = str(data.get('title') or '').strip()
    pages = [page for page in data.get('pages') or [] if isinstance(page, dict)]
    if not pages:
        return None
    if len(pages) == 1:
        page = pages[0]
        return {'kind': 'single', 'title': title or url, 'items': [{
            'index': 1, 'title': title or url, 'url': url,
            'duration_ms': int(page.get('duration') or data.get('duration') or 0) * 1000,
        }]}
    items = []
    for page in pages[:limit]:
        number = int(page.get('page') or len(items) + 1)
        items.append({
            'index': len(items) + 1,
            'title': str(page.get('part') or f'第 {number} 集')[:300],
            'url': part_url(url, number),
            'duration_ms': int(page.get('duration') or 0) * 1000,
        })
    return {'kind': 'series', 'title': title or items[0]['title'], 'items': items}


def _probe(url: str, limit: int = MAX_SERIES_ITEMS) -> dict:
    """Ask the platform what is behind a link: one video, several parts, or a collection."""
    if platform_of(url) == 'douyin':
        # yt-dlp's Douyin extractor now needs signed cookies; the browser path does not.
        from backend.services import douyin_web

        try:
            info = douyin_web.detail(url)
        except douyin_web.DouyinError as exc:
            # Missing browser, live room or blocked page: the message is the guidance.
            raise ImportError_(str(exc)) from None
        return {'kind': 'single', 'title': info['title'], 'items': [{
            'index': 1, 'title': info['title'], 'url': url,
            'duration_ms': info.get('duration_ms'),
        }]}
    import yt_dlp

    with yt_dlp.YoutubeDL(_probe_options(url)) as ydl:
        info = ydl.extract_info(url, download=False)
    if not isinstance(info, dict):
        raise ImportError_('读取不到这个链接的内容，请确认链接可以公开访问')
    entries = info.get('entries')
    if info.get('_type') not in ('playlist', 'multi_video') or not entries:
        return {'kind': 'single', 'title': info.get('title') or url, 'items': [{
            'index': 1, 'title': info.get('title') or url, 'url': url,
            'duration_ms': int((info.get('duration') or 0) * 1000),
        }]}
    items = []
    for index, entry in enumerate(entries, 1):
        if not isinstance(entry, dict):
            continue
        target = entry.get('webpage_url') or entry.get('url')
        if not isinstance(target, str) or not target.startswith('http'):
            continue
        title = entry.get('title') or f'第 {index} 集'
        items.append({
            'index': len(items) + 1, 'title': str(title)[:300], 'url': target,
            'duration_ms': int((entry.get('duration') or 0) * 1000),
        })
        if len(items) >= limit:
            break
    if not items:
        raise ImportError_('这个合集里没有可导入的视频')
    return {'kind': 'series', 'title': info.get('title') or items[0]['title'], 'items': items}


async def preview(url: str | None) -> dict:
    """Describe a link before importing it, marking the parts already in the library."""
    import asyncio

    url = _require(url)
    try:
        async with asyncio.timeout(60):
            result = await asyncio.to_thread(_bilibili_parts, url.strip())
            if result is None:
                result = await asyncio.to_thread(_probe, url.strip())
    except TimeoutError:
        raise ImportError_('读取这个链接超时，请稍后重试') from None
    except ImportError_:
        raise
    except Exception as exc:
        logger.info('Link preview failed (%s)', type(exc).__name__)
        if 'cookie' in str(exc).lower():
            raise ImportError_(cookie_hint(url)) from None
        raise ImportError_('读取不到这个链接的内容，请确认链接可以公开访问') from None
    for item in result['items']:
        existing = await assets.find_by_source(item['url'])
        item['exists'] = existing is not None
        item['asset_id'] = existing['id'] if existing else None
    return result
