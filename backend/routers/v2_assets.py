"""Asset metadata, recycle bin, and durable job history endpoints."""
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from backend.repositories import assets, jobs
from backend.services import v2_assets, v2_ingestion
from backend.services.import_video import start_url_job, supported_url
from backend.services.video_link import normalize_source_url

router = APIRouter(prefix="/api/v2", tags=["v2 assets"])
SQLITE_INT_MAX = 2**63 - 1


class AssetCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str = Field(min_length=1, max_length=512)
    source_type: Literal["url", "upload", "local"]
    source_uri: str | None = Field(default=None, max_length=4096)
    platform: str | None = Field(default=None, max_length=128)
    platform_video_id: str | None = Field(default=None, max_length=512)
    content_hash: str | None = Field(default=None, max_length=256)
    duration_ms: int | None = Field(default=None, strict=True, ge=0, le=SQLITE_INT_MAX)


@router.get("/assets")
async def list_assets(include_deleted: bool = False):
    return await assets.list_assets(include_deleted=include_deleted)


@router.post("/assets", status_code=201)
async def create_asset(payload: AssetCreate, response: Response):
    if payload.source_type == 'url':
        normalized = normalize_source_url(payload.source_uri)
        if normalized:
            payload.source_uri = normalized
    if payload.source_type != 'url' and payload.source_uri:
        raise HTTPException(422, '本地媒体请通过文件上传导入')
    if payload.source_type == 'url':
        existing = await assets.find_by_source(payload.source_uri)
        if existing is not None:
            # Same video already imported: open it instead of transcribing it again.
            response.status_code = 200
            return {**existing, "duplicate": True}
    asset = await assets.create(**payload.model_dump())
    if payload.source_type == 'url' and supported_url(payload.source_uri):
        await start_url_job(asset)
    return {**asset, "duplicate": False}


@router.get("/assets/{asset_id}")
async def get_asset(asset_id: str):
    detail = await v2_assets.get_asset_detail(asset_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="Asset not found")
    return detail


@router.delete("/assets/{asset_id}", status_code=204, response_class=Response)
async def delete_asset(asset_id: str):
    if not await assets.delete(asset_id):
        raise HTTPException(status_code=404, detail="Asset not found")
    # A deleted asset must not keep transcribing in the background.
    for job in await jobs.list_jobs(asset_id):
        if job["kind"] == "transcribe" and job["status"] in ("queued", "running", "cancel_requested"):
            await v2_ingestion.cancel_job(job["id"])


@router.post("/assets/{asset_id}/restore")
async def restore_asset(asset_id: str):
    asset = await assets.restore(asset_id)
    if asset is None:
        raise HTTPException(status_code=404, detail="Asset not found in recycle bin")
    return asset


class TrashPurge(BaseModel):
    model_config = ConfigDict(extra="forbid")

    asset_ids: list[Annotated[str, Field(min_length=1, max_length=64)]] = Field(default_factory=list, max_length=500)
    all: bool = False


@router.get("/trash")
async def list_trash():
    return await v2_assets.list_trash()


@router.post("/trash/purge")
async def purge_trash(payload: TrashPurge):
    """Permanently delete recycle-bin items: {"asset_ids": [...]} or {"all": true}."""
    if not payload.all and not payload.asset_ids:
        raise HTTPException(status_code=400, detail="请选择要彻底删除的资产")
    ids = None if payload.all else list(dict.fromkeys(payload.asset_ids))
    return {"deleted": await v2_assets.purge_assets(ids)}


@router.get("/jobs/{job_id}")
async def get_job(job_id: str):
    job = await v2_assets.get_visible_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


@router.get("/jobs/{job_id}/events")
async def list_job_events(job_id: str, after_id: Annotated[int, Query(ge=0, le=SQLITE_INT_MAX)] = 0):
    events = await v2_assets.get_job_events(job_id, after_id=after_id)
    if events is None:
        raise HTTPException(status_code=404, detail="Job not found")
    return events


@router.post("/jobs/{job_id}/cancel")
async def cancel_job(job_id: str):
    job = await v2_assets.get_visible_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")
    if job["status"] in ("completed", "partial_success", "failed", "cancelled"):
        raise HTTPException(status_code=409, detail="任务已结束")
    updated = await v2_ingestion.cancel_job(job_id)
    if updated is None:
        raise HTTPException(status_code=404, detail="Job not found")
    return updated
