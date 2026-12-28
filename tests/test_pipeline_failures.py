import asyncio
import unittest
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import AsyncMock, patch

from backend.db import connection, schema
from backend.repositories import assets
from backend.services import knowledge_pipeline, v2_assets


class PipelineFailureTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.resources = ExitStack()
        self.root = Path(self.resources.enter_context(TemporaryDirectory(ignore_cleanup_errors=True)))
        self.resources.enter_context(patch.object(connection, 'DB_PATH', self.root / 'pipeline.db'))
        self.resources.enter_context(patch.object(schema, 'DB_PATH', self.root / 'pipeline.db'))
        await schema.init_db()

    async def asyncTearDown(self):
        pending = list(knowledge_pipeline._tasks)
        if pending:
            await asyncio.gather(*pending, return_exceptions=True)
        self.resources.close()

    async def _run_pipeline(self, cards, mindmap):
        with patch.object(knowledge_pipeline, 'get_openai_config') as config, \
             patch.object(knowledge_pipeline.asset_cards, 'generate_ai_flashcards', **cards), \
             patch.object(knowledge_pipeline, 'generate_mindmap', **mindmap), \
             patch.object(knowledge_pipeline.knowledge, 'schedule', new=AsyncMock()):
            config.return_value.is_configured = True
            await knowledge_pipeline.schedule(self.asset_id)
            await asyncio.gather(*list(knowledge_pipeline._tasks), return_exceptions=True)

    async def test_background_failure_is_shown_on_the_asset_and_cleared_on_success(self):
        asset = await assets.create('Pipeline target', 'url', source_uri='https://www.youtube.com/watch?v=x')
        self.asset_id = asset['id']
        await self._run_pipeline(
            {'side_effect': RuntimeError('模型网关超时 https://gw.example/key=abc')},
            {'new': AsyncMock(return_value={'root': {}})},
        )
        failures = await knowledge_pipeline.failures(self.asset_id)
        self.assertIn('模型网关超时', failures['cards'])
        self.assertNotIn('https://', failures['cards'])
        self.assertNotIn('mindmap', failures)
        detail = await v2_assets.get_asset_detail(self.asset_id)
        self.assertEqual(detail['pipeline_failures'], failures)

        await self._run_pipeline(
            {'new': AsyncMock(return_value={'created_count': 1})},
            {'new': AsyncMock(return_value={'root': {}})},
        )
        self.assertEqual(await knowledge_pipeline.failures(self.asset_id), {})

    async def test_mindmap_timeout_is_recorded_for_the_asset_page(self):
        asset = await assets.create('Map target', 'url', source_uri='https://www.youtube.com/watch?v=y')
        self.asset_id = asset['id']
        await self._run_pipeline(
            {'new': AsyncMock(return_value={'created_count': 0})},
            {'side_effect': asyncio.TimeoutError()},
        )
        self.assertEqual(await knowledge_pipeline.failures(self.asset_id), {'mindmap': '模型响应超时'})


if __name__ == '__main__':
    unittest.main()
