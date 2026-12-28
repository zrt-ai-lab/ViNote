import asyncio
import unittest
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

from backend.db import connection, schema
from backend.repositories import assets, jobs
from backend.services import v2_ingestion
from backend.services.douyin_web import DouyinError, DouyinLiveError


class JobRetryTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.resources = ExitStack()
        self.root = Path(self.resources.enter_context(TemporaryDirectory(ignore_cleanup_errors=True)))
        self.resources.enter_context(patch.object(connection, 'DB_PATH', self.root / 'retry.db'))
        self.resources.enter_context(patch.object(schema, 'DB_PATH', self.root / 'retry.db'))
        self.resources.enter_context(patch.object(v2_ingestion, 'UPLOAD_DIR', self.root / 'uploads'))
        self.resources.enter_context(patch.object(v2_ingestion, 'RETRY_DELAY_SECONDS', (0.0, 0.0)))
        await schema.init_db()

    async def asyncTearDown(self):
        pending = list(v2_ingestion._BACKGROUND)
        if pending:
            await asyncio.gather(*pending, return_exceptions=True)
        self.resources.close()

    async def _run_job(self, failure: Exception) -> tuple[dict, list[dict]]:
        asset = await assets.create('Retry target', 'url', source_uri='https://www.youtube.com/watch?v=example')
        job = await jobs.create(asset['id'], 'transcribe')
        with patch.object(v2_ingestion, '_remote', side_effect=failure):
            await v2_ingestion.process_media_job(job['id'], asset['id'], asset['source_uri'], is_url=True)
            for _ in range(200):
                pending = [task for task in v2_ingestion._BACKGROUND if not task.done()]
                if not pending:
                    break
                await asyncio.gather(*pending, return_exceptions=True)
                await asyncio.sleep(0.01)
        return await jobs.get(job['id']), await jobs.list_events(job['id'])

    async def test_transient_failure_is_requeued_until_attempts_are_used(self):
        job, events = await self._run_job(TimeoutError('read timed out'))
        self.assertEqual((job['status'], job['attempt']), ('failed', v2_ingestion.MAX_JOB_ATTEMPTS))
        self.assertIn('超时', job['error'])
        queued_after_failure = [e for e in events if e['status'] == 'queued' and e['message']]
        self.assertEqual(len(queued_after_failure), v2_ingestion.MAX_JOB_ATTEMPTS - 1)
        self.assertIn('自动重试', queued_after_failure[0]['message'])

    async def test_permanent_failure_is_not_retried(self):
        for failure in (ValueError('没有识别到有效字幕或语音'), DouyinLiveError('这是抖音直播间链接')):
            with self.subTest(failure=type(failure).__name__):
                job, events = await self._run_job(failure)
                self.assertEqual((job['status'], job['attempt']), ('failed', 1))
                self.assertFalse([e for e in events if e['status'] == 'queued' and e['message']])

    async def test_failure_reason_tells_the_user_what_went_wrong(self):
        reason, retryable = v2_ingestion._failure_reason(
            DouyinError('找不到可用的 Chromium/Chrome', retryable=False), '字幕检查',
            'https://v.douyin.com/x/', True)
        self.assertEqual((reason, retryable), ('找不到可用的 Chromium/Chrome', False))
        reason, retryable = v2_ingestion._failure_reason(
            RuntimeError('ERROR: Video unavailable. This video is not available'), '字幕检查',
            'https://www.youtube.com/watch?v=x', True)
        self.assertFalse(retryable)
        self.assertIn('视频不可用', reason)
        reason, retryable = v2_ingestion._failure_reason(
            RuntimeError('Sign in to confirm you\'re not a bot'), '字幕检查',
            'https://www.youtube.com/watch?v=x', True)
        self.assertTrue(retryable)
        self.assertIn('人机验证', reason)
        reason, retryable = v2_ingestion._failure_reason(
            RuntimeError('boom https://secret.example/token=abc'), '语音识别',
            'https://www.youtube.com/watch?v=x', True)
        self.assertEqual(reason, '语音识别失败：boom <链接>')
        self.assertTrue(retryable)

    def test_recognition_progress_reports_remaining_time(self):
        messages = []

        class FakeRecognizer:
            config = SimpleNamespace(provider='whisper')

            def _do_whisper_transcribe(self, model, path, language, on_segment):
                info = SimpleNamespace(duration=100.0, language='zh')
                segment = SimpleNamespace(start=0.0, end=10.0, text='你好')
                on_segment(segment, info, 1)
                return [segment], info

        with patch('backend.services.audio_transcriber.AudioTranscriber', FakeRecognizer), \
             patch('backend.core.ai_client.get_asr_model', return_value=object()):
            rows = v2_ingestion._recognize('x.wav', lambda *args: messages.append(args[1]))
        self.assertEqual(len(rows), 1)
        self.assertIn('预计还需', messages[-1])
        self.assertEqual(v2_ingestion._remaining_label(30), '不到 1 分钟')
        self.assertEqual(v2_ingestion._remaining_label(125), '约 2 分钟')


if __name__ == '__main__':
    unittest.main()
