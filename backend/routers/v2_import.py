"""Preview a link (one video or a whole course) and import the chosen parts."""
import logging

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from backend.services import import_video
from backend.services.video_link import normalize_source_url

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v2/import", tags=["v2 import"])


class SeriesItem(BaseModel):
    url: str = Field(min_length=8, max_length=2048)
    title: str | None = Field(default=None, max_length=500)


class SeriesImport(BaseModel):
    items: list[SeriesItem] = Field(min_length=1, max_length=200)


@router.get("/preview")
async def preview(url: str):
    url = normalize_source_url(url) or url.strip()
    if not import_video.supported_url(url):
        raise HTTPException(status_code=422, detail="目前支持 B 站、YouTube 和抖音的视频链接")
    try:
        return await import_video.preview(url)
    except import_video.ImportError_ as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/series")
async def import_series(payload: SeriesImport):
    try:
        return await import_video.import_many([item.model_dump() for item in payload.items])
    except import_video.ImportError_ as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
