"""Single-worker application startup."""
import logging

from backend.db.schema import init_db
from backend.repositories import jobs
from backend.repositories._sqlite import read_all
from backend.domain import JobStatus
from backend.services import knowledge

logger = logging.getLogger(__name__)


async def startup_event():
    await init_db()
    try:
        await _recover_transcription_jobs()
    except Exception as exc:
        logger.warning('转录任务恢复失败 (%s)', type(exc).__name__)
    try:
        from backend.services import v2_ingestion

        removed = await v2_ingestion.cleanup_orphans()
        if removed['removed_dirs'] or removed['removed_files']:
            logger.info('清理中断任务遗留文件: %s 个目录, %s 个文件', removed['removed_dirs'], removed['removed_files'])
    except Exception as exc:
        logger.warning('清理临时文件失败 (%s)', type(exc).__name__)
    # The knowledge index is derived data: catch up anything imported before indexing existed.
    try:
        queued = await knowledge.index_missing()
        if queued:
            logger.info('知识库补建索引: %s 个资产', queued)
    except Exception as exc:
        logger.warning('知识库索引补建失败 (%s)', type(exc).__name__)


async def _recover_transcription_jobs():
    """In-process workers die with the process: resume whatever still has work to do."""
    from backend.services import v2_ingestion

    rows = await read_all(
        "SELECT j.id, j.asset_id, j.status, j.attempt, a.source_uri, a.source_type, a.deleted_at "
        "FROM processing_jobs AS j JOIN media_assets AS a ON a.id = j.asset_id "
        "WHERE j.kind = 'transcribe' AND j.status IN ('queued', 'running', 'cancel_requested') "
        "ORDER BY j.created_at, j.id"
    )
    for row in rows:
        attempt = row['attempt']
        status = JobStatus(row['status'])
        source = row['source_uri']
        is_url = row['source_type'] == 'url'
        usable = bool(source) and row['deleted_at'] is None
        if status == JobStatus.CANCEL_REQUESTED:
            # The worker that would have confirmed the cancel is gone.
            await jobs.transition(row['id'], JobStatus.CANCEL_REQUESTED, JobStatus.CANCELLED,
                                  expected_attempt=attempt, message='服务重启前已请求取消')
            continue
        if status == JobStatus.QUEUED:
            job = await jobs.get(row['id'])
            if job is None:
                continue
            if usable:
                v2_ingestion.schedule_job(job, source, is_url=is_url)
            else:
                await jobs.transition(row['id'], JobStatus.QUEUED, JobStatus.CANCELLED,
                                      expected_attempt=attempt, message='来源已不可用，排队中的任务已取消')
            continue
        can_retry = usable and attempt < v2_ingestion.MAX_JOB_ATTEMPTS
        failed = await jobs.transition(
            row['id'], JobStatus.RUNNING, JobStatus.FAILED, expected_attempt=attempt,
            error='服务重启中断了上次转录，正在自动重新尝试。' if can_retry else '服务重启中断了上次转录，可以重新转录。',
        )
        if failed and can_retry:
            await v2_ingestion.schedule_retry(failed, source, is_url, True)
