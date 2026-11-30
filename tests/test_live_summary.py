import asyncio
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

import httpx
from openai import BadRequestError

from backend.db import connection, schema
from backend.repositories import assets, content
from backend.services import live_summary


class FakeStream:
    def __init__(self, text):
        self.frames = [SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content=text[i:i + 12]))])
                       for i in range(0, len(text), 12)]

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return False

    def __aiter__(self):
        async def iterate():
            for frame in self.frames:
                yield frame
        return iterate()


class FakeClient:
    calls: list = []

    def __init__(self, **_kwargs):
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self.create))

    async def create(self, **kwargs):
        if 'extra_body' in kwargs:  # this gateway does not know the reasoning switch
            raise BadRequestError('unknown field', response=httpx.Response(400, request=httpx.Request('POST', 'http://x')), body=None)
        FakeClient.calls.append(kwargs)
        system = kwargs['messages'][0]['content']
        if system.startswith('你是 ViNote 的实时笔记员'):
            first = kwargs['messages'][1]['content'].split('新转录片段：\n')[1].split('\n')[0]
            stamp = first[1:first.index(']')]
            return FakeStream(f'- [{stamp}] **要点{len(FakeClient.calls)}**：这一段讲了具体做法\n- [99:00] 超出范围：时间会被拉回片段内\n')
        return FakeStream('> 一句话：测试视频的总结\n\n## 核心要点\n- **要点**：说明 [00:00]\n\n## 适合谁\n测试用户。')

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return False


class LiveSummaryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory(ignore_cleanup_errors=True)
        db = Path(self.tmp.name) / 'vinote.db'
        config = SimpleNamespace(is_configured=True, api_key='k', base_url='http://127.0.0.1:9/v1', model='m')
        self.patches = [patch.object(connection, 'DB_PATH', db), patch.object(schema, 'DB_PATH', db),
                        patch.object(live_summary, 'AsyncOpenAI', FakeClient),
                        patch.object(live_summary, 'get_openai_config', return_value=config)]
        for item in self.patches:
            item.start()
        self.addCleanup(self._cleanup)
        asyncio.run(schema.init_db())
        FakeClient.calls = []
        live_summary._plain_gateways.clear()

    def _cleanup(self):
        for item in reversed(self.patches):
            item.stop()
        self.tmp.cleanup()

    def test_parse_notes_keeps_titles_and_pins_times_inside_the_batch(self):
        batch = [{'start_ms': 60_000, 'end_ms': 64_000}, {'start_ms': 90_000, 'end_ms': 95_000}]
        notes = live_summary.parse_notes(
            '- [01:00] **开场**：讲目标\n随便一句话\n- [12:00] 没有加粗：也能拆出标题\n- [01:30] 只有一句说明', batch)
        self.assertEqual([n['title'] for n in notes], ['开场', '没有加粗', ''])
        self.assertEqual([n['start_ms'] for n in notes], [60_000, 90_000, 90_000])
        self.assertEqual(notes[2]['text'], '只有一句说明')

    def test_notes_follow_recognition_then_the_summary_is_saved(self):
        async def scenario():
            asset = await assets.create('Lesson', 'upload')
            live_summary.begin(asset['id'])
            rows = [{'start_ms': i * 20_000, 'end_ms': i * 20_000 + 19_000, 'text': f'第{i}段' + '讲解内容' * 40}
                    for i in range(8)]
            live_summary.feed(asset['id'], rows[0])
            await asyncio.sleep(0.05)
            self.assertEqual(FakeClient.calls, [])  # too little speech to note yet
            for row in rows[1:4]:
                live_summary.feed(asset['id'], row)
            for _ in range(50):
                await asyncio.sleep(0.02)
                if (await live_summary.snapshot(asset['id']))['notes']:
                    break
            live = await live_summary.snapshot(asset['id'])
            self.assertTrue(live['live'])
            self.assertTrue(live['notes'])
            for row in rows:
                await content.create_segment(asset['id'], row['start_ms'], row['end_ms'], row['text'])
            live_summary.complete(asset['id'], rows)
            for _ in range(100):
                await asyncio.sleep(0.02)
                if not live_summary.active(asset['id']):
                    break
            done = await live_summary.snapshot(asset['id'])
            return asset, done

        asset, done = asyncio.run(scenario())
        self.assertEqual(done['status'], 'done')
        self.assertTrue(done['summary'].startswith('> 一句话：测试视频的总结'))
        self.assertEqual(done['covered_ms'], 7 * 20_000 + 19_000)
        self.assertTrue(all(0 <= note['start_ms'] <= done['covered_ms'] for note in done['notes']))
        self.assertIn('http://127.0.0.1:9/v1', live_summary._plain_gateways)
        self.assertTrue(all(call['stream'] for call in FakeClient.calls))
        calls = len(FakeClient.calls)
        again = asyncio.run(live_summary.snapshot(asset['id']))
        self.assertEqual(again['summary'], done['summary'])
        self.assertEqual(len(FakeClient.calls), calls)  # a stored summary is read, not regenerated


if __name__ == '__main__':
    unittest.main()
