import asyncio
import unittest
from pathlib import Path
from types import SimpleNamespace
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.db import connection, schema
from backend.repositories import assets, content, jobs
from backend.routers import v2_knowledge
from backend.routers.v2_knowledge import router
from backend.services import asset_cards, v2_ingestion


class V2KnowledgeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory(ignore_cleanup_errors=True)
        root = Path(self.tmp.name)
        offline = SimpleNamespace(is_configured=False)
        self.patches = [patch.object(connection, "DB_PATH", root / "vinote.db"), patch.object(schema, "DB_PATH", root / "vinote.db"), patch.object(v2_ingestion, "UPLOAD_DIR", root),
                        patch.object(v2_knowledge, "get_openai_config", return_value=offline),
                        patch.object(v2_ingestion, "get_openai_config", return_value=offline)]
        for item in self.patches: item.start()
        self.addCleanup(self._cleanup)
        asyncio.run(schema.init_db())
        app = FastAPI(); app.include_router(router); self.client = TestClient(app)

    def _cleanup(self):
        for item in reversed(self.patches): item.stop()
        self.tmp.cleanup()

    def test_questions_require_a_persisted_transcript(self):
        asset = asyncio.run(assets.create("Lesson", "upload"))
        response = self.client.post(f"/api/v2/assets/{asset['id']}/questions", json={"question": "SQLite"})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(self.client.get(f"/api/v2/assets/{asset['id']}/questions").json(), {"messages": []})

    def test_ai_cards_replace_transcript_copies_and_keep_hand_written_cards(self):
        asset = asyncio.run(assets.create("Lesson", "upload"))
        first = asyncio.run(content.create_segment(asset["id"], 0, 4000, "SQLite 事务通过提交保证一组写入同时生效，并且失败时可以回滚。"))
        asyncio.run(content.create_segment(asset["id"], 4000, 9000, "WAL 模式让读写可以并发进行，适合桌面应用使用。"))
        basic = asyncio.run(asset_cards.generate_basic_flashcards(asset["id"]))["cards"]
        self.assertTrue(all(asset_cards.is_basic_question(card["question"]) for card in basic))
        reviewed = basic[0]
        asyncio.run(content.review_flashcard(reviewed["id"], "remembered"))
        manual = asyncio.run(content.create_flashcard(asset["id"], "我自己写的问题？", "答案"))

        body = ('{"cards":[{"type":"原理","q":"SQLite 事务失败时会怎样？","a":"会回滚，整组写入都不会生效。",'
                '"points":["提交前的写入都可撤销","保证一组写入要么全成要么全不成"],"example":"转账时扣款和入账一起回滚","ref":1},'
                '{"type":"方法","q":"WAL 模式带来什么好处？","a":"读写可以并发进行。","points":["适合桌面应用"],"ref":2},'
                '{"type":"结论","q":"视频中提到的第一种模式是什么？","a":"WAL","ref":2},'
                '{"q":"坏卡片","a":"x","ref":99}]}')
        calls = []

        class FakeStream:
            def __init__(self, text):
                self.frames = [SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content=text[i:i + 40]))]) for i in range(0, len(text), 40)]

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
            def __init__(self, **_kwargs):
                self.chat = SimpleNamespace(completions=SimpleNamespace(create=self.create))

            async def create(self, **kwargs):
                calls.append(kwargs)
                return FakeStream(body)

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return False

        config = SimpleNamespace(is_configured=True, api_key="k", base_url="http://127.0.0.1:9/v1", model="m", timeout=30)
        with patch.object(asset_cards, "AsyncOpenAI", FakeClient), patch.object(asset_cards, "get_openai_config", return_value=config):
            result = asyncio.run(asset_cards.generate_ai_flashcards(asset["id"]))
        self.assertTrue(calls[0]["stream"])

        self.assertEqual(result["mode"], "ai")
        self.assertEqual(result["created_count"], 2)
        cards = asyncio.run(content.list_flashcards(asset["id"]))
        questions = {card["question"] for card in cards}
        self.assertIn("SQLite 事务失败时会怎样？", questions)
        self.assertNotIn(reviewed["question"], questions)
        self.assertIn(manual["question"], questions)
        self.assertEqual(len(cards), 3)
        ai_card = next(card for card in cards if card["question"] == "SQLite 事务失败时会怎样？")
        self.assertEqual(ai_card["segment_id"], first["id"])
        self.assertEqual(ai_card["kind"], "原理")
        self.assertEqual(ai_card["points"], ["提交前的写入都可撤销", "保证一组写入要么全成要么全不成"])
        self.assertEqual(ai_card["example"], "转账时扣款和入账一起回滚")
        self.assertNotIn("视频中提到的第一种模式是什么？", questions)

    def test_truncated_model_reply_keeps_complete_cards(self):
        reply = '{"cards":[{"type":"概念","q":"Tokio 是什么？","a":"Rust 的异步运行时。","ref":1},{"type":"方法","q":"怎么'
        cards = asset_cards._decode_cards(reply)
        self.assertEqual([card["q"] for card in cards], ["Tokio 是什么？"])

    def test_transcript_save_leaves_cards_to_the_model_when_configured(self):
        from backend.domain import JobStatus

        asset = asyncio.run(assets.create("Lesson", "upload"))
        job = asyncio.run(jobs.create(asset["id"], "transcribe"))
        running = asyncio.run(jobs.transition(job["id"], JobStatus.QUEUED, JobStatus.RUNNING, stage="saving"))
        rows = [{"start_ms": 100, "end_ms": 1800, "text": "事务失败时可以回滚，保证数据不会部分提交。"}]
        with patch.object(v2_ingestion, "get_openai_config", return_value=SimpleNamespace(is_configured=True)):
            asyncio.run(v2_ingestion._save(running, rows))
        self.assertEqual((asyncio.run(jobs.get(job["id"])))["status"], "completed")
        self.assertEqual(asyncio.run(content.list_flashcards(asset["id"])), [])
        self.assertIn("AI 正在提炼知识卡片", asyncio.run(jobs.list_events(job["id"]))[-1]["message"])

    def test_flashcard_review_updates_existing_card_only(self):
        asset = asyncio.run(assets.create("Lesson", "upload"))
        card = asyncio.run(content.create_flashcard(asset["id"], "问题", "答案"))
        path = f"/api/v2/assets/{asset['id']}/flashcards/{card['id']}/review"

        response = self.client.post(path, json={"state": "remembered"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["review_state"], "remembered")
        self.assertEqual(self.client.post(path, json={"state": "nope"}).status_code, 422)

        other = asyncio.run(assets.create("Other", "upload"))
        self.assertEqual(self.client.post(f"/api/v2/assets/{other['id']}/flashcards/{card['id']}/review", json={"state": "unsure"}).status_code, 404)
    def test_generate_flashcards_is_source_linked_and_idempotent(self):
        asset = asyncio.run(assets.create("Lesson", "upload"))
        first = asyncio.run(content.create_segment(asset["id"], 0, 500, "开场欢迎大家。"))
        second = asyncio.run(content.create_segment(
            asset["id"], 1000, 3500,
            "SQLite 事务通过提交保证一组写入同时生效，并且失败时可以回滚。",
        ))

        response = self.client.post(f"/api/v2/assets/{asset['id']}/flashcards/generate")
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body["created_count"], 1)
        self.assertEqual(body["existing_count"], 0)
        self.assertEqual(len(body["cards"]), 1)
        card = body["cards"][0]
        self.assertEqual(card["segment_id"], second["id"])
        self.assertIn(card["answer"], second["text"])
        self.assertNotEqual(card["question"], "这段内容讲了什么？")
        self.assertNotEqual(card["answer"], first["text"])

        asyncio.run(content.review_flashcard(card["id"], "remembered"))
        retry = self.client.post(f"/api/v2/assets/{asset['id']}/flashcards/generate")
        self.assertEqual(retry.status_code, 200, retry.text)
        retry_body = retry.json()
        self.assertEqual(retry_body["created_count"], 0)
        self.assertEqual(retry_body["existing_count"], 1)
        self.assertEqual(retry_body["cards"][0]["id"], card["id"])
        self.assertEqual(retry_body["cards"][0]["review_state"], "remembered")

    def test_generate_flashcards_reports_missing_transcript_or_asset(self):
        asset = asyncio.run(assets.create("Empty", "upload"))
        response = self.client.post(f"/api/v2/assets/{asset['id']}/flashcards/generate")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(self.client.post("/api/v2/assets/missing/flashcards/generate").status_code, 404)

    def test_card_generator_does_not_change_persisted_transcript_on_failure(self):
        from backend.domain import JobStatus
        from backend.repositories import jobs
        from backend.services import v2_ingestion

        asset = asyncio.run(assets.create("Lesson", "upload"))
        job = asyncio.run(jobs.create(asset["id"], "transcribe"))
        running = asyncio.run(jobs.transition(job["id"], JobStatus.QUEUED, JobStatus.RUNNING, stage="saving"))
        rows = [{"start_ms": 100, "end_ms": 1800, "text": "事务失败时可以回滚，保证数据不会部分提交。"}]

        async def fail_after_insert(db, asset_id):
            await db.execute("INSERT INTO flashcards(id, asset_id, question, answer) VALUES ('partial', ?, 'q', 'a')", (asset_id,))
            raise RuntimeError("card failure")

        with patch.object(asset_cards, "generate_cards_in_transaction", fail_after_insert), self.assertLogs(v2_ingestion.logger, level="ERROR"):
            asyncio.run(v2_ingestion._save(running, rows))

        saved_job = asyncio.run(jobs.get(job["id"]))
        self.assertEqual(saved_job["status"], "completed")
        saved_segments = asyncio.run(content.list_segments(asset["id"]))
        self.assertEqual(len(saved_segments), 1)
        self.assertEqual(saved_segments[0]["text"], rows[0]["text"])
        self.assertEqual(asyncio.run(content.list_flashcards(asset["id"])), [])
        self.assertIn("卡片生成失败", asyncio.run(jobs.list_events(job["id"]))[-1]["message"])
        self.assertEqual(self.client.post(f"/api/v2/assets/{asset['id']}/flashcards/generate").json()["created_count"], 1)

    def test_transcript_save_automatically_creates_source_card(self):
        from backend.domain import JobStatus
        from backend.repositories import jobs
        from backend.services import v2_ingestion

        asset = asyncio.run(assets.create("Lesson", "upload"))
        job = asyncio.run(jobs.create(asset["id"], "transcribe"))
        running = asyncio.run(jobs.transition(job["id"], JobStatus.QUEUED, JobStatus.RUNNING, stage="saving"))
        rows = [{"start_ms": 100, "end_ms": 1800, "text": "事务失败时可以回滚，保证数据不会部分提交。"}]

        async def observe_during_save():
            entered, resume = asyncio.Event(), asyncio.Event()
            generate = asset_cards.generate_cards_in_transaction

            async def pause(db, asset_id):
                entered.set()
                await resume.wait()
                return await generate(db, asset_id)

            with patch.object(asset_cards, "generate_cards_in_transaction", pause):
                save = asyncio.create_task(v2_ingestion._save(running, rows))
                try:
                    await asyncio.wait_for(entered.wait(), 3)
                    self.assertEqual((await jobs.get(job["id"]))["status"], "running")
                    self.assertNotIn("completed", [e["status"] for e in await jobs.list_events(job["id"])])
                finally:
                    resume.set()
                    await save
            self.assertEqual((await jobs.list_events(job["id"]))[-1]["status"], "completed")

        asyncio.run(observe_during_save())

        cards = asyncio.run(content.list_flashcards(asset["id"]))
        self.assertEqual(len(cards), 1)
        self.assertEqual(cards[0]["segment_id"], (asyncio.run(content.list_segments(asset["id"]))[0]["id"]))
        self.assertIn(cards[0]["answer"], rows[0]["text"])
