"""Controlled source ingestion for the ViNote 2.0 asset workflow."""
import hashlib
import re
import uuid
import asyncio
import json
import logging
import shutil
import subprocess
import tempfile
import time
from html import unescape
from urllib.parse import urlsplit
from backend.db.connection import get_db
from backend.config.settings import get_settings
from pathlib import Path

from fastapi import UploadFile

from backend.config.settings import PROJECT_ROOT
from backend.repositories import assets, jobs
from backend.domain import JobStatus
from backend.config.ai_config import get_openai_config
from backend.services import asset_cards, knowledge, knowledge_pipeline, live_summary

UPLOAD_DIR = PROJECT_ROOT / "temp" / "uploads"
ALLOWED_EXTENSIONS = {".mp3", ".wav", ".m4a", ".mp4", ".mov", ".mkv", ".webm", ".srt", ".vtt"}
MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024


async def save_upload(upload: UploadFile) -> dict:
    filename = Path(upload.filename or "upload.bin").name
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        raise ValueError(f"Unsupported media type: {suffix or 'unknown'}")
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256()
    size = 0
    target = UPLOAD_DIR / f"{digest.hexdigest()}{suffix}"
    temp = UPLOAD_DIR / f".upload-{uuid.uuid4().hex}.part"
    try:
        with temp.open("wb") as output:
            while chunk := await upload.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    raise ValueError("Upload exceeds the 2 GiB limit")
                digest.update(chunk)
                output.write(chunk)
        target = UPLOAD_DIR / f"{digest.hexdigest()}{suffix}"
        temp.replace(target)
    finally:
        temp.unlink(missing_ok=True)
    return {"filename": filename, "path": str(target), "size": size, "content_hash": digest.hexdigest()}


async def create_upload_asset(upload: UploadFile) -> tuple[dict, dict]:
    saved = await save_upload(upload)
    asset = await assets.create(upload.filename or "Uploaded media", "upload", source_uri=saved["path"], content_hash=saved["content_hash"])
    job = await jobs.create(asset["id"], "transcribe")
    return asset, job


logger = logging.getLogger(__name__)
retry_lock = asyncio.Lock()
_slots = asyncio.Semaphore(max(1, get_settings().ASR_CONCURRENCY))
_BACKGROUND: set[asyncio.Task] = set()


def schedule_job(job, source, *, is_url=False):
    task = asyncio.create_task(process_media_job(job['id'], job['asset_id'], source, is_url=is_url))
    _BACKGROUND.add(task)
    task.add_done_callback(_BACKGROUND.discard)


def parse_subtitle_file(path: str) -> list[dict]:
    path = Path(path)
    if path.stat().st_size > 16 * 1024 * 1024:
        raise ValueError('字幕文件过大')
    text = path.read_text(encoding='utf-8-sig')
    def stamp(value):
        parts = value.replace(',', '.').split(':')
        return round(sum(float(v) * 60 ** i for i, v in enumerate(reversed(parts))) * 1000)
    timing = re.compile(r'^(?P<s>(?:\d+:)?\d\d:\d\d[.,]\d{3})\s+-->\s+(?P<e>(?:\d+:)?\d\d:\d\d[.,]\d{3})[^\n]*$', re.M)
    rows = []
    for block in re.split(r'\n[ \t]*\n', text):
        m = timing.search(block)
        if not m: continue
        start, end = stamp(m['s']), stamp(m['e'])
        words = unescape(re.sub(r'<[^>]*>', '', block[m.end():])).strip()
        if words and end > start:
            rows.append(dict(start_ms=start, end_ms=end, text=words))
    return rows


class _Quiet:
    def debug(self, *_): pass
    info = warning = error = debug


def _platform_of(meta: dict) -> str | None:
    """Which platform answered, from yt-dlp's extractor name."""
    name = str(meta.get('extractor_key') or meta.get('extractor') or '').lower()
    for platform in ('bilibili', 'douyin', 'youtube'):
        if platform in name:
            return platform
    return None


def _remote(source, root, report, rename, existing_media=None):
    from backend.services.video_link import platform_of
    if platform_of(source) == 'douyin':
        return _douyin_remote(source, root, report, rename, existing_media)
    import yt_dlp
    last = [0.0]
    def downloading(data):
        now = time.monotonic()
        if data.get('status') != 'downloading' or now - last[0] < 1.2: return
        last[0] = now
        done = data.get('downloaded_bytes') or 0
        size = data.get('total_bytes')
        report('downloading', f'已下载 {done / 1048576:.1f} MB', min(100, 100 * done / size) if size else None)
    opts = dict(format='bestaudio/best', outtmpl=str(root / 'source.%(ext)s'), noplaylist=True,
                playlist_items='1', logger=_Quiet(), quiet=True, socket_timeout=15, retries=1,
                fragment_retries=1, extractor_retries=1, progress_hooks=[downloading])
    # Never write yt-dlp cookie changes into the user's cookie jar.
    from backend.services.import_video import cookiefile_for
    cookies = cookiefile_for(source)
    if cookies is not None:
        opts['cookiefile'] = str(root / 'cookies.txt')
        shutil.copyfile(cookies, opts['cookiefile'])
    with yt_dlp.YoutubeDL(opts) as ydl:
        meta = ydl.extract_info(source, download=False)
        if meta.get('_type') in ('playlist','multi_video'):
            meta = next((v for v in meta.get('entries') or [] if v), None)
        if not meta: raise ValueError('没有可处理的视频')
        if meta.get('title'): rename(meta['title'][:500])
        identity = {
            'title': meta.get('title'),
            'platform': _platform_of(meta),
            'video_id': str(meta.get('id') or '')[:120] or None,
        }
        for tracks in (meta.get('subtitles') or {}, meta.get('automatic_captions') or {}):
            for lang in sorted(tracks, key=lambda k: (not ('zh' in k), not k.startswith('en'))):
                formats = [f for f in tracks[lang] if f.get('ext') in ('srt','vtt','json3','json')]
                if not formats: continue
                f = formats[0]
                try:
                    data = f.get('data')
                    if not data:
                        uri = urlsplit(f.get('url', '')); host = uri.hostname or ''
                        if uri.scheme != 'https' or not any(host == h or host.endswith('.'+h) for h in ('youtube.com','bilibili.com','bilivideo.com','hdslb.com','biliapi.net','bilivideo.cn')): continue
                        with ydl.urlopen(f['url']) as resp: data = resp.read(16 * 1024 * 1024 + 1)
                        if len(data) > 16 * 1024 * 1024: continue
                        data = data.decode('utf-8-sig')
                    if f['ext'] in ('json','json3'):
                        parsed = json.loads(data) if isinstance(data,str) else data
                        rows = [dict(start_ms=round(x['from']*1000), end_ms=round(x['to']*1000), text=x['content']) for x in parsed.get('body', [])]
                        rows += [dict(start_ms=x['tStartMs'], end_ms=x['tStartMs']+x['dDurationMs'], text=''.join(v.get('utf8','') for v in x['segs']).strip()) for x in parsed.get('events',[]) if 'segs' in x and 'dDurationMs' in x]
                    else:
                        path = root / 'captions.vtt'; path.write_text(data, encoding='utf-8'); rows = parse_subtitle_file(str(path))
                    rows = [r for r in rows if r['end_ms'] > r['start_ms'] >= 0 and r['text'].strip()]
                    if rows: return None, rows, identity
                except Exception:
                    logger.info('字幕轨不可用，将尝试其他来源')
                break
        report('downloading', '未取得可用字幕，正在下载音轨', None)
        # PyAV can decode native DASH/WebM/MP4 audio, without an ffmpeg executable.
        ydl.process_info(meta)
        media = Path(ydl.prepare_filename(meta))
        if not media.is_file(): raise RuntimeError('未收到音轨文件')
        return str(media), [], identity


def _douyin_remote(source, root, report, rename, existing_media=None):
    """Douyin signs its own API calls; read them through a real browser instead of yt-dlp."""
    from backend.services import douyin_web

    # A retry keeps the file the first attempt already saved: re-reading the page and
    # downloading again would spend a browser launch and leave the old mp4 orphaned.
    if existing_media and Path(existing_media).is_file() and Path(existing_media).stat().st_size > 1024:
        report('downloading', '本地已有无水印视频，跳过下载')
        return existing_media, [], {'media': existing_media}

    report('downloading', '正在通过浏览器读取作品信息')
    info = douyin_web.detail(source)
    rename(info['title'])
    report('downloading', '正在下载无水印视频')
    # The file belongs to the asset: the player streams it and the user keeps it,
    # so it lives in the managed uploads root instead of the job's temporary folder.
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    media = douyin_web.download(info['play_urls'], UPLOAD_DIR / (uuid.uuid4().hex + '.mp4'), report)
    identity = {'title': info['title'], 'platform': 'douyin', 'video_id': info['id'],
                'duration_ms': info.get('duration_ms'), 'media': str(media)}
    return str(media), [], identity


def _recognize(path, report, on_segment=None):
    from backend.services.audio_transcriber import AudioTranscriber
    from backend.core.ai_client import get_asr_model
    recognizer = AudioTranscriber()
    model = get_asr_model()
    report('transcribing', '正在识别语音，等待首段原文', None)
    last = [0.0]
    def preview(seg, info, count):
        if on_segment and seg.text.strip():
            on_segment(dict(start_ms=round(seg.start*1000), end_ms=round(seg.end*1000), text=seg.text.strip()))
        now = time.monotonic()
        if not seg.text.strip() or (count > 1 and now - last[0] < 0.5): return
        last[0] = now
        duration = getattr(info,'duration',0)
        report('transcribing', f'已识别至 {seg.end:.1f} 秒 · 第 {count} 段',
               min(100,100*seg.end/duration) if duration else None,
               dict(start_ms=round(seg.start*1000),end_ms=round(seg.end*1000),text=seg.text.strip()[:500]))
    if recognizer.config.provider == 'whisper':
        segments, info = recognizer._do_whisper_transcribe(model,path,None,preview)
    elif recognizer.config.provider == 'funasr':
        segments, info = recognizer._do_funasr_transcribe(model,path,None)
    else:
        segments, info = recognizer._do_qwen_transcribe(model,path,None)
    return [dict(start_ms=round(s.start*1000),end_ms=round(s.end*1000),text=s.text.strip(),language=getattr(info,'language',None)) for s in segments if s.text.strip() and round(s.end*1000)>round(s.start*1000)]


async def _save(job, rows):
    if not rows: raise ValueError('没有识别到有效字幕或语音')
    asset_id = job['asset_id']; path = UPLOAD_DIR / (job['id']+'.transcript.json')
    body = json.dumps(rows, ensure_ascii=False).encode()
    await asyncio.to_thread(path.write_bytes,body)
    try:
        async with get_db() as db:
            await db.execute('BEGIN IMMEDIATE')
            await db.executemany('INSERT INTO transcript_segments(id,asset_id,start_ms,end_ms,text,language) VALUES(?,?,?,?,?,?)',
                [(str(uuid.uuid4()),asset_id,r['start_ms'],r['end_ms'],r['text'],r.get('language')) for r in rows])
            await db.execute('INSERT INTO artifacts(id,asset_id,job_id,kind,path,content_hash) VALUES(?,?,?,?,?,?)',
                             (str(uuid.uuid4()),asset_id,job['id'],'transcript',str(path),hashlib.sha256(body).hexdigest()))
            cursor = await db.execute("UPDATE processing_jobs SET status='completed',stage='persisted',updated_at=datetime('now') WHERE id=? AND status='running' AND attempt=? RETURNING *", (job['id'],job['attempt']))
            final = await cursor.fetchone(); await cursor.close()
            if not final: raise RuntimeError('任务已被中止')
            message = f'已保存 {len(rows)} 个转录片段'
            if get_openai_config().is_configured:
                # The model distils real knowledge cards right after this commit;
                # copying raw ASR sentences first would only show noise.
                await jobs._record_event(db, dict(final), message + '；AI 正在提炼知识卡片和思维导图。', 100, None)
                await db.commit()
                return
            # Offline: the terminal event and transcript cards become visible in the same commit.
            # Roll back only derived writes if card generation fails.
            await db.execute('SAVEPOINT basic_cards')
            try:
                result = await asset_cards.generate_cards_in_transaction(db, asset_id)
            except Exception:
                await db.execute('ROLLBACK TO basic_cards')
                logger.exception('基础知识卡片生成失败: asset_id=%s', asset_id)
                message += '；卡片生成失败，可到知识卡片页重试。'
            else:
                message += (f'；可复习 {len(result["cards"])} 张知识卡片。' if result['cards']
                            else '；没有适合生成卡片的原文片段。')
            await db.execute('RELEASE basic_cards')
            await jobs._record_event(db, dict(final), message, 100, None)
            await db.commit()
    except BaseException:
        path.unlink(missing_ok=True); raise


async def process_media_job(job_id: str, asset_id: str, source: str, *, is_url: bool = False) -> None:
    claimed = await jobs.transition(job_id, JobStatus.QUEUED, JobStatus.RUNNING, stage='checking_subtitles')
    if not claimed: return
    loop = asyncio.get_running_loop()
    async def stage(name, message, progress=None, preview=None):
        await jobs.set_stage(job_id,name,expected_attempt=claimed['attempt'],message=message,progress=progress,preview=preview)
    def report(*args): asyncio.run_coroutine_threadsafe(stage(*args),loop).result(timeout=15)
    rows = []; phase = '字幕检查'
    try:
        UPLOAD_DIR.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(dir=UPLOAD_DIR) as directory:
            root = Path(directory)
            if is_url:
                from backend.services.import_video import supported_url
                if not supported_url(source): raise ValueError('不支持此链接')
                def rename(title): asyncio.run_coroutine_threadsafe(assets.rename(asset_id,title),loop).result(timeout=15)
                await stage('checking_subtitles','正在读取视频信息并检查平台字幕')
                current = await assets.get(asset_id)
                path, rows, identity = await asyncio.to_thread(
                    _remote, source, root, report, rename, (current or {}).get('media_path'))
                if identity:
                    await assets.remember_source(asset_id, platform_video_id=identity.get('video_id'),
                                                 platform=identity.get('platform'),
                                                 duration_ms=identity.get('duration_ms'))
                    if identity.get('media'):
                        # The downloaded file is the asset's own copy; the platform link
                        # stays as metadata for dedupe and "open the original post".
                        await assets.remember_media(asset_id, identity['media'])
            else:
                path = Path(source).resolve()
                if path.parent != UPLOAD_DIR.resolve() or not path.is_file(): raise ValueError('上传文件已不可用，请重新上传')
                if path.suffix.lower() in ('.srt','.vtt'):
                    await stage('parsing','正在解析字幕时间码'); rows = await asyncio.to_thread(parse_subtitle_file,str(path)); path = None
                elif path.suffix.lower() in ('.mp4','.mov','.mkv','.webm'):
                    ffmpeg = shutil.which('ffmpeg')
                    if ffmpeg:
                        await stage('checking_subtitles','正在检查内嵌字幕')
                        dest = root/'embedded.srt'
                        try:
                            res = await asyncio.to_thread(subprocess.run,[ffmpeg,'-nostdin','-protocol_whitelist','file,pipe','-v','error','-i',str(path),'-map','0:s:0','-c:s','srt',str(dest)],capture_output=True,timeout=60)
                            if res.returncode == 0: rows = await asyncio.to_thread(parse_subtitle_file,str(dest))
                        except (OSError, subprocess.TimeoutExpired, ValueError): pass
            if rows:
                await stage('parsing',f'已解析 {len(rows)} 段字幕，无需语音识别',100,rows[0])
            elif path is not None:
                phase = '语音识别'; await stage('waiting_model','正在等待本地转录引擎')
                async with _slots:
                    await stage('loading_model','正在加载本地语音模型')
                    live_summary.begin(asset_id)
                    rows = await asyncio.to_thread(_recognize,str(path),report,live_summary.feeder(loop,asset_id))
            phase = '保存原文'; await stage('saving',f'正在保存 {len(rows)} 个片段'); await _save(claimed,rows)
        live_summary.complete(asset_id, rows)
        try:
            await knowledge_pipeline.schedule(asset_id)
        except Exception:
            logger.warning('知识产物后台生成未能启动: asset_id=%s', asset_id)
        try:
            await knowledge.schedule(asset_id)
        except Exception:
            logger.warning('知识库索引未能启动: asset_id=%s', asset_id)
    except Exception as exc:
        from backend.services.douyin_web import DouyinError

        reason = str(exc) if isinstance(exc,ValueError) and str(exc) in ('上传文件已不可用，请重新上传','没有识别到有效字幕或语音','不支持此链接') else f'{phase}失败：请检查来源是否可访问，以及本地模型或存储是否可用。'
        if isinstance(exc, DouyinError):
            reason = str(exc)  # Douyin messages already say what to do next.
        elif is_url and 'cookie' in str(exc).lower():
            from backend.services.import_video import cookie_hint
            reason = cookie_hint(source)
        logger.warning('转录中断: %s (%s)',phase,type(exc).__name__)
        await live_summary.abort(asset_id)
        await jobs.transition(job_id,JobStatus.RUNNING,JobStatus.FAILED,error=reason,expected_attempt=claimed['attempt'])
