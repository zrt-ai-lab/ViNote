import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTypeScript } from './load-typescript.mjs';

const { streamPost } = await loadTypeScript('../src/api/client.ts');
const { appendPreview, connectionErrorText, NETWORK_UNAVAILABLE_TEXT, parseJobEvent, parseJobSnapshot } = await loadTypeScript('../src/components/TranscriptionProgress.model.ts');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('aborting a chat stream prevents buffered events from altering another conversation', async (t) => {
  let push;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({ start(controller) { push = controller; } })));
  const controller = streamPost('/api/qa/sessions/example/messages/stream', { question: '示例' }, () => assert.fail('aborted stream delivered content'), () => assert.fail('aborted stream completed'));
  await delay(1);
  controller.abort();
  push.enqueue(new TextEncoder().encode('data: {"content":"late"}\n\n'));
  push.close();
  await delay(2);
});

test('chat streams still deliver split unicode and a final event without a newline', async (t) => {
  const bytes = new TextEncoder().encode('data: {"content":"回答"}\r\n\r\ndata: {"done":true}');
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, 20));
      controller.enqueue(bytes.slice(20));
      controller.close();
    },
  })));
  const events = [];
  await new Promise((resolve, reject) => streamPost('/api/example', {}, (event) => events.push(event), resolve, reject));
  assert.deepEqual(events, [{ content: '回答' }, { done: true }]);
});

test('transcription events preserve numeric cursors, previews are bounded, and snapshots accept nullable progress', () => {
  const event = parseJobEvent({ id: 7, job_id: 'job-1', status: 'running', stage: 'transcribing', attempt: 1, progress: null, message: '识别中', preview: { start_ms: 1000, end_ms: 2000, text: '你好' } });
  assert.equal(event.id, 7);
  assert.equal(event.progress, null);
  assert.equal(event.preview.text, '你好');
  assert.equal(parseJobEvent({ id: '7', job_id: 'job-1', status: 'running' }), null);
  assert.equal(parseJobSnapshot({ id: 'job-1', status: 'queued', stage: null, progress: null }).progress, null);
  const previews = Array.from({ length: 8 }, (_, index) => ({ start_ms: index, end_ms: index + 1, text: String(index) })).reduce((current, preview) => appendPreview(current, preview), []);
  assert.equal(previews.length, 6);
  assert.equal(previews[0].text, '2');
});

test('a stopped local backend reads as a connection problem with a retry hint', () => {
  assert.equal(connectionErrorText(new TypeError('Failed to fetch'), '任务状态读取失败'), NETWORK_UNAVAILABLE_TEXT);
  assert.equal(connectionErrorText(new TypeError('Load failed'), '任务状态读取失败'), NETWORK_UNAVAILABLE_TEXT);
  assert.equal(connectionErrorText(new Error('找不到这次转录'), '任务状态读取失败'), '找不到这次转录');
  assert.equal(connectionErrorText('unknown', '任务状态读取失败'), '任务状态读取失败');
});
