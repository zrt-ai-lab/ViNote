"""Backend-only streaming, public progress, and session replay contracts."""
from pathlib import Path
from types import SimpleNamespace
from tempfile import TemporaryDirectory
from unittest.mock import AsyncMock, patch
import unittest

from backend.db import connection, schema
from backend.services import search_session_repository as sessions
from backend.services import video_search_agent as agent_module


class SearchStreamContracts(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.directory = TemporaryDirectory(ignore_cleanup_errors=True)
        root = Path(self.directory.name)
        self.patches = [
            patch.object(connection, 'DB_PATH', root / 'stream.db'),
            patch.object(schema, 'DB_PATH', root / 'stream.db'),
        ]
        for item in self.patches:
            item.start()
        self.addAsyncCleanup(self.cleanup)
        await schema.init_db()

    async def cleanup(self):
        for item in reversed(self.patches):
            item.stop()
        self.directory.cleanup()

    async def test_steps_are_bounded_public_assistant_history(self):
        saved = await sessions.save('steps', [
            {'role': 'assistant', 'content': '', 'steps': [
                '正在搜索「Python」：youtube',
                '正在搜索「Python」：youtube',
                {'secret': 'drop'},
                ' x ' + 'a' * (sessions.MAX_STEP_CHARS + 20),
            ], 'tool_calls': [{'api_key': 'drop'}]},
        ], [])
        self.assertEqual(saved['messages'][0]['steps'], [
            '正在搜索「Python」：youtube',
            'x ' + 'a' * (sessions.MAX_STEP_CHARS - 2),
        ])
        raw = (await sessions.get('steps'))['messages'][0]
        self.assertNotIn('secret', str(raw))
        self.assertNotIn('tool_calls', str(raw))

    async def test_agent_emits_progress_and_persists_each_turn_steps(self):
        manager = SimpleNamespace(execute_search=AsyncMock(return_value={
            'success': True,
            'results': [{'title': 'Python', 'url': 'https://www.youtube.com/watch?v=fixture'}],
        }))
        config = SimpleNamespace(is_configured=True)

        async def fake_run(_prompt, _runtime_id, dispatch, emit):
            await dispatch('video_search', {'query': 'Python', 'platform': 'youtube', 'page': 1, 'max_results': 1})
            emit({'type': 'text_chunk', 'content': '找到结果'})
            return '找到结果'

        runtime = SimpleNamespace(run=AsyncMock(side_effect=fake_run))
        with patch.object(agent_module, 'get_openai_config', return_value=config), \
             patch.object(agent_module, 'HarnessRuntime', return_value=runtime):
            agent = agent_module.VideoSearchAgent(manager)
            self.addAsyncCleanup(agent.aclose)
            events = [event async for event in agent.process_message('搜索 Python', 'stream-session')]

        self.assertEqual(events[0], {'type': 'thinking', 'content': '正在准备搜索助手…'})
        self.assertIn('video_list', [event['type'] for event in events])
        self.assertIn('text_chunk', [event['type'] for event in events])
        self.assertEqual(events[-1], {'type': 'done'})
        record = await sessions.get('stream-session')
        assistant = record['messages'][-1]
        self.assertEqual(assistant['content'], '找到结果')
        self.assertTrue(assistant['steps'])
        self.assertTrue(any('Python' in step for step in assistant['steps']))

    async def test_narration_before_a_tool_call_moves_into_thinking(self):
        manager = SimpleNamespace(execute_search=AsyncMock(return_value={
            'success': True,
            'results': [{'title': 'Python', 'url': 'https://www.youtube.com/watch?v=fixture'}],
        }))
        config = SimpleNamespace(is_configured=True)

        async def fake_run(_prompt, _runtime_id, dispatch, emit):
            emit({'type': 'text_chunk', 'content': '我先去搜一下。'})
            emit({'type': 'tool_start'})
            result = await dispatch('video_search', {'query': 'Python', 'platform': 'youtube', 'page': 1, 'max_results': 1})
            self.assertEqual(result['videos'][0]['url'], 'https://www.youtube.com/watch?v=fixture')
            emit({'type': 'text_chunk', 'content': '推荐第 1 个'})
            return '推荐第 1 个'

        runtime = SimpleNamespace(run=AsyncMock(side_effect=fake_run))
        with patch.object(agent_module, 'get_openai_config', return_value=config), \
             patch.object(agent_module, 'HarnessRuntime', return_value=runtime):
            agent = agent_module.VideoSearchAgent(manager)
            self.addAsyncCleanup(agent.aclose)
            events = [event async for event in agent.process_message('搜索 Python', 'narration-session')]

        types = [event['type'] for event in events]
        self.assertIn({'type': 'text_reset', 'content': '我先去搜一下。'}, events)
        self.assertNotIn('tool_start', types)
        self.assertLess(types.index('text_reset'), types.index('video_list'))
        record = await sessions.get('narration-session')
        assistant = record['messages'][-1]
        self.assertEqual(assistant['content'], '推荐第 1 个')
        self.assertIn('我先去搜一下。', assistant['steps'])


    async def test_english_narration_is_dropped_but_the_chinese_search_step_stays(self):
        manager = SimpleNamespace(execute_search=AsyncMock(return_value={
            'success': True,
            'results': [{'title': 'Docker', 'url': 'https://www.youtube.com/watch?v=fixture'}],
        }))
        config = SimpleNamespace(is_configured=True)

        async def fake_run(_prompt, _runtime_id, dispatch, emit):
            emit({'type': 'text_chunk', 'content': "I'll search both platforms for Docker tutorials in Chinese."})
            emit({'type': 'tool_start'})
            await dispatch('video_search', {'query': 'Docker', 'platform': 'youtube', 'page': 1, 'max_results': 1})
            emit({'type': 'text_chunk', 'content': '推荐第 1 个'})
            return '推荐第 1 个'

        runtime = SimpleNamespace(run=AsyncMock(side_effect=fake_run))
        with patch.object(agent_module, 'get_openai_config', return_value=config), \
             patch.object(agent_module, 'HarnessRuntime', return_value=runtime):
            agent = agent_module.VideoSearchAgent(manager)
            self.addAsyncCleanup(agent.aclose)
            events = [event async for event in agent.process_message('搜索 Docker', 'english-narration-session')]

        resets = [event for event in events if event['type'] == 'text_reset']
        self.assertEqual(resets, [{'type': 'text_reset', 'content': ''}])
        record = await sessions.get('english-narration-session')
        assistant = record['messages'][-1]
        self.assertEqual(assistant['content'], '推荐第 1 个')
        self.assertFalse(any("I'll search" in step for step in assistant['steps']))
        self.assertTrue(any('正在搜索' in step for step in assistant['steps']))

    def test_english_chatter_detector_ignores_chinese_and_mixed_text(self):
        detect = agent_module._is_english_chatter
        self.assertTrue(detect("I'll search both platforms."))
        self.assertFalse(detect('我先搜一下 B 站'))
        self.assertFalse(detect('搜索 Docker 入门 tutorial'))
        self.assertFalse(detect(''))


class HarnessNotificationContracts(unittest.IsolatedAsyncioTestCase):
    async def test_tokens_are_forwarded_without_waiting_for_final_response(self):
        events = []

        class FakeSession:
            def run(self, _prompt, on_notification):
                event = lambda kind, data: on_notification(SimpleNamespace(
                    method='session.event',
                    payload={'sessionId': SESSION_ID, 'event': {'type': kind, 'data': data}},
                ))
                event('turn/start', {'turn': 1})
                event('step/start', {'turn': 1, 'step': 1})
                event('tool/call', {'turn': 1, 'step': 1, 'callId': 'call-1', 'name': 'video_search'})
                event('assistant/message', {'stream': [
                    {'type': 'text-chunks', 'texts': ['第', '一']},
                ]})
                event('tool/result', {'message': {'source': {'callId': 'call-1'}}})
                return SimpleNamespace(finish_reason='completed', final_response='第一')

        class FakeSdk:
            def __init__(self, **_kwargs):
                pass

            def start_session(self, _session_id):
                return FakeSession()

            def close(self):
                pass

        SESSION_ID = '12345678-1234-4234-8234-123456789012'
        config = SimpleNamespace(
            base_url='http://127.0.0.1:9/v1/chat/completions',
            api_key='fx-key2',
            model='fixture-model',
        )
        dispatch = AsyncMock()
        with patch('deepseek_harness.DeepSeekHarness', FakeSdk):
            from backend.agent_runtime.harness import HarnessRuntime
            result = await HarnessRuntime(config, Path('/tmp/vinote-stream-test'), timeout=5).run(
                'fixture prompt', SESSION_ID, dispatch, events.append,
            )

        self.assertEqual(result, '第一')
        self.assertEqual([event['content'] for event in events if event['type'] == 'text_chunk'], ['第', '一'])
        self.assertTrue(any(event['type'] == 'thinking' for event in events))
        self.assertTrue(any('搜索工具' in event.get('content', '') for event in events))
        self.assertEqual([event['type'] for event in events].count('tool_start'), 1)
        self.assertNotIn('fx-key2', str(events))
        self.assertNotIn('fixture-model', str(events))


if __name__ == '__main__':
    unittest.main()
