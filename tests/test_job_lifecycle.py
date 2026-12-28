import asyncio
import threading
import time
import unittest
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.core import lifecycle
from backend.db import connection, schema
from backend.domain import JobStatus
from backend.repositories import assets, content, jobs
from backend.routers.v2_assets import router
from backend.services import knowledge, v2_ingestion


class CancelAndDeleteAPITests(unittest.TestCase):
    def setUp(self):
        self.resources = ExitStack()
        self.addCleanup(self.resources.close)
        self.root = Path(self.resources.enter_context(TemporaryDirectory(ignore_cleanup_errors=True)))
        self.resources.enter_context(patch.object(connection, 'DB_PATH', self.root / 'cancel.db'))
        self.resources.enter_context(patch.object(schema, 'DB_PATH', self.root / 'cancel.db'))
        self.resources.enter_context(patch.object(v2_ingestion, 'UPLOAD_DIR', self.root / 'uploads'))
        asyncio.run(schema.init_db())
        app = FastAPI()
        app.include_router(router)
        self.client = self.resources.enter_context(TestClient(app))

    def test_cancel_stops_a_queued_job_and_rejects_finished_ones(self):
        async def seed():
            asset = await assets.create('Queued job', 'url', source_uri='https://www.youtube.com/watch?v=queued')
            return await jobs.create(asset['id'], 'transcribe')

        job = asyncio.run(seed())
        response = self.client.post(f"/api/v2/jobs/{job['id']}/cancel")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['status'], 'cancelled')
        again = self.client.post(f"/api/v2/jobs/{job['id']}/cancel")
        self.assertEqual(again.status_code, 409)
        self.assertEqual(self.client.post('/api/v2/jobs/missing/cancel').status_code, 404)

    def test_deleting_an_asset_stops_its_running_transcription(self):
        async def seed():
            asset = await assets.create('Running job', 'url', source_uri='https://www.youtube.com/watch?v=running')
            job = await jobs.create(asset['id'], 'transcribe')
            await jobs.transition(job['id'], JobStatus.QUEUED, JobStatus.RUNNING, stage='downloading')
            return asset, job

        asset, job = asyncio.run(seed())
        self.assertEqual(self.client.delete(f"/api/v2/assets/{asset['id']}").status_code, 204)
        # No worker owns this job in the test process, so the cancel is confirmed at once.
        self.assertEqual(asyncio.run(jobs.get(job['id']))['status'], 'cancelled')


class WorkerAndRecoveryTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.resources = ExitStack()
        self.root = Path(self.resources.enter_context(TemporaryDirectory(ignore_cleanup_errors=True)))
        self.resources.enter_context(patch.object(connection, 'DB_PATH', self.root / 'worker.db'))
        self.resources.enter_context(patch.object(schema, 'DB_PATH', self.root / 'worker.db'))
        self.uploads = self.root / 'uploads'
        self.resources.enter_context(patch.object(v2_ingestion, 'UPLOAD_DIR', self.uploads))
        self.resources.enter_context(patch.object(v2_ingestion, 'RETRY_DELAY_SECONDS', (0.0, 0.0)))
        await schema.init_db()

    async def asyncTearDown(self):
        pending = list(v2_ingestion._BACKGROUND)
        if pending:
            await asyncio.gather(*pending, return_exceptions=True)
        self.resources.close()

    async def test_cancel_request_stops_the_running_worker_without_saving(self):
        asset = await assets.create('Running', 'url', source_uri='https://www.youtube.com/watch?v=running')
        job = await jobs.create(asset['id'], 'transcribe')
        started = threading.Event()

        def fake_remote(source, root, report, rename, existing_media=None):
            started.set()
            while True:
                report('downloading', '正在下载音轨')
                time.sleep(0.01)

        with patch.object(v2_ingestion, '_remote', side_effect=fake_remote):
            task = asyncio.create_task(
                v2_ingestion.process_media_job(job['id'], asset['id'], asset['source_uri'], is_url=True))
            for _ in range(200):
                if started.is_set() and (await jobs.get(job['id']))['status'] == 'running':
                    break
                await asyncio.sleep(0.01)
            requested = await v2_ingestion.cancel_job(job['id'])
            self.assertEqual(requested['status'], 'cancel_requested')
            await asyncio.wait_for(task, timeout=10)
        self.assertEqual((await jobs.get(job['id']))['status'], 'cancelled')
        self.assertEqual(await content.list_segments(asset['id']), [])
        self.assertNotIn(job['id'], v2_ingestion._CANCEL_EVENTS)

    async def test_startup_resumes_queued_jobs_and_requeues_interrupted_ones(self):
        queued_asset = await assets.create('Queued', 'url', source_uri='https://www.youtube.com/watch?v=queued')
        queued_job = await jobs.create(queued_asset['id'], 'transcribe')
        running_asset = await assets.create('Running', 'url', source_uri='https://www.youtube.com/watch?v=running')
        running_job = await jobs.create(running_asset['id'], 'transcribe')
        await jobs.transition(running_job['id'], JobStatus.QUEUED, JobStatus.RUNNING, stage='downloading')
        cancelling_asset = await assets.create('Cancelling', 'url', source_uri='https://www.youtube.com/watch?v=cancelling')
        cancelling_job = await jobs.create(cancelling_asset['id'], 'transcribe')
        await jobs.transition(cancelling_job['id'], JobStatus.QUEUED, JobStatus.RUNNING)
        await jobs.transition(cancelling_job['id'], JobStatus.RUNNING, JobStatus.CANCEL_REQUESTED)
        scheduled, retried = [], []
        with patch.object(v2_ingestion, 'schedule_job',
                          side_effect=lambda job, source, is_url=False: scheduled.append((job['id'], source, is_url))), \
             patch.object(v2_ingestion, 'schedule_retry',
                          side_effect=lambda failed, source, is_url, retryable=True: retried.append((failed['id'], failed['attempt']))), \
             patch.object(knowledge, 'index_missing', return_value=0):
            await lifecycle.startup_event()
        self.assertEqual(scheduled, [(queued_job['id'], queued_asset['source_uri'], True)])
        self.assertEqual(retried, [(running_job['id'], 1)])
        interrupted = await jobs.get(running_job['id'])
        self.assertEqual(interrupted['status'], 'failed')
        self.assertIn('服务重启', interrupted['error'])
        self.assertEqual((await jobs.get(cancelling_job['id']))['status'], 'cancelled')

    async def test_startup_cancels_queued_jobs_whose_source_is_gone(self):
        asset = await assets.create('Deleted', 'url', source_uri='https://www.youtube.com/watch?v=gone')
        job = await jobs.create(asset['id'], 'transcribe')
        await assets.delete(asset['id'])
        with patch.object(v2_ingestion, 'schedule_job') as schedule:
            await lifecycle._recover_transcription_jobs()
        schedule.assert_not_called()
        self.assertEqual((await jobs.get(job['id']))['status'], 'cancelled')

    async def test_cleanup_orphans_removes_only_unreferenced_leftovers(self):
        self.uploads.mkdir(parents=True, exist_ok=True)
        kept_audio = self.uploads / 'kept.m4a'
        kept_audio.write_bytes(b'audio')
        asset = await assets.create('Upload', 'upload', source_uri=str(kept_audio))
        kept_transcript = self.uploads / 'job.transcript.json'
        kept_transcript.write_text('[]')
        job = await jobs.create(asset['id'], 'transcribe')
        await content.create_artifact(asset['id'], 'transcript', path=str(kept_transcript), job_id=job['id'])
        orphan_media = self.uploads / 'orphan.mp4'
        orphan_media.write_bytes(b'video')
        orphan_transcript = self.uploads / 'orphan.transcript.json'
        orphan_transcript.write_text('[]')
        partial = self.uploads / '.upload-abc.part'
        partial.write_bytes(b'x')
        scratch = self.uploads / 'tmpabcd1234'
        scratch.mkdir()
        (scratch / 'source.webm').write_bytes(b'x')
        other_dir = self.uploads / 'notes'
        other_dir.mkdir()
        (other_dir / 'keep.txt').write_text('x')
        removed = await v2_ingestion.cleanup_orphans()
        self.assertEqual(removed, {'removed_dirs': 1, 'removed_files': 3})
        self.assertTrue(kept_audio.exists())
        self.assertTrue(kept_transcript.exists())
        self.assertFalse(orphan_media.exists())
        self.assertFalse(orphan_transcript.exists())
        self.assertFalse(partial.exists())
        self.assertFalse(scratch.exists())
        self.assertTrue((other_dir / 'keep.txt').exists())


if __name__ == '__main__':
    unittest.main()
