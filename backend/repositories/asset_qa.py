"""One complete question and answer per row; never persist a partial stream."""
import json

from backend.db.connection import get_db
from ._sqlite import read_all


async def save_turn(asset_id, question, answer, citations):
    async with get_db() as db:
        await db.execute(
            'INSERT INTO asset_qa_turns(asset_id, question, answer, citations_json) VALUES (?, ?, ?, ?)',
            (asset_id, question, answer, json.dumps(citations, ensure_ascii=False)),
        )
        await db.commit()


async def messages(asset_id, *, recent=False):
    sql = 'SELECT question, answer, citations_json FROM asset_qa_turns WHERE asset_id=?'
    rows = await read_all(sql + (' ORDER BY id DESC LIMIT 4' if recent else ' ORDER BY id'), (asset_id,))
    turns = []
    for row in reversed(rows) if recent else rows:
        turns.append({'role': 'user', 'content': row['question']})
        turns.append({'role': 'assistant', 'content': row['answer'], 'citations': json.loads(row['citations_json'])})
    return turns
