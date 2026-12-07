"""Canonical identity for a video link so the same video is only imported once."""
import re
from urllib.parse import parse_qs, urlsplit

# Short links resolve to the same video as their long form, but their code is
# only known after the platform answers, so they get their own stable key.
BILIBILI_HOSTS = {'bilibili.com', 'www.bilibili.com', 'm.bilibili.com', 'b23.tv'}
YOUTUBE_HOSTS = {'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'}
DOUYIN_HOSTS = {'douyin.com', 'www.douyin.com', 'v.douyin.com', 'www.iesdouyin.com', 'iesdouyin.com'}
SERIES_HOSTS = {'space.bilibili.com'}


def normalize_source_url(value: str | None) -> str | None:
    """Extract a supported platform URL from a copied share sentence."""
    text = (value or '').strip().replace('\\/', '/')
    if not text:
        return None
    candidates = [text] if not any(ch.isspace() for ch in text) else []
    candidates.extend(re.findall(
        r'https?://[^\s<>"“”‘’]+', text, flags=re.IGNORECASE))
    for candidate in candidates:
        candidate = candidate.rstrip('。，！？；：,!.;:)]}')
        if platform_of(candidate):
            return candidate
    return None


def _host(url: str | None) -> str | None:
    try:
        parsed = urlsplit((url or '').strip())
    except ValueError:
        return None
    if parsed.scheme not in ('http', 'https') or not parsed.hostname:
        return None
    if parsed.username or parsed.password or parsed.port not in (None, 80, 443):
        return None
    return parsed.hostname.lower()


def platform_of(url: str | None) -> str | None:
    host = _host(url)
    if host is None:
        return None
    if host in BILIBILI_HOSTS:
        return 'bilibili'
    if host in YOUTUBE_HOSTS:
        return 'youtube'
    if host in DOUYIN_HOSTS:
        return 'douyin'
    return None


def supported(url: str | None) -> bool:
    """Single videos the app can fetch: Bilibili, YouTube and Douyin."""
    return platform_of(url) is not None


def series_supported(url: str | None) -> bool:
    """Links that can expand into several videos: multi-part and Bilibili collections."""
    host = _host(url)
    if host in SERIES_HOSTS:
        return True
    if host is None or platform_of(url) != 'bilibili':
        return False
    path = urlsplit(url).path
    return ('/video/' in path or path.startswith('/list/') or '/medialist/' in path or '/channel/' in path)


def video_key(url: str | None) -> str | None:
    """Stable key for one video: platform id plus the part number when a link has several."""
    host = _host(url)
    if host is None:
        return None
    parsed = urlsplit(url.strip())
    path = parsed.path
    query = parse_qs(parsed.query)
    if host == 'b23.tv':
        code = path.strip('/').split('/')[0]
        return f'b23:{code}' if code else None
    if host == 'v.douyin.com':
        # Prefer the real video id so a share link and its full URL dedupe together;
        # the short code is only a fallback when the platform cannot be reached.
        try:
            from backend.services import douyin_web

            resolved = douyin_web.video_id(url)
        except Exception:  # noqa: BLE001 - offline must not block adding a link
            resolved = None
        if resolved:
            return 'dy:' + resolved
        code = path.strip('/').split('/')[0]
        return f'dy:short:{code}' if code else None
    if host in BILIBILI_HOSTS:
        match = re_search(r'/video/(BV[A-Za-z0-9]{10}|av\d+)', path)
        if not match:
            return None
        identifier = match
        page = (query.get('p') or ['1'])[0]
        return 'bili:' + identifier + ('' if page in ('', '1') else ':p' + page)
    if host in YOUTUBE_HOSTS:
        identifier = ''
        if host == 'youtu.be':
            identifier = path.strip('/').split('/')[0]
        elif path == '/watch':
            identifier = (query.get('v') or [''])[0]
        else:
            found = re_search(r'/(?:shorts|embed|live)/([A-Za-z0-9_-]+)', path)
            identifier = found or ''
        return 'yt:' + identifier if identifier else None
    if host in DOUYIN_HOSTS:
        found = re_search(r'/video/(\d{6,})', path) or re_search(r'/note/(\d{6,})', path)
        identifier = found or (query.get('modal_id') or [''])[0] or (query.get('vid') or [''])[0]
        if identifier:
            return 'dy:' + identifier
        # A share code only becomes an id after the platform answers; resolve it here so
        # the short link and the full URL are recognised as one video.
        try:
            from backend.services import douyin_web

            resolved = douyin_web.video_id(url)
        except Exception:  # noqa: BLE001 - an offline lookup must not break adding a link
            resolved = None
        return 'dy:' + resolved if resolved else None
    return None


def re_search(pattern: str, value: str) -> str | None:
    import re

    match = re.search(pattern, value)
    return match.group(1) if match else None


def part_url(url: str, page: int) -> str:
    """Link to one part of a Bilibili multi-part video."""
    parsed = urlsplit(url)
    query = parse_qs(parsed.query, keep_blank_values=True)
    query['p'] = [str(page)]
    pairs = '&'.join(f'{key}={value[0]}' for key, value in query.items())
    return f'{parsed.scheme}://{parsed.netloc}{parsed.path}?{pairs}'
