"""Compose v2 asset and job reads, plus the recycle bin, from the repositories."""
import logging
import shutil
from pathlib import Path

from backend.config.settings import PROJECT_ROOT
from backend.repositories import assets, content, jobs
from backend.services import knowledge_pipeline, live_summary
from backend.services import chapters
from backend.services.mindmap import load as load_mindmap

logger = logging.getLogger(__name__)
TEMP_ROOT = PROJECT_ROOT / "temp"


async def get_asset_detail(asset_id: str) -> dict | None:
    asset = await assets.get(asset_id)
    if asset is None:
        return None
    detail = {
        **asset,
        "artifacts": await content.list_artifacts(asset_id),
        "segments": await content.list_segments(asset_id),
        "highlights": await content.list_highlights(asset_id),
        "flashcards": await content.list_flashcards(asset_id),
        "jobs": await jobs.list_jobs(asset_id),
        "knowledge_pending": knowledge_pipeline.pending(asset_id),
        "pipeline_failures": await knowledge_pipeline.failures(asset_id),
    }
    mindmap_artifact = next((item for item in detail["artifacts"] if item["kind"] == "mindmap" and item["version"] == 2), None)
    mindmap = load_mindmap(mindmap_artifact["path"] if mindmap_artifact else None)
    if mindmap is not None:
        detail["mindmap"] = mindmap
    detail["chapters"] = chapters.build(detail["segments"], mindmap)
    detail["summary"] = await live_summary.stored_summary(asset_id)
    return detail


async def get_visible_job(job_id: str) -> dict | None:
    job = await jobs.get(job_id)
    if job is None or await assets.get(job["asset_id"]) is None:
        return None
    return job


async def get_job_events(job_id: str, *, after_id: int) -> list[dict] | None:
    if await get_visible_job(job_id) is None:
        return None
    return await jobs.list_events(job_id, after_id=after_id)


def _inside_temp(path: Path) -> bool:
    try:
        return path.resolve().is_relative_to(TEMP_ROOT.resolve())
    except (OSError, ValueError):
        return False


def _remove_files(asset: dict) -> None:
    """Delete files that belonged only to this asset; never touch anything outside temp/."""
    targets = [Path(item) for item in asset.get("artifact_paths", []) if item]
    if asset.get("media_path"):
        targets.append(Path(asset["media_path"]))
    if asset.get("source_type") == "upload" and asset.get("source_uri") and not asset.get("media_shared"):
        targets.append(Path(asset["source_uri"]))
    for target in targets:
        if target.is_file() and _inside_temp(target):
            target.unlink(missing_ok=True)
    folder = TEMP_ROOT / "artifacts" / asset["id"]
    if folder.is_dir() and _inside_temp(folder):
        shutil.rmtree(folder, ignore_errors=True)


async def purge_assets(asset_ids: list[str] | None) -> int:
    removed = await assets.purge(asset_ids)
    for asset in removed:
        try:
            _remove_files(asset)
        except OSError as exc:
            logger.warning("回收站文件清理失败: asset_id=%s (%s)", asset["id"], type(exc).__name__)
    return len(removed)


async def list_trash() -> dict:
    """Expired items are purged lazily whenever the bin is opened."""
    expired = await assets.expired_trash_ids()
    if expired:
        await purge_assets(expired)
    return {"retention_days": assets.TRASH_DAYS, "items": await assets.list_trash()}
