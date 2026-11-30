import asyncio
import unittest
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.db import connection, schema
from backend.domain import JobStatus
from backend.repositories import assets, jobs
from backend.routers.v2_tasks import router


class TaskListTests(unittest.TestCase):
    def setUp(self):
        resources = ExitStack()
        self.addCleanup(resources.close)
        root = Path(resources.enter_context(TemporaryDirectory(ignore_cleanup_errors=True)))
        resources.enter_context(patch.object(connection, 'DB_PATH', root / 'tasks.db'))
        resources.enter_context(patch.object(schema, 'DB_PATH', root / 'tasks.db'))
        asyncio.run(schema.init_db())
        app = FastAPI()
        app.include_router(router)
        self.client = resources.enter_context(TestClient(app))

    def test_tasks_include_asset_context_and_latest_progress(self):
        async def seed():
            asset = await assets.create('Python 教程', 'url', source_uri='https://www.bilibili.com/video/BV123')
            job = await jobs.create(asset['id'], 'transcribe')
            await jobs.transition(job['id'], JobStatus.QUEUED, JobStatus.RUNNING, stage='transcribing')
            await jobs.set_stage(job['id'], 'transcribing', expected_attempt=1, message='已识别至 12 秒', progress=36, preview={'start_ms': 1000, 'end_ms': 2000, 'text': 'Hello'})
        asyncio.run(seed())
        response = self.client.get('/api/v2/tasks')
        self.assertEqual(response.status_code, 200, response.text)
        row = response.json()[0]
        self.assertEqual(row['asset_title'], 'Python 教程')
        self.assertEqual(row['source_type'], 'url')
        self.assertEqual(row['progress'], 36)
        self.assertEqual(row['message'], '已识别至 12 秒')
        self.assertEqual(row['preview']['text'], 'Hello')

    def test_deleted_asset_tasks_are_hidden(self):
        async def seed():
            asset = await assets.create('待删除', 'url', source_uri='https://www.bilibili.com/video/BV123')
            await jobs.create(asset['id'], 'transcribe')
            await assets.delete(asset['id'])
        asyncio.run(seed())
        self.assertEqual(self.client.get('/api/v2/tasks').json(), [])


if __name__ == '__main__':
    unittest.main()
