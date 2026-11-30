import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTypeScript } from './load-typescript.mjs';

const { getLegacySearchSessionId, getRecentSearchSessionIds, rememberSearchSessionId, getSearchSessionUrl, readSearchRoute, isSearchSessionId, restoreSearchMessages, groupSearchVideos } = await loadTypeScript('../src/pages/searchAgentSession.ts');

test('URL session identity is explicit and ask is a navigation command', () => {
  const id = 'session_fixture_1';
  assert.equal(isSearchSessionId(id), true);
  assert.equal(getSearchSessionUrl(id), '/search?session=session_fixture_1');
  assert.equal(getSearchSessionUrl(id, '找 Python 视频'), '/search?session=session_fixture_1&ask=%E6%89%BE+Python+%E8%A7%86%E9%A2%91');
});

test('route parsing rejects duplicate or malformed session parameters', () => {
  assert.deepEqual(readSearchRoute(new URLSearchParams('session=first&session=second')), { sessionId: null, ask: null });
  assert.deepEqual(readSearchRoute(new URLSearchParams('session=../private&ask=search')), { sessionId: null, ask: 'search' });
  assert.deepEqual(readSearchRoute(new URLSearchParams('session=stable&ask=  search  ')), { sessionId: 'stable', ask: 'search' });
});

test('legacy fixed ID is explicit and recent storage contains IDs only', () => {
  const values = new Map([['vinote-search-session-id', 'legacy-session']]);
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  assert.equal(getLegacySearchSessionId(storage), 'legacy-session');
  assert.deepEqual(getRecentSearchSessionIds(storage), []);
  assert.deepEqual(rememberSearchSessionId('new-session', storage), ['new-session']);
  assert.deepEqual(rememberSearchSessionId('legacy-session', storage), ['legacy-session', 'new-session']);
  assert.deepEqual(getRecentSearchSessionIds(storage), ['legacy-session', 'new-session']);
  assert.equal(values.get('vinote-search-recent-session-ids'), '["legacy-session","new-session"]');
  assert.equal(values.get('vinote-search-session-id'), 'legacy-session');
});

test('recent sessions are bounded, deduplicated, and reject non IDs', () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  for (let index = 0; index < 12; index += 1) rememberSearchSessionId('session-' + index, storage);
  assert.equal(getRecentSearchSessionIds(storage).length, 8);
  assert.deepEqual(rememberSearchSessionId('../bad', storage), getRecentSearchSessionIds(storage));
});

test('history restoration preserves roles and attaches last videos only once', () => {
  const videos = [{ title: 'Bilibili', url: 'https://example.com/1', platform: 'bilibili' },
    { title: 'YouTube', url: 'https://example.com/2', platform: 'youtube' }];
  const session = { session_id: 'fixture', updated_at: '2026-09-05T01:02:03Z', messages: [
    { role: 'user', content: 'Find videos' }, { role: 'assistant', content: 'Found videos' },
    { role: 'user', content: 'More please' },
  ], videos };
  const restored = restoreSearchMessages(session);
  assert.equal(restored.length, 3);
  assert.deepEqual(restored.map(({ role, content }) => ({ role, content })), session.messages);
  assert.equal(restored.filter((message) => message.allVideos).length, 1);
  assert.deepEqual(restored[1].allVideos, videos);
  assert.deepEqual(Object.keys(restored[1].videosByPlatform), ['bilibili', 'youtube']);
  assert.equal(restored[1].timestamp.toISOString(), '2026-09-05T01:02:03.000Z');
});

test('history restoration keeps each assistant turn videos and avoids the legacy latest fallback', () => {
  const first = [{ title: 'First', url: 'https://example.com/first', platform: 'youtube' }];
  const second = [{ title: 'Second', url: 'https://example.com/second', platform: 'bilibili' }];
  const restored = restoreSearchMessages({
    session_id: 'fixture',
    messages: [
      { role: 'user', content: 'First' },
      { role: 'assistant', content: 'One', videos: first },
      { role: 'user', content: 'Second' },
      { role: 'assistant', content: 'Two', videos: second },
    ],
    videos: second,
  });
  assert.deepEqual(restored[1].allVideos, first);
  assert.deepEqual(restored[3].allVideos, second);
  assert.equal(restored.filter((message) => message.allVideos).length, 2);
});

test('an empty session remains empty and videos without text still render', () => {
  assert.deepEqual(restoreSearchMessages({ messages: [], videos: [] }), []);
  const videos = [{ title: 'Video', url: 'https://example.com/1' }];
  const restored = restoreSearchMessages({ messages: [], videos });
  assert.equal(restored.length, 1);
  assert.equal(restored[0].role, 'assistant');
  assert.equal(restored[0].content, '');
  assert.deepEqual(restored[0].videosByPlatform.unknown, videos);
});

