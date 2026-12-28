"""Durable status of the background knowledge outputs (cards, mindmap) per asset."""
from ._sqlite import read_all, write_one


async def record_failure(asset_id: str, stage: str, error: str) -> None:
    await write_one(
        "INSERT INTO asset_pipeline_failures (asset_id, stage, error) VALUES (?, ?, ?) "
        "ON CONFLICT (asset_id, stage) DO UPDATE SET error = excluded.error, updated_at = datetime('now') "
        "RETURNING asset_id",
        (asset_id, stage, error[:500]),
    )


async def clear_failure(asset_id: str, stage: str) -> None:
    await write_one(
        "DELETE FROM asset_pipeline_failures WHERE asset_id = ? AND stage = ? RETURNING asset_id",
        (asset_id, stage),
    )


async def list_failures(asset_id: str) -> list[dict]:
    return await read_all(
        "SELECT stage, error, updated_at FROM asset_pipeline_failures WHERE asset_id = ? ORDER BY stage",
        (asset_id,),
    )
