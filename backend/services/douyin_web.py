"""Read a Douyin video the way the browser does: no account, no cookies.

Douyin signs every API call with values that only its own player can produce,
so yt-dlp's extractor dies with "Fresh cookies ... needed". A real browser makes
the signed request itself; we only observe the answer. The player asks for
/aweme/v1/web/aweme/detail/ immediately, and that body carries play_addr, which
is what we need.
"""
import base64
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

import httpx

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36")
DETAIL = "aweme/v1/web/aweme/detail"
# One share link is resolved several times per import (dedupe, preview, job); a share
# code always maps to the same post, so remember the answer for this process.
_RESOLVED: dict[str, str] = {}


class DouyinError(RuntimeError):
    """The browser could not reach a playable video."""

    def __init__(self, message: str, *, retryable: bool = True):
        super().__init__(message)
        self.retryable = retryable


class DouyinLiveError(DouyinError):
    """The supplied share URL points to a live room, not a video post."""

    def __init__(self, message: str):
        super().__init__(message, retryable=False)


def video_id(url: str) -> str | None:
    """Resolve a share link to the numeric id, or read it from a full URL."""
    value = url.strip()
    parsed = urlsplit(value)
    match = re.search(r"/(?:video|note)/(\d{10,25})", parsed.path)
    if match:
        return match.group(1)
    if parsed.hostname in ("v.douyin.com", "www.douyin.com", "douyin.com") and parsed.path.strip("/"):
        if value in _RESOLVED:
            return _RESOLVED[value]
        try:
            with httpx.Client(follow_redirects=True, timeout=20.0,
                              headers={"User-Agent": UA}) as client:
                landed = str(client.get(value).url)
        except httpx.HTTPError as exc:
            raise DouyinError(f"短链打不开：{exc}") from exc
        landed_parts = urlsplit(landed)
        if landed_parts.hostname in {"webcast.amemv.com", "live.douyin.com", "www.douyin.com"} and (
            "webcast" in landed_parts.path or "/live" in landed_parts.path
        ):
            raise DouyinLiveError("这是抖音直播间链接，当前 ViNote 只解析视频作品，不能把直播间当作视频转录。请复制直播回放或视频作品链接。")
        match = re.search(r"/(?:video|note)/(\d{10,25})", landed_parts.path)
        if match:
            if len(_RESOLVED) < 512:
                _RESOLVED[value] = match.group(1)
            return match.group(1)
    return None


def _browser() -> str:
    """Prefer an already installed Chromium; Chrome is the last resort."""
    candidates = [os.getenv("DOUYIN_BROWSER") or ""]
    cache = Path.home() / "Library/Caches/ms-playwright"
    # Only real executables: these bundles also ship .dylib files next to them.
    for pattern in ("chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell",
                    "chromium-*/chrome-mac*/*.app/Contents/MacOS/Chromium"):
        for hit in sorted(cache.glob(pattern), reverse=True):
            if hit.is_file():
                candidates.append(str(hit))
    candidates += ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                   "/usr/bin/chromium", "/usr/bin/google-chrome"]
    for path in candidates:
        if path and os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    found = shutil.which("chromium") or shutil.which("google-chrome") or shutil.which("chromium-browser")
    if found:
        return found
    raise DouyinError("找不到可用的 Chromium/Chrome，无法读取抖音页面", retryable=False)


def _launch(profile: Path) -> tuple[subprocess.Popen, str]:
    proc = subprocess.Popen(
        [_browser(), "--headless=new", "--remote-debugging-port=0",
         f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check",
         "--disable-blink-features=AutomationControlled", "--mute-audio",
         "--disable-background-networking", "--disable-sync", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    port_file = profile / "DevToolsActivePort"
    for _ in range(150):
        if proc.poll() is not None:
            raise DouyinError("浏览器启动后立即退出")
        if port_file.is_file():
            try:
                port = int(port_file.read_text(encoding="utf-8").splitlines()[0])
            except (OSError, ValueError, IndexError):
                time.sleep(0.1)
                continue
            for _ in range(50):
                try:
                    with httpx.Client(timeout=2.0) as client:
                        targets = client.get(f"http://127.0.0.1:{port}/json").json()
                except (httpx.HTTPError, ValueError):
                    time.sleep(0.1)
                    continue
                page = next((t for t in targets
                             if t.get("type") == "page" and t.get("webSocketDebuggerUrl")), None)
                if page:
                    return proc, page["webSocketDebuggerUrl"]
                time.sleep(0.1)
            break
        time.sleep(0.1)
    proc.kill()
    raise DouyinError("浏览器调试端口没有就绪")


def _read_detail(ws_url: str, page_url: str, timeout: float = 30.0) -> dict:
    from websockets.sync.client import connect

    next_id = [0]

    def send(ws, method: str, **params) -> int:
        next_id[0] += 1
        ws.send(json.dumps({"id": next_id[0], "method": method, "params": params}))
        return next_id[0]

    with connect(ws_url, max_size=32 * 1024 * 1024, open_timeout=10) as ws:
        enable = send(ws, "Fetch.enable", patterns=[
            {"urlPattern": f"*{DETAIL}*", "requestStage": "Response"}])
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if json.loads(ws.recv(timeout=max(0.1, deadline - time.monotonic()))).get("id") == enable:
                break
        send(ws, "Page.navigate", url=page_url)
        while time.monotonic() < deadline:
            try:
                msg = json.loads(ws.recv(timeout=max(0.1, deadline - time.monotonic())))
            except TimeoutError:
                break
            if msg.get("method") != "Fetch.requestPaused":
                continue
            params = msg["params"]
            request_id = params["requestId"]
            if DETAIL not in params["request"]["url"]:
                send(ws, "Fetch.continueRequest", requestId=request_id)
                continue
            body_id = send(ws, "Fetch.getResponseBody", requestId=request_id)
            send(ws, "Fetch.continueRequest", requestId=request_id)
            payload = None
            while time.monotonic() < deadline:
                reply = json.loads(ws.recv(timeout=max(0.1, deadline - time.monotonic())))
                if reply.get("id") != body_id:
                    continue
                result = reply.get("result") or {}
                raw = result.get("body") or ""
                if result.get("base64Encoded"):
                    raw = base64.b64decode(raw).decode("utf-8", "replace")
                try:
                    payload = json.loads(raw)
                except ValueError:
                    payload = None
                break
            if payload and payload.get("aweme_detail"):
                return payload
        raise DouyinError("没有等到作品详情接口的响应")


def detail(url: str) -> dict:
    """Title, duration and playable addresses for one Douyin video."""
    identifier = video_id(url)
    if not identifier:
        raise DouyinError("没从链接里认出抖音视频作品 ID", retryable=False)
    page_url = f"https://www.douyin.com/video/{identifier}"
    with tempfile.TemporaryDirectory(prefix="douyin-browser-") as directory:
        profile = Path(directory)
        proc, ws_url = _launch(profile)
        try:
            payload = _read_detail(ws_url, f"{page_url}?_t={int(time.time())}")
        finally:
            proc.kill()
            proc.wait(timeout=10)
    item = payload["aweme_detail"]
    video = item.get("video") or {}
    play = ((video.get("play_addr") or {}).get("url_list")) or []
    if not play:
        rates = sorted(video.get("bit_rate") or [],
                       key=lambda r: r.get("bit_rate") or 0, reverse=True)
        for rate in rates:
            urls = ((rate.get("play_addr") or {}).get("url_list")) or []
            if urls:
                play = urls
                break
    if not play:
        raise DouyinError("作品详情里没有可用的播放地址", retryable=False)
    return {
        "id": str(item.get("aweme_id") or identifier),
        "title": (item.get("desc") or "").strip()[:500] or identifier,
        "duration_ms": item.get("duration"),
        "play_urls": play,
        "music_url": (((item.get("music") or {}).get("play_url") or {}).get("uri")),
    }


def download(urls: list[str], dest: Path, report=None) -> Path:
    """Save the first address that actually streams bytes."""
    headers = {"User-Agent": UA, "Referer": "https://www.douyin.com/"}
    last = [0.0]
    errors = []
    for candidate in urls[:3]:
        try:
            with httpx.Client(follow_redirects=True, timeout=httpx.Timeout(20.0, read=60.0),
                              headers=headers) as client:
                with client.stream("GET", candidate) as response:
                    response.raise_for_status()
                    total = int(response.headers.get("content-length") or 0)
                    done = 0
                    with dest.open("wb") as handle:
                        for chunk in response.iter_bytes(262144):
                            handle.write(chunk)
                            done += len(chunk)
                            if report and time.monotonic() - last[0] > 1.2:
                                last[0] = time.monotonic()
                                report("downloading",
                                       f"已下载 {done / 1048576:.1f} MB",
                                       min(100, 100 * done / total) if total else None)
            if dest.stat().st_size > 1024:
                return dest
            errors.append(f"{urlsplit(candidate).hostname}: 文件过小")
        except (httpx.HTTPError, OSError) as exc:
            errors.append(f"{urlsplit(candidate).hostname or '?'}: {type(exc).__name__}")
    raise DouyinError("视频下载失败（" + "；".join(errors[:2]) + "）")
