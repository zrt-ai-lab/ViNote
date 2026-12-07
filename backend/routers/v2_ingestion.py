"""2.0 source import, managed media playback, and transcription endpoints."""
from pathlib import Path

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse

from backend.repositories import assets, content
from backend.repositories import jobs
from backend.services import v2_ingestion

router = APIRouter(prefix="/api/v2", tags=["v2 ingestion"])

MANAGED_VIDEO_EXTENSIONS = {".mp4", ".mov", ".mkv", ".webm"}
MANAGED_AUDIO_EXTENSIONS = {".mp3", ".wav", ".m4a"}
MANAGED_MEDIA_EXTENSIONS = MANAGED_VIDEO_EXTENSIONS | MANAGED_AUDIO_EXTENSIONS
MANAGED_MEDIA_TYPES = {
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".mkv": "video/x-matroska",
    ".webm": "video/webm",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
}


def _managed_media_path(asset: dict) -> tuple[Path, str] | None:
    """Return a regular, in-root uploaded media file without exposing its path."""
    pointer = asset.get("media_path") or (
        asset.get("source_uri") if asset.get("source_type") == "upload" else None)
    if not pointer:
        return None
    root = v2_ingestion.UPLOAD_DIR.resolve()
    candidate = Path(pointer)
    suffix = candidate.suffix.lower()
    if not candidate.is_absolute() or suffix not in MANAGED_MEDIA_EXTENSIONS:
        return None
    try:
        if candidate.parent.resolve(strict=True) != root or candidate.is_symlink():
            return None
    except (OSError, RuntimeError, ValueError):
        return None
    try:
        resolved = candidate.resolve(strict=True)
    except (OSError, RuntimeError, ValueError):
        return None
    if resolved.parent != root or not resolved.is_file():
        return None
    return resolved, MANAGED_MEDIA_TYPES[suffix]


async def _serve_managed_media(asset_id: str):
    asset = await assets.get(asset_id)
    if asset is None:
        raise HTTPException(status_code=404, detail="找不到媒体资产")
    media = _managed_media_path(asset)
    if media is None:
        raise HTTPException(status_code=404, detail="该资产没有可播放的受管媒体")
    path, media_type = media
    return FileResponse(
        path,
        media_type=media_type,
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.api_route("/assets/{asset_id}/media", methods=["GET", "HEAD"])
async def serve_managed_media(asset_id: str):
    """Stream only an active uploaded audio/video asset; FileResponse handles Range."""
    return await _serve_managed_media(asset_id)


@router.post("/assets/upload", status_code=201)
async def upload_asset(file: UploadFile = File(...)):
    try:
        asset, job = await v2_ingestion.create_upload_asset(file)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    v2_ingestion.schedule_job(job, asset['source_uri'])
    return {"asset": asset, "job": job}


@router.post("/assets/{asset_id}/jobs", status_code=201)
async def create_job(asset_id: str):
    from backend.services.import_video import supported_url
    asset = await assets.get(asset_id)
    if asset is None:
        raise HTTPException(404, '找不到视频')
    source = asset['source_uri']; remote = asset['source_type'] == 'url'
    if not source or (remote and not supported_url(source)) or (not remote and asset['source_type'] != 'upload'):
        raise HTTPException(422, '无法处理此来源，请重新上传或添加视频链接')
    async with v2_ingestion.retry_lock:
        if await content.list_segments(asset_id): raise HTTPException(409, '已有转录原文')
        for job in await jobs.list_jobs(asset_id):
            if job['kind']=='transcribe' and job['status'] in ('queued','running','cancel_requested'):
                return job
        job = await jobs.create(asset_id,'transcribe')
        v2_ingestion.schedule_job(job,source,is_url=remote)
        return job


@router.get("/assets/{asset_id}/segments")
async def list_segments(asset_id: str):
    if await assets.get(asset_id) is None:
        raise HTTPException(status_code=404, detail="Asset not found")
    return await content.list_segments(asset_id)
