"""asyncpg adapter exposing the small aiosqlite surface ViNote repositories use.

Semantics follow Python's sqlite3 module: a data-changing statement opens a
transaction implicitly, commit() ends it, and leaving the context without a
commit rolls back. BEGIN IMMEDIATE also takes one advisory lock so writers are
serialised exactly as SQLite serialises them.
"""
import asyncio
from contextlib import asynccontextmanager

import asyncpg

from backend.db.dialect import keyword, returns_rows, translate

WRITE_LOCK = 0x56694E6F
_DML = frozenset({'INSERT', 'UPDATE', 'DELETE', 'REPLACE'})
_pools: dict = {}


class Cursor:
    def __init__(self, rows=(), rowcount=-1):
        self._rows = list(rows)
        self._index = 0
        self.rowcount = rowcount

    async def fetchone(self):
        if self._index >= len(self._rows):
            return None
        self._index += 1
        return self._rows[self._index - 1]

    async def fetchall(self):
        rows, self._index = self._rows[self._index:], len(self._rows)
        return rows

    async def close(self):
        self._rows, self._index = [], 0

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_exc):
        await self.close()


class _Pending:
    """Both awaitable and an async context manager, like aiosqlite.execute()."""

    def __init__(self, coro):
        self._coro = coro
        self._cursor = None

    def __await__(self):
        return self._coro.__await__()

    async def __aenter__(self):
        self._cursor = await self._coro
        return self._cursor

    async def __aexit__(self, *_exc):
        await self._cursor.close()


def _rowcount(status: str) -> int:
    tail = status.rsplit(' ', 1)[-1] if status else ''
    return int(tail) if tail.isdigit() else -1


class PgConnection:
    backend = 'postgres'

    def __init__(self, conn):
        self.raw = conn
        self._tx = False

    async def _begin(self, *, lock: bool = False) -> None:
        if not self._tx:
            await self.raw.execute('BEGIN')
            self._tx = True
        if lock:
            await self.raw.execute('SELECT pg_advisory_xact_lock($1)', WRITE_LOCK)

    async def _run(self, sql: str, params) -> Cursor:
        kw, upper = keyword(sql), sql.upper()
        if kw == 'PRAGMA':
            return Cursor()
        if kw == 'BEGIN':
            await self._begin(lock='IMMEDIATE' in upper or 'EXCLUSIVE' in upper)
            return Cursor()
        if kw == 'COMMIT' or kw == 'END':
            await self.commit()
            return Cursor()
        if kw == 'ROLLBACK' and ' TO ' not in f' {upper} ':
            await self.rollback()
            return Cursor()
        if kw in _DML:
            await self._begin()
        statement, args = translate(sql), tuple(params or ())
        if returns_rows(sql):
            rows = await self.raw.fetch(statement, *args)
            return Cursor(rows, len(rows))
        return Cursor(rowcount=_rowcount(await self.raw.execute(statement, *args)))

    def execute(self, sql: str, params=()):
        return _Pending(self._run(sql, params))

    async def executemany(self, sql: str, seq) -> None:
        if keyword(sql) in _DML:
            await self._begin()
        await self.raw.executemany(translate(sql), [tuple(item) for item in seq])

    async def executescript(self, script: str) -> None:
        await self.raw.execute(script)

    async def commit(self) -> None:
        if self._tx:
            self._tx = False
            await self.raw.execute('COMMIT')

    async def rollback(self) -> None:
        if self._tx:
            self._tx = False
            await self.raw.execute('ROLLBACK')


async def _create_pool(url: str):
    return await asyncpg.create_pool(url, min_size=1, max_size=10, command_timeout=60)


async def _pool(url: str):
    loop = asyncio.get_running_loop()
    for key in [key for key in _pools if key[1].is_closed()]:
        _pools.pop(key, None)
    key = (url, loop)
    task = _pools.get(key)
    if task is None:
        task = _pools[key] = loop.create_task(_create_pool(url))
    try:
        return await task
    except Exception:
        _pools.pop(key, None)
        raise


@asynccontextmanager
async def connect(url: str):
    pool = await _pool(url)
    async with pool.acquire() as conn:
        db = PgConnection(conn)
        try:
            yield db
        finally:
            await db.rollback()


async def close_pools() -> None:
    """Close pools that belong to the running loop (tests and shutdown)."""
    loop = asyncio.get_running_loop()
    for key in [key for key in _pools if key[1] is loop]:
        task = _pools.pop(key)
        if task.done() and not task.cancelled() and task.exception() is None:
            await task.result().close()
