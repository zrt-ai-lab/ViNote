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
    # In-process workers cannot survive restart. Keep history and partial results;
    # never show a fictitious running job or silently redownload a long video.
    for job in await read_all("SELECT id, status, attempt FROM processing_jobs WHERE kind='transcribe' AND status IN ('running','queued','cancel_requested')"):
        status = JobStatus(job['status'])
        await jobs.transition(job['id'], status, JobStatus.CANCELLED if status == JobStatus.QUEUED else JobStatus.FAILED,
                              expected_attempt=job['attempt'], error='服务重启中断了上次转录，可以重新转录。')
    # The knowledge index is derived data: catch up anything imported before indexing existed.
    try:
        queued = await knowledge.index_missing()
        if queued:
            logger.info('知识库补建索引: %s 个资产', queued)
    except Exception as exc:
        logger.warning('知识库索引补建失败 (%s)', type(exc).__name__)
