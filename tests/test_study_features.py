import asyncio
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.db import connection, schema
from backend.repositories import assets, content
from backend.routers import v2_dashboard, v2_highlights, v2_import, v2_knowledge, v2_review
from backend.services import chapters, import_video, review
from backend.services.video_link import normalize_source_url, video_key


class StudyFeatureTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory(ignore_cleanup_errors=True)
        root = Path(self.tmp.name)
        self.patches = [patch.object(connection, 'DB_PATH', root / 'vinote.db'), patch.object(schema, 'DB_PATH', root / 'vinote.db')]
        for item in self.patches:
            item.start()
        self.addCleanup(self._cleanup)
        asyncio.run(schema.init_db())
        app = FastAPI()
        for router in (v2_review.router, v2_highlights.router, v2_import.router, v2_dashboard.router, v2_knowledge.router):
            app.include_router(router)
        self.client = TestClient(app)

    def _cleanup(self):
        for item in reversed(self.patches):
            item.stop()
        self.tmp.cleanup()

    def test_review_intervals_grow_with_each_remembered_review(self):
        start = datetime(2026, 1, 1, tzinfo=timezone.utc)
        self.assertEqual(review.schedule('forgotten', 3, now=start), ('2026-01-02 00:00:00', 0))
        self.assertEqual(review.schedule('unsure', 3, now=start), ('2026-01-04 00:00:00', 0))
        self.assertEqual(review.schedule('remembered', 0, now=start), ('2026-01-08 00:00:00', 1))
        self.assertEqual(review.schedule('remembered', 1, now=start), ('2026-01-15 00:00:00', 2))
        self.assertEqual(review.schedule('remembered', 9, now=start)[0], '2026-03-02 00:00:00')

    def test_rated_cards_leave_the_queue_until_they_are_due(self):
        asset = asyncio.run(assets.create('Tokio', 'upload'))
        first = asyncio.run(content.create_flashcard(asset['id'], 'Tokio 是什么？', '异步运行时'))
        second = asyncio.run(content.create_flashcard(asset['id'], 'block_on 做什么？', '驱动 Future 完成'))
        self.assertEqual(self.client.get('/api/v2/review/summary').json()['due'], 2)
        self.assertEqual(self.client.get('/api/v2/dashboard').json()['due_cards'], 2)

        rated = self.client.post(f"/api/v2/review/{first['id']}", json={'state': 'remembered'}).json()
        self.assertEqual(rated['review_state'], 'remembered')
        self.assertEqual(rated['review_hint'], '7 天后再看')
        self.assertEqual([card['id'] for card in self.client.get('/api/v2/review').json()], [second['id']])
        summary = self.client.get('/api/v2/review/summary').json()
        self.assertEqual((summary['due'], summary['total'], summary['learned']), (1, 2, 1))
        self.assertEqual(self.client.get('/api/v2/dashboard').json()['due_cards'], 1)

        # The per-video rating endpoint schedules the same way.
        again = self.client.post(f"/api/v2/assets/{asset['id']}/flashcards/{second['id']}/review", json={'state': 'forgotten'}).json()
        self.assertEqual(again['review_hint'], '明天再看')
        self.assertEqual(self.client.get('/api/v2/review').json(), [])

        # A day later the forgotten card is due again.
        past = (datetime.now(timezone.utc) - timedelta(minutes=1)).strftime('%Y-%m-%d %H:%M:%S')
        asyncio.run(content.review_flashcard(second['id'], 'forgotten', next_review_at=past))
        self.assertEqual([card['id'] for card in self.client.get('/api/v2/review').json()], [second['id']])

    def test_highlights_are_collected_across_videos_and_searchable(self):
        rust = asyncio.run(assets.create('Async Rust', 'upload'))
        rice = asyncio.run(assets.create('蛋炒饭', 'upload'))
        segment = asyncio.run(content.create_segment(rust['id'], 0, 2000, 'Tokio 负责调度任务'))
        asyncio.run(content.create_highlight(rust['id'], 0, 2000, 'Tokio 负责调度任务', segment_id=segment['id'], user_note='重点'))
        asyncio.run(content.create_highlight(rice['id'], 0, 1000, '要用隔夜饭'))
        rows = self.client.get('/api/v2/highlights').json()
        self.assertEqual({row['asset_title'] for row in rows}, {'Async Rust', '蛋炒饭'})
        self.assertEqual([row['text_snapshot'] for row in self.client.get('/api/v2/highlights?q=隔夜').json()], ['要用隔夜饭'])
        self.assertEqual(len(self.client.get('/api/v2/highlights?q=重点').json()), 1)
        asyncio.run(assets.delete(rice['id']))
        self.assertEqual(len(self.client.get('/api/v2/highlights').json()), 1)

    def test_chapters_follow_the_mind_map_or_fall_back_to_time_windows(self):
        segments = [{'start_ms': i * 60_000, 'end_ms': i * 60_000 + 50_000, 'text': f'第{i}段，讲内容 {i}'} for i in range(12)]
        windows = chapters.from_segments(segments)
        self.assertGreaterEqual(len(windows), 2)
        self.assertEqual(windows[0]['start_ms'], 0)
        self.assertTrue(all(a['start_ms'] < b['start_ms'] for a, b in zip(windows, windows[1:])))
        mindmap = {'root': {'children': [
            {'title': '核心架构', 'summary': '节点与 Pod', 'type': 'topic', 'citations': [{'start_ms': 31000, 'end_ms': 40000}], 'children': []},
            {'title': '为什么需要', 'summary': '', 'type': 'topic', 'citations': [{'start_ms': 0, 'end_ms': 9000}], 'children': []},
        ]}}
        self.assertEqual([item['title'] for item in chapters.build(segments, mindmap)], ['为什么需要', '核心架构'])

    def test_series_preview_marks_existing_parts_and_import_skips_them(self):
        base = 'https://www.bilibili.com/video/BV1rpWjevEip'
        existing = asyncio.run(assets.create('第 1 集', 'url', source_uri=base + '?p=1'))
        probe = {'kind': 'series', 'title': '全套教程', 'items': [
            {'index': i, 'title': f'第 {i} 集', 'url': f'{base}?p={i}', 'duration_ms': 1000} for i in (1, 2, 3)]}
        with patch.object(import_video, '_bilibili_parts', return_value=probe):
            preview = self.client.get('/api/v2/import/preview', params={'url': base}).json()
        self.assertEqual(preview['kind'], 'series')
        self.assertEqual([item['exists'] for item in preview['items']], [True, False, False])
        self.assertEqual(preview['items'][0]['asset_id'], existing['id'])

        started = []
        with patch.object(import_video, 'schedule_job', side_effect=lambda job, url, is_url: started.append(url)):
            result = self.client.post('/api/v2/import/series', json={'items': [
                {'url': item['url'], 'title': item['title']} for item in preview['items']]}).json()
        self.assertEqual((result['created'], result['skipped']), (2, 1))
        self.assertEqual(started, [f'{base}?p=2', f'{base}?p=3'])
        self.assertEqual(self.client.get('/api/v2/import/preview', params={'url': 'https://example.com/x'}).status_code, 422)

    def test_video_keys_normalise_links_from_every_platform(self):
        self.assertEqual(video_key('https://www.bilibili.com/video/BV1rpWjevEip/?spm_id_from=x'), 'bili:BV1rpWjevEip')
        self.assertEqual(video_key('https://www.bilibili.com/video/BV1rpWjevEip?p=3'), 'bili:BV1rpWjevEip:p3')
        self.assertEqual(video_key('https://youtu.be/dQw4w9WgXcQ?t=3'), video_key('https://www.youtube.com/watch?v=dQw4w9WgXcQ'))
        self.assertEqual(video_key('https://www.douyin.com/video/7300000000000000001'), 'dy:7300000000000000001')
        self.assertIsNone(video_key('https://example.com/video'))

    def test_douyin_share_text_extracts_the_video_url(self):
        text = '复制打开抖音，看看【喜欢编程的杨同学的作品】 https://v.douyin.com/UMMk9hHNOhQ/ 07/01 vFh:/ f@O.kp'
        self.assertEqual(normalize_source_url(text), 'https://v.douyin.com/UMMk9hHNOhQ/')

    def test_douyin_share_text_keeps_live_room_for_live_diagnosis(self):
        text = '复制打开抖音，直接观看直播！ https://v.douyin.com/Nf5everWClU/ 5@9.com'
        self.assertEqual(normalize_source_url(text), 'https://v.douyin.com/Nf5everWClU/')


if __name__ == '__main__':
    unittest.main()
