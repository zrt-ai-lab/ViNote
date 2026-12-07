"""Media asset metadata and recycle-bin operations."""
from datetime import datetime, timedelta, timezone

from backend.db.connection import get_db

from backend.services.video_link import video_key

from ._sqlite import insert, read_all, read_one, write_one


async def create(
    title: str, source_type: str, *, source_uri: str | None = None,
    platform: str | None = None, platform_video_id: str | None = None,
    content_hash: str | None = None, duration_ms: int | None = None,
) -> dict:
    return await insert(
        "media_assets", title=title, source_type=source_type, source_uri=source_uri,
        platform=platform, platform_video_id=platform_video_id, content_hash=content_hash,
        duration_ms=duration_ms, source_key=video_key(source_uri) if source_type == "url" else None,
    )


async def find_by_source(source_uri: str | None) -> dict | None:
    """The active asset already holding this video, if any."""
    key = video_key(source_uri)
    if key:
        row = await read_one("SELECT * FROM media_assets WHERE source_key = ? AND deleted_at IS NULL", (key,))
        if row is not None:
            return row
    if not source_uri:
        return None
    return await read_one(
        "SELECT * FROM media_assets WHERE source_uri = ? AND deleted_at IS NULL ORDER BY created_at LIMIT 1",
        (source_uri,),
    )


async def remember_source(asset_id: str, *, source_uri: str | None = None, title: str | None = None,
                          platform: str | None = None, platform_video_id: str | None = None,
                          duration_ms: int | None = None) -> None:
    """Short links only reveal their real video after the platform answers; record it."""
    sets, params = [], []
    if source_uri:
        sets.append("source_uri = ?"); params.append(source_uri)
        sets.append("source_key = ?"); params.append(video_key(source_uri))
    if title:
        sets.append("title = ?"); params.append(title[:500])
    if platform:
        sets.append("platform = ?"); params.append(platform)
    if platform_video_id:
        sets.append("platform_video_id = ?"); params.append(platform_video_id)
    if duration_ms:
        sets.append("duration_ms = ?"); params.append(int(duration_ms))
    if not sets:
        return
    params.append(asset_id)
    await write_one("UPDATE media_assets SET " + ", ".join(sets) + " WHERE id = ? RETURNING id", tuple(params))


async def remember_media(asset_id: str, path: str) -> None:
    """Keep a downloaded file as this asset's local media, so the player can stream it."""
    await write_one(
        "UPDATE media_assets SET media_path = ? WHERE id = ? RETURNING id",
        (path, asset_id))


async def get(asset_id: str, *, include_deleted: bool = False) -> dict | None:
    condition = "" if include_deleted else " AND deleted_at IS NULL"
    return await read_one("SELECT * FROM media_assets WHERE id = ?" + condition, (asset_id,))


async def list_assets(*, include_deleted: bool = False) -> list[dict]:
    condition = "" if include_deleted else " WHERE deleted_at IS NULL"
    return await read_all("SELECT * FROM media_assets" + condition + " ORDER BY created_at, id")


async def rename(asset_id: str, title: str) -> dict | None:
    return await write_one(
        "UPDATE media_assets SET title = ? WHERE id = ? AND deleted_at IS NULL RETURNING *",
        (title, asset_id),
    )


async def delete(asset_id: str) -> bool:
    row = await write_one(
        "UPDATE media_assets SET deleted_at = datetime('now') "
        "WHERE id = ? AND deleted_at IS NULL RETURNING id", (asset_id,),
    )
    return row is not None


async def restore(asset_id: str) -> dict | None:
    return await write_one(
        "UPDATE media_assets SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL RETURNING *",
        (asset_id,),
    )


TRASH_DAYS = 30


async def list_trash() -> list[dict]:
    return await read_all(
        "SELECT * FROM media_assets WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id"
    )


async def expired_trash_ids(days: int = TRASH_DAYS) -> list[str]:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).strftime("%Y-%m-%d %H:%M:%S")
    rows = await read_all(
        "SELECT id FROM media_assets WHERE deleted_at IS NOT NULL AND deleted_at <= ?", (cutoff,),
    )
    return [row["id"] for row in rows]


async def purge(asset_ids: list[str] | None) -> list[dict]:
    """Permanently remove recycle-bin rows (all of them when asset_ids is None).

    Child rows go with ON DELETE CASCADE. Returns the removed assets with their
    artifact paths so the caller can delete files.
    """
    if asset_ids is not None and not asset_ids:
        return []
    where = "deleted_at IS NOT NULL"
    params: tuple = ()
    if asset_ids is not None:
        where += " AND id IN (" + ", ".join("?" for _ in asset_ids) + ")"
        params = tuple(asset_ids)
    async with get_db() as db:
        rows = [dict(row) for row in await (await db.execute(
            "SELECT id, source_type, source_uri, media_path FROM media_assets WHERE " + where, params)).fetchall()]
        if not rows:
            return []
        ids = [row["id"] for row in rows]
        marks = ", ".join("?" for _ in ids)
        paths = await (await db.execute(
            "SELECT asset_id, path FROM artifacts WHERE asset_id IN (" + marks + ")", tuple(ids))).fetchall()
        by_asset: dict[str, list[str]] = {}
        for row in paths:
            by_asset.setdefault(row["asset_id"], []).append(row["path"])
        await db.execute("DELETE FROM media_assets WHERE id IN (" + marks + ")", tuple(ids))
        still_used = {row[0] for row in await (await db.execute(
            "SELECT DISTINCT source_uri FROM media_assets WHERE source_type = 'upload' AND source_uri IS NOT NULL")).fetchall()}
        await db.commit()
    for row in rows:
        row["artifact_paths"] = by_asset.get(row["id"], [])
        row["media_shared"] = row.get("source_uri") in still_used
    return rows
