import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

from backend.db import connection, schema
from backend.repositories import assets, content
from backend.services import knowledge

OFFLINE = SimpleNamespace(is_configured=False, embedding_model='', base_url='', api_key=None)


async def _seed():
    rice = await assets.create('蛋炒饭怎么做', 'url', platform='bilibili')
    await content.create_segment(rice['id'], 0, 4000, '炒饭一定要用隔夜饭，米饭要煮得硬一点。')
    await content.create_segment(rice['id'], 4000, 9000, '锅要先烧热，大火快炒才有锅气。')
    rust = await assets.create('Async Rust - Tokio 简介', 'url', platform='bilibili')
    await content.create_segment(rust['id'], 0, 5000, 'Tokio 是 Rust 的异步运行时，负责调度任务。')
    await content.create_flashcard(rust['id'], 'Tokio 的作用是什么？', '提供异步运行时和任务调度。')
    return rice, rust


class KnowledgeBaseTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.directory = TemporaryDirectory(ignore_cleanup_errors=True)
        root = Path(self.directory.name)
        self.patches = [
            patch.object(connection, 'DATABASE_URL', ''),
            patch.object(connection, 'DB_PATH', root / 'kb.db'),
            patch.object(schema, 'DB_PATH', root / 'kb.db'),
            patch.object(knowledge, 'get_openai_config', return_value=OFFLINE),
        ]
        for item in self.patches:
            item.start()
        await schema.init_db()

    async def asyncTearDown(self):
        for item in reversed(self.patches):
            item.stop()
        self.directory.cleanup()

    def test_tokenizer_folds_traditional_chinese_and_drops_question_filler(self):
        self.assertEqual(knowledge.tokenize('裝飾器'), ['装饰', '饰器'])
        self.assertEqual(knowledge.query_terms('装饰器怎么用？'), ['装饰', '饰器'])

    async def test_bm25_ranks_the_matching_video_and_skips_unchanged_content(self):
        rice, rust = await _seed()
        first = await knowledge.reindex_all()
        self.assertEqual((first['indexed'], first['vectors']), (2, 0))
        self.assertEqual((await knowledge.reindex_all())['unchanged'], 2)
        result = await knowledge.search('tokio 调度')
        self.assertEqual(result['mode'], 'bm25')
        self.assertEqual(result['hits'][0]['asset_id'], rust['id'])
        rice_hit = (await knowledge.search('隔夜饭'))['hits'][0]
        self.assertEqual((rice_hit['asset_id'], rice_hit['kind'], rice_hit['start_ms']), (rice['id'], 'transcript', 0))
        await assets.delete(rust['id'])
        self.assertFalse(any(hit['asset_id'] == rust['id'] for hit in (await knowledge.search('tokio'))['hits']))

    async def test_answers_keep_only_cited_sources_and_create_a_titled_thread(self):
        await _seed()
        await knowledge.reindex_all()

        async def fake_deltas(_messages):
            for part in ('要用隔夜饭 [S1]', '，Tokio 负责调度 [S9]'):
                yield part

        online = SimpleNamespace(**{**OFFLINE.__dict__, 'is_configured': True})
        with patch.object(knowledge, 'get_openai_config', return_value=online), \
                patch.object(knowledge, '_deltas', fake_deltas), \
                patch.object(knowledge, 'resolve_embedding_model', return_value=''):
            events = [event async for event in knowledge.events('炒饭要注意什么？', None)]
        done = events[-1]
        self.assertEqual(done['type'], 'done')
        self.assertEqual([item['label'] for item in done['citations']], ['S1'])
        threads = await knowledge.list_threads()
        self.assertEqual((threads[0]['title'], threads[0]['turns']), ('炒饭要注意什么', 1))
        thread = await knowledge.get_thread(threads[0]['id'])
        self.assertEqual([message['role'] for message in thread['messages']], ['user', 'assistant'])


    async def test_threads_and_search_sessions_can_be_deleted_in_bulk(self):
        from backend.services import search_session_repository as sessions
        a, b, c = [await knowledge.create_thread(name) for name in ('一', '二', '三')]
        self.assertEqual(await knowledge.delete_threads([a['id'], b['id'], 'missing']), 2)
        self.assertEqual([item['id'] for item in await knowledge.list_threads()], [c['id']])
        self.assertEqual(await knowledge.delete_threads(None), 1)
        self.assertEqual(await knowledge.list_threads(), [])

        for sid in ('s-1', 's-2', 's-3'):
            await sessions.get_or_create(sid)
        self.assertEqual(await sessions.delete(['s-1', 's-3']), 2)
        self.assertEqual([item['session_id'] for item in await sessions.list_recent(50)], ['s-2'])
        with self.assertRaises(ValueError):
            await sessions.delete(['bad id; DROP'])
        self.assertEqual(await sessions.delete(None), 1)
        self.assertEqual(await sessions.list_recent(50), [])

@unittest.skipUnless(os.getenv('VINOTE_TEST_POSTGRES_URL'), 'set VINOTE_TEST_POSTGRES_URL to run PostgreSQL checks')
class PostgresBackendTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        from backend.db import pg
        self.pg = pg
        self.patches = [patch.object(connection, 'DATABASE_URL', os.environ['VINOTE_TEST_POSTGRES_URL']),
                        patch.object(knowledge, 'get_openai_config', return_value=OFFLINE)]
        for item in self.patches:
            item.start()
        async with connection.get_db() as db:
            await db.executescript('DROP SCHEMA public CASCADE; CREATE SCHEMA public;')
        await schema.init_db()

    async def asyncTearDown(self):
        await self.pg.close_pools()
        for item in reversed(self.patches):
            item.stop()

    async def test_repositories_and_hybrid_index_run_on_postgres(self):
        rice, rust = await _seed()
        self.assertEqual((await knowledge.reindex_all())['indexed'], 2)
        self.assertEqual((await knowledge.search('tokio'))['hits'][0]['asset_id'], rust['id'])
        self.assertEqual((await assets.rename(rice['id'], '新标题'))['title'], '新标题')
        self.assertTrue(await assets.delete(rice['id']))
        self.assertEqual((await assets.restore(rice['id']))['title'], '新标题')

