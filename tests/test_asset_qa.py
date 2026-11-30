import json
import unittest
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.db import connection, schema
from backend.repositories import asset_qa as qa_history
from backend.repositories import assets, content
from backend.routers.v2_knowledge import router


def chunk(text=None, finish_reason=None):
    return SimpleNamespace(
        choices=[SimpleNamespace(
            delta=SimpleNamespace(content=text),
            finish_reason=finish_reason,
        )],
    )


class FakeStream:
    def __init__(self, chunks):
        self.chunks = chunks
        self.entered = False
        self.closed = False

    async def __aenter__(self):
        self.entered = True
        return self

    async def __aexit__(self, exc_type, exc, traceback):
        self.closed = True

    def __aiter__(self):
        return self._iterate()

    async def _iterate(self):
        for item in self.chunks:
            yield item


class FakeCompletions:
    calls = []
    streams = []
    next_chunks = []

    async def create(self, **kwargs):
        self.__class__.calls.append(kwargs)
        stream = FakeStream(list(self.__class__.next_chunks))
        self.__class__.streams.append(stream)
        return stream


class FakeAsyncOpenAI:
    instances = []

    def __init__(self, **kwargs):
        self.kwargs = kwargs
        self.chat = SimpleNamespace(completions=FakeCompletions())
        self.entered = False
        self.closed = False
        self.__class__.instances.append(self)

    async def __aenter__(self):
        self.entered = True
        return self

    async def __aexit__(self, exc_type, exc, traceback):
        self.closed = True


def response_events(response):
    events = []
    for line in response.iter_lines():
        if isinstance(line, bytes):
            line = line.decode()
        if line.startswith('data: '):
            events.append(json.loads(line[6:]))
    return events


def flatten_strings(value):
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [item for child in value.values() for item in flatten_strings(child)]
    if isinstance(value, (list, tuple)):
        return [item for child in value for item in flatten_strings(child)]
    return []


class AssetQATests(unittest.TestCase):
    def setUp(self):
        self.resources = ExitStack()
        self.addCleanup(self.resources.close)
        root = Path(self.resources.enter_context(TemporaryDirectory(ignore_cleanup_errors=True)))
        self.resources.enter_context(patch.object(connection, 'DB_PATH', root / 'qa.db'))
        self.resources.enter_context(patch.object(schema, 'DB_PATH', root / 'qa.db'))
        asyncio_run(schema.init_db())
        app = FastAPI()
        app.include_router(router)
        self.client = self.resources.enter_context(TestClient(app))
        FakeCompletions.calls.clear()
        FakeCompletions.streams.clear()
        FakeAsyncOpenAI.instances.clear()
        self.resources.enter_context(patch('backend.services.asset_qa.AsyncOpenAI', FakeAsyncOpenAI))

        # Keep tests independent of local AI configuration while exercising the
        # service's real client construction and context-manager lifecycle.
        self.resources.enter_context(patch('backend.services.asset_qa.get_openai_config', return_value=SimpleNamespace(
            api_key='fx-key1', base_url='https://gateway.invalid/v1', model='fixture-model',
            qa_temperature=0.2, qa_max_tokens=600, timeout=3,
            is_configured=True, reasoning_effort=None,
        )))

    def seed_asset(self, title='Lesson'):
        return asyncio_run(assets.create(title, 'upload'))

    def seed_segments(self, asset_id, *, edited=False):
        first = asyncio_run(content.create_segment(asset_id, 1000, 2000, '原始字幕：事务保证一组写入一起提交。'))
        second = asyncio_run(content.create_segment(asset_id, 3000, 4600, '第二段讲了回滚。'))
        if edited:
            asyncio_run(content.correct_segment(first['id'], '编辑后的字幕：事务保证一组写入一起提交。'))
        return first, second

    def set_answer(self, *parts):
        FakeCompletions.next_chunks = [*map(lambda text: chunk(text), parts), chunk(finish_reason='stop')]

    def test_post_questions_streams_with_sdk_and_persists_valid_citations(self):
        asset = self.seed_asset()
        first, second = self.seed_segments(asset['id'])
        self.set_answer('事务会保证写入一起提交 [S1]，失败时可以回滚 [S2]。')

        response = self.client.post(f"/api/v2/assets/{asset['id']}/questions", json={'question': '事务怎么保证一致性？'})

        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertIn('[S1]', body['answer'])
        self.assertEqual([row['segment_id'] for row in body['citations']], [first['id'], second['id']])
        self.assertEqual(body['citations'][0]['start_ms'], 1000)
        self.assertEqual(body['citations'][1]['end_ms'], 4600)
        self.assertTrue(FakeAsyncOpenAI.instances[0].entered)
        self.assertTrue(FakeAsyncOpenAI.instances[0].closed)
        self.assertTrue(FakeCompletions.calls[0]['stream'])
        self.assertTrue(FakeCompletions.streams[0].entered)
        self.assertTrue(FakeCompletions.streams[0].closed)

        history = self.client.get(f"/api/v2/assets/{asset['id']}/questions")
        self.assertEqual(history.status_code, 200)
        self.assertEqual([message['role'] for message in history.json()['messages']], ['user', 'assistant'])
        self.assertEqual(history.json()['messages'][1]['content'], body['answer'])

    def test_stream_endpoint_emits_delta_then_done_answer_and_citations(self):
        asset = self.seed_asset()
        first, _ = self.seed_segments(asset['id'])
        self.set_answer('只引用第一段 [S1]。')

        response = self.client.post(f"/api/v2/assets/{asset['id']}/questions/stream", json={'question': '第一段说什么？'})

        self.assertEqual(response.status_code, 200, response.text)
        events = response_events(response)
        self.assertEqual([event['type'] for event in events], ['delta', 'done'])
        self.assertEqual(events[0]['content'], '只引用第一段 [S1]。')
        self.assertEqual(events[1]['answer'], '只引用第一段 [S1]。')
        self.assertEqual(events[1]['citations'][0]['segment_id'], first['id'])
        self.assertEqual(events[1]['citations'][0]['quote'], first['text'])
        self.assertTrue(FakeCompletions.calls[0]['stream'])

    def test_edited_subtitle_is_used_for_prompt_and_citation(self):
        asset = self.seed_asset()
        first, _ = self.seed_segments(asset['id'], edited=True)
        self.set_answer('按编辑后的字幕回答 [S1]。')

        response = self.client.post(f"/api/v2/assets/{asset['id']}/questions", json={'question': '编辑后的字幕'})

        self.assertEqual(response.status_code, 200, response.text)
        citation = response.json()['citations'][0]
        self.assertEqual(citation['segment_id'], first['id'])
        self.assertEqual(citation['quote'], '编辑后的字幕：事务保证一组写入一起提交。')
        prompt_text = '\n'.join(flatten_strings(FakeCompletions.calls[0]))
        self.assertIn('编辑后的字幕：事务保证一组写入一起提交。', prompt_text)
        self.assertNotIn('原始字幕：事务保证一组写入一起提交。', prompt_text)

    def test_prepare_reads_only_this_assets_history_and_transcript(self):
        asset = self.seed_asset('Current')
        other = self.seed_asset('Other')
        self.seed_segments(asset['id'])
        self.seed_segments(other['id'])
        asyncio_run(qa_history.save_turn(asset['id'], '上一问', '上一答 [S1]', [{'segment_id': 'old'}]))
        asyncio_run(qa_history.save_turn(other['id'], '别的资产问题', '别的资产答案 [S1]', [{'segment_id': 'other'}]))
        self.set_answer('继续回答 [S1]。')

        response = self.client.post(f"/api/v2/assets/{asset['id']}/questions", json={'question': '继续解释'})

        self.assertEqual(response.status_code, 200, response.text)
        prompt_text = '\n'.join(flatten_strings(FakeCompletions.calls[0]))
        self.assertIn('上一问', prompt_text)
        self.assertIn('上一答 [S1]', prompt_text)
        self.assertIn('原始字幕：事务保证一组写入一起提交。', prompt_text)
        self.assertNotIn('别的资产问题', prompt_text)
        self.assertNotIn('别的资产答案 [S1]', prompt_text)
        other_history = self.client.get(f"/api/v2/assets/{other['id']}/questions").json()['messages']
        self.assertEqual([message['content'] for message in other_history], ['别的资产问题', '别的资产答案 [S1]'])

    def test_empty_and_truncated_questions_are_rejected_without_gateway_or_history(self):
        asset = self.seed_asset()
        self.seed_segments(asset['id'])
        for question in ('', ' ' * 2, 'x' * 4001):
            with self.subTest(question_length=len(question)):
                response = self.client.post(f"/api/v2/assets/{asset['id']}/questions", json={'question': question})
                self.assertEqual(response.status_code, 422)
        self.assertEqual(FakeCompletions.calls, [])
        self.assertEqual(self.client.get(f"/api/v2/assets/{asset['id']}/questions").json(), {'messages': []})

    def test_invalid_citation_is_error_and_is_not_persisted(self):
        asset = self.seed_asset()
        self.seed_segments(asset['id'])
        self.set_answer('这个结论没有有效来源 [S9]。')

        response = self.client.post(f"/api/v2/assets/{asset['id']}/questions/stream", json={'question': '无法引用的问题'})

        self.assertEqual(response.status_code, 200)
        events = response_events(response)
        self.assertEqual(events[-1]['type'], 'error')
        self.assertIn('引用', events[-1]['content'])
        self.assertEqual(self.client.get(f"/api/v2/assets/{asset['id']}/questions").json(), {'messages': []})

    def test_gateway_error_is_error_and_is_not_persisted(self):
        asset = self.seed_asset()
        self.seed_segments(asset['id'])

        async def fail(**_kwargs):
            raise RuntimeError('fixture gateway failure')

        with patch.object(FakeCompletions, 'create', side_effect=fail):
            response = self.client.post(f"/api/v2/assets/{asset['id']}/questions/stream", json={'question': '会失败的问题'})

        self.assertEqual(response.status_code, 200)
        events = response_events(response)
        self.assertEqual(events[-1]['type'], 'error')
        self.assertTrue(events[-1].get('content', '').strip())
        self.assertNotIn('fixture gateway failure', events[-1]['content'])
        self.assertNotIn('fx-key1', events[-1]['content'])
        self.assertEqual(self.client.get(f"/api/v2/assets/{asset['id']}/questions").json(), {'messages': []})

    def test_length_cut_keeps_the_written_answer_with_a_note(self):
        asset = self.seed_asset()
        self.seed_segments(asset['id'])
        FakeCompletions.next_chunks = [chunk('第一句讲事务 [S1]。第二句讲回滚 [S'), chunk(finish_reason='length')]

        response = self.client.post(f"/api/v2/assets/{asset['id']}/questions/stream", json={'question': '用三句话总结'})

        self.assertEqual(response.status_code, 200)
        done = response_events(response)[-1]
        self.assertEqual(done['type'], 'done')
        self.assertTrue(done['answer'].startswith('第一句讲事务 [S1]。第二句讲回滚'))
        self.assertNotIn('[S\n', done['answer'])
        self.assertIn('已在这里截断', done['answer'])
        saved = self.client.get(f"/api/v2/assets/{asset['id']}/questions").json()['messages']
        self.assertEqual(saved[1]['content'], done['answer'])

    def test_length_cut_before_any_text_is_error_and_not_persisted(self):
        asset = self.seed_asset()
        self.seed_segments(asset['id'])
        FakeCompletions.next_chunks = [chunk(finish_reason='length')]

        response = self.client.post(f"/api/v2/assets/{asset['id']}/questions/stream", json={'question': '截断的问题'})

        self.assertEqual(response_events(response)[-1]['type'], 'error')
        self.assertEqual(self.client.get(f"/api/v2/assets/{asset['id']}/questions").json(), {'messages': []})


def asyncio_run(awaitable):
    import asyncio
    return asyncio.run(awaitable)


if __name__ == '__main__':
    unittest.main()
