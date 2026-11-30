"""Transcript-grounded flashcards for a media asset.

Deterministic cards copy one transcript sentence and need no model, so they are
created inside the transcript commit. When a model is configured, model-written
cards replace the unreviewed deterministic ones; every card keeps a source segment.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import uuid
from dataclasses import dataclass

from openai import APIError, APITimeoutError, AsyncOpenAI

from backend.config.ai_config import get_openai_config
from backend.db.connection import get_db
from backend.repositories.content import decode_flashcard

logger = logging.getLogger(__name__)


MAX_AUTO_CARDS = 50
MIN_ANSWER_CHARS = 12
_SENTENCE_SPLIT = re.compile(r"(?<=[。！？!?；;])\s+|(?<=[。！？!?；;])(?=[^\s])")
_WHITESPACE = re.compile(r"\s+")
_LEADING_NOISE = re.compile(r"^[\s\-•·]+")
_REPEATED = re.compile(r"(.)\1{5,}")


class AssetCardsError(Exception):
    """Expected failure while preparing cards for an asset."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class CardCandidate:
    segment_id: str
    start_ms: int
    end_ms: int
    source_text: str
    question: str
    answer: str


def _clean_text(value: object) -> str:
    return _WHITESPACE.sub(" ", str(value or "")).strip()


def _sentences(text: str) -> list[str]:
    parts = [_LEADING_NOISE.sub("", part).strip() for part in _SENTENCE_SPLIT.split(text)]
    return [part for part in parts if len(part) >= MIN_ANSWER_CHARS]


def _anchor(sentence: str) -> str:
    head = re.split(r"[，,：:。！？!?；;（）()]", sentence, maxsplit=1)[0].strip()
    if len(head) < 2:
        head = sentence[:24].strip()
    return head[:24]


def _question(sentence: str, ordinal: int) -> str:
    colon = re.split(r"[：:]", sentence, maxsplit=1)
    if len(colon) == 2 and 2 <= len(colon[0].strip()) <= 24:
        return f"原文如何说明“{colon[0].strip()}”？"

    subject_match = re.match(r"^(.{2,24}?)(?:是|为|指|包括|分为|分成)(.+)$", sentence)
    if subject_match:
        return f"原文中“{subject_match.group(1).strip()}”的说明是什么？"

    if re.search(r"(?:先.+再|首先.+然后|步骤|流程|顺序)", sentence):
        return f"原文描述的步骤顺序是什么（{_anchor(sentence)}）？"

    if re.search(r"(?:因为|由于|原因|目的)", sentence):
        return f"原文给出的原因或目的是什么（{_anchor(sentence)}）？"

    templates = (
        "“{anchor}”对应的原文要点是什么？",
        "关于“{anchor}”，原文给出了什么说明？",
        "原文中“{anchor}”涉及什么内容？",
    )
    return templates[ordinal % len(templates)].format(anchor=_anchor(sentence))


def build_card_candidates(segments: list[dict], *, limit: int = MAX_AUTO_CARDS) -> list[CardCandidate]:
    """Build stable candidates from transcript text without adding facts."""
    candidates: list[CardCandidate] = []
    for segment in segments:
        text = _clean_text(segment.get("edited_text") or segment.get("text"))
        if not text:
            continue
        sentences = _sentences(text)
        if not sentences:
            continue
        # Prefer the longest complete sentence in this source segment. It is
        # still copied verbatim and avoids producing cards from greetings.
        sentences = [value for value in sentences if not _REPEATED.search(value)]
        if not sentences:
            continue
        answer = max(sentences, key=lambda value: (len(value), value))
        candidates.append(CardCandidate(
            segment_id=str(segment["id"]),
            start_ms=int(segment["start_ms"]),
            end_ms=int(segment["end_ms"]),
            source_text=text,
            question=_question(answer, len(candidates)),
            answer=answer,
        ))
        if len(candidates) >= limit:
            break
    return candidates


async def generate_basic_flashcards(asset_id: str) -> dict:
    """Serialize explicit backfills, including concurrent requests."""
    async with get_db() as db:
        await db.execute("BEGIN IMMEDIATE")
        result = await generate_cards_in_transaction(db, asset_id)
        await db.commit()
        return result


async def generate_cards_in_transaction(db, asset_id: str) -> dict:
    """Use the caller's write transaction; never commit or roll it back here."""
    async with db.execute(
        "SELECT id FROM media_assets WHERE id = ? AND deleted_at IS NULL", (asset_id,)
    ) as cursor:
        if await cursor.fetchone() is None:
            raise AssetCardsError("asset_not_found", "Asset not found")

    async with db.execute(
        "SELECT id, start_ms, end_ms, text, edited_text FROM transcript_segments "
        "WHERE asset_id = ? ORDER BY start_ms, end_ms, id", (asset_id,)
    ) as cursor:
        segments = [dict(row) for row in await cursor.fetchall()]
    if not segments:
        raise AssetCardsError("transcript_not_ready", "Transcript is not ready")

    candidates = build_card_candidates(segments)
    created: list[dict] = []
    existing: list[dict] = []
    for candidate in candidates:
        async with db.execute(
            "SELECT * FROM flashcards WHERE asset_id = ? AND segment_id = ? "
            "ORDER BY created_at, id LIMIT 1",
            (asset_id, candidate.segment_id),
        ) as cursor:
            row = await cursor.fetchone()
        if row is not None:
            existing.append(dict(row))
            continue

        card_id = str(uuid.uuid4())
        async with db.execute(
            "INSERT INTO flashcards "
            "(id, asset_id, segment_id, question, answer) VALUES (?, ?, ?, ?, ?) "
            "RETURNING *",
            (card_id, asset_id, candidate.segment_id, candidate.question, candidate.answer),
        ) as cursor:
            row = await cursor.fetchone()
        created.append(dict(row))

    return {
        "asset_id": asset_id,
        "created_count": len(created),
        "existing_count": len(existing),
        "cards": [decode_flashcard(card) for card in created + existing],
    }



# ---------------------------------------------------------------------------
# Model-written cards. The deterministic cards above remain the offline fallback.
#
# The transcript is cut into time chapters and each chapter is turned into cards
# by its own streamed request, so long videos stay fast, fully covered and never
# lose the whole deck to one oversized response.

CARD_KINDS = ("概念", "原理", "方法", "对比", "误区", "数据", "结论")
AI_MAX_CARDS = 30
CHAPTER_CHARS = 5200
MAX_CHAPTERS = 8
CHAPTER_SOURCE_CHARS = 9000
CHAPTER_TIMEOUT = 150
CHAPTER_CONCURRENCY = 3
_BASIC_QUESTION = re.compile(
    r"^(?:原文如何说明“.+”？|原文中“.+”的说明是什么？|原文描述的步骤顺序是什么（.+）？|原文给出的原因或目的是什么（.+）？"
    r"|“.+”对应的原文要点是什么？|关于“.+”，原文给出了什么说明？|原文中“.+”涉及什么内容？)$"
)
_VAGUE_QUESTION = re.compile(r"(视频|原文|字幕|作者|up ?主|博主|讲者|老师)(中|里|里面)?(提到|说|讲|介绍|认为|指出)|第[一二三四五六七八九十\d]+(种|个|步|点)是什么")

AI_SYSTEM = """你是一位资深知识编辑，把视频字幕提炼成「知识卡片」：每张卡片是一条脱离视频也成立、值得长期记住的知识。

先读懂这一部分在讲什么，再提炼：
- 只要可迁移的知识：概念定义、原理与因果、方法步骤、对比区别、常见误区、关键数据、核心结论。
- 跳过寒暄、广告、课程宣传、自我介绍和纯操作口播（如“我们点开这里”“先新建一个文件”）。
- 字幕来自语音识别，常有同音错字（例如“桃球/TOKU”=Tokio，“一部”=异步，“带马”=代码，“拍损”=Python）。结合标题和上下文还原正确术语再写；繁体一律写成简体。
- 只使用字幕里有的信息，不编造视频没讲的事实。

每张卡片字段：
- type：概念 / 原理 / 方法 / 对比 / 误区 / 数据 / 结论 之一。
- q：像好老师出的题，问“是什么 / 为什么 / 怎么做 / 有何区别 / 要注意什么”。问题独立成立；禁止“视频中提到…”“作者认为…”“第一种是什么”这类问法。
- a：一到两句直接回答，自洽完整，不超过 80 字。
- points：2 到 4 条关键要点，每条不超过 28 字，补充条件、步骤、细节或理由，不要重复 a。
- example：视频里给出的例子、类比或场景，一句话；没有就写空字符串。
- ref：最能支撑这张卡片的字幕编号，必须来自给出的编号。

卡片之间不要重复。语言跟随字幕（中文字幕用简体中文）。
课程介绍、开场白类内容也有可记的信息：课程分几部分、学习路线、每部分学什么、需要准备的环境和资料、适合谁学，照样提炼。
只有纯寒暄或广告、确实没有任何可记信息时才返回 {"cards":[]}。
只输出 JSON：{"cards":[{"type":"原理","q":"问题","a":"答案","points":["要点"],"example":"","ref":12}]}"""


def _manual(card: dict) -> bool:
    return card.get("kind") == "手写" or '"manual"' in (card.get("detail_json") or "")


def is_basic_question(question: str) -> bool:
    return bool(_BASIC_QUESTION.match(question or ""))


def _decode_cards(body: object) -> list:
    """Read {"cards": [...]}; salvage complete card objects from a cut-off reply."""
    if not isinstance(body, str) or not body.strip():
        raise AssetCardsError("model_output", "模型没有返回卡片内容")
    text = body[:60000]
    decoder = json.JSONDecoder()
    salvaged: list = []
    index = 0
    while index < len(text):
        start = text.find("{", index)
        if start < 0:
            break
        try:
            value, end = decoder.raw_decode(text, start)
        except (ValueError, RecursionError):
            index = start + 1
            continue
        if isinstance(value, dict) and isinstance(value.get("cards"), list):
            return value["cards"]
        if isinstance(value, dict) and "q" in value:
            salvaged.append(value)
            index = end
            continue
        index = start + 1
    if salvaged:
        return salvaged
    raise AssetCardsError("model_output", "模型返回的卡片格式不完整")


def _bigrams(value: str) -> set[str]:
    compact = re.sub(r"[\W_]+", "", value.lower())
    return {compact[i:i + 2] for i in range(len(compact) - 1)} or {compact}


def _near_duplicate(question: str, seen: list[set[str]]) -> bool:
    grams = _bigrams(question)
    return any(len(grams & other) / max(1, len(grams | other)) >= 0.6 for other in seen)


def normalize_ai_cards(raw_cards: list, sources: dict[int, dict], *, limit: int = AI_MAX_CARDS) -> list[dict]:
    cards: list[dict] = []
    seen: list[set[str]] = []
    for item in raw_cards:
        if not isinstance(item, dict):
            continue
        question = _clean_text(item.get("q"))[:200]
        answer = _clean_text(item.get("a"))[:600]
        ref = item.get("ref")
        if isinstance(ref, str) and ref.strip().isdigit():
            ref = int(ref.strip())
        if len(question) < 4 or len(answer) < 2 or type(ref) is not int or ref not in sources:
            continue
        if _VAGUE_QUESTION.search(question) or _near_duplicate(question, seen):
            continue
        points_raw = item.get("points")
        points = [_clean_text(point)[:80] for point in points_raw if _clean_text(point)] if isinstance(points_raw, list) else []
        points = [point for point in points if point != answer][:4]
        example = _clean_text(item.get("example"))[:160]
        kind = _clean_text(item.get("type"))
        seen.append(_bigrams(question))
        row = sources[ref]
        cards.append({
            "segment_id": str(row["id"]), "start_ms": int(row["start_ms"]),
            "question": question, "answer": answer,
            "kind": kind if kind in CARD_KINDS else "结论",
            "detail": {"points": points, "example": example} if points or example else {},
        })
        if len(cards) >= limit:
            break
    return cards


def build_chapters(segments: list[dict]) -> list[list[tuple[int, dict]]]:
    """Number usable subtitles and cut them into time-ordered chapters of similar length."""
    usable = [row for row in segments if _clean_text(row.get("edited_text") or row.get("text"))]
    numbered = list(enumerate(usable, 1))
    total = sum(len(_clean_text(row.get("edited_text") or row.get("text"))) for _, row in numbered)
    count = max(1, min(MAX_CHAPTERS, -(-total // CHAPTER_CHARS)))
    target = total / count
    chapters: list[list[tuple[int, dict]]] = [[]]
    size = 0
    for item in numbered:
        if size >= target and len(chapters) < count:
            chapters.append([])
            size = 0
        chapters[-1].append(item)
        size += len(_clean_text(item[1].get("edited_text") or item[1].get("text")))
    return [chapter for chapter in chapters if chapter]


def _clock(ms: int) -> str:
    seconds = int(ms) // 1000
    return f"{seconds // 3600}:{seconds // 60 % 60:02d}:{seconds % 60:02d}" if seconds >= 3600 else f"{seconds // 60}:{seconds % 60:02d}"


def _chapter_prompt(title: str, chapter: list[tuple[int, dict]], position: int, total: int, quota: str) -> str:
    lines: list[str] = []
    budget = CHAPTER_SOURCE_CHARS
    step = 1
    full = sum(len(_clean_text(row.get("edited_text") or row.get("text"))) + 12 for _, row in chapter)
    if full > budget:
        step = -(-full // budget)
    for offset, (number, row) in enumerate(chapter):
        if offset % step:
            continue
        lines.append(f"[{number}] {_clock(row['start_ms'])} {_clean_text(row.get('edited_text') or row.get('text'))[:240]}")
    start, end = chapter[0][1]["start_ms"], chapter[-1][1]["end_ms"]
    return (f"视频标题：{title[:240]}\n这是全片第 {position}/{total} 部分（{_clock(start)}–{_clock(end)}），"
            f"请提炼 {quota} 张卡片。\n字幕：\n" + "\n".join(lines))


async def _chapter_reply(client, config, prompt: str) -> str:
    response = await client.chat.completions.create(
        model=config.model, stream=True, max_tokens=4096, temperature=0.3,
        messages=[{"role": "system", "content": AI_SYSTEM}, {"role": "user", "content": prompt}],
    )
    parts: list[str] = []
    async with response:
        async for frame in response:
            if frame.choices and frame.choices[0].delta.content:
                parts.append(frame.choices[0].delta.content)
    return "".join(parts)


async def generate_ai_flashcards(asset_id: str) -> dict:
    """Ask the configured model for cards chapter by chapter, then replace unreviewed automatic cards."""
    config = get_openai_config()
    if not config.is_configured:
        raise AssetCardsError("model_not_configured", "请先在设置中配置大模型")
    async with get_db() as db:
        async with db.execute("SELECT title FROM media_assets WHERE id = ? AND deleted_at IS NULL", (asset_id,)) as cursor:
            asset = await cursor.fetchone()
        if asset is None:
            raise AssetCardsError("asset_not_found", "Asset not found")
        async with db.execute(
            "SELECT id, start_ms, end_ms, text, edited_text FROM transcript_segments "
            "WHERE asset_id = ? ORDER BY start_ms, end_ms, id", (asset_id,)
        ) as cursor:
            segments = [dict(row) for row in await cursor.fetchall()]
    chapters = build_chapters(segments)
    if not chapters or not chapters[0]:
        raise AssetCardsError("transcript_not_ready", "Transcript is not ready")
    quota = "6 到 10" if len(chapters) == 1 else "4 到 6" if len(chapters) == 2 else "3 到 5"
    sources = {number: row for chapter in chapters for number, row in chapter}
    gate = asyncio.Semaphore(CHAPTER_CONCURRENCY)
    failures: list[str] = []

    async def run(client, index: int, chapter) -> list:
        async with gate:
            try:
                async with asyncio.timeout(CHAPTER_TIMEOUT):
                    reply = await _chapter_reply(client, config, _chapter_prompt(asset["title"], chapter, index + 1, len(chapters), quota))
                return _decode_cards(reply)
            except (TimeoutError, APITimeoutError):
                failures.append("timeout")
            except APIError as exc:
                logger.warning("Card chapter request failed (%s)", type(exc).__name__)
                failures.append("model")
            except AssetCardsError:
                failures.append("output")
            return []

    async with AsyncOpenAI(api_key=config.api_key, base_url=config.base_url, timeout=CHAPTER_TIMEOUT, max_retries=1) as client:
        replies = await asyncio.gather(*(run(client, index, chapter) for index, chapter in enumerate(chapters)))
    candidates = normalize_ai_cards([card for reply in replies for card in reply], sources)
    if not candidates:
        if failures and len(failures) == len(chapters):
            code = "model_timeout" if all(item == "timeout" for item in failures) else "model_failed"
            raise AssetCardsError(code, "等待模型生成卡片超时" if code == "model_timeout" else "模型服务请求失败")
        raise AssetCardsError("model_output", "模型没有提炼出可用的知识卡片")
    candidates.sort(key=lambda card: card["start_ms"])

    async with get_db() as db:
        await db.execute("BEGIN IMMEDIATE")
        async with db.execute("SELECT * FROM flashcards WHERE asset_id = ? ORDER BY created_at, id", (asset_id,)) as cursor:
            current = [dict(row) for row in await cursor.fetchall()]
        # Unreviewed automatic cards (transcript copies and earlier model decks) are replaced;
        # reviewed cards and cards the user wrote stay.
        # Transcript-copy cards are noise once real cards exist, reviewed or not. Earlier model decks
        # are replaced unless the user already reviewed them; hand-written cards always stay.
        replaceable = [card["id"] for card in current if is_basic_question(card["question"])
                       or (card["review_state"] == "new" and not _manual(card))]
        if replaceable:
            await db.executemany("DELETE FROM flashcards WHERE id = ?", [(card_id,) for card_id in replaceable])
        kept = [card for card in current if card["id"] not in set(replaceable)]
        known = [_bigrams(card["question"]) for card in kept]
        created: list[dict] = []
        for candidate in candidates:
            if _near_duplicate(candidate["question"], known):
                continue
            async with db.execute(
                "INSERT INTO flashcards (id, asset_id, segment_id, question, answer, kind, detail_json) "
                "VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *",
                (str(uuid.uuid4()), asset_id, candidate["segment_id"], candidate["question"], candidate["answer"],
                 candidate["kind"], json.dumps(candidate["detail"], ensure_ascii=False)),
            ) as cursor:
                created.append(dict(await cursor.fetchone()))
        await db.commit()
    return {"asset_id": asset_id, "created_count": len(created), "existing_count": len(kept),
            "replaced_count": len(replaceable), "cards": [decode_flashcard(card) for card in kept + created],
            "mode": "ai", "chapters": len(chapters), "failed_chapters": len(failures)}

