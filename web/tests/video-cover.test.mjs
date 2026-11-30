import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTypeScript } from './load-typescript.mjs';

const { proxyImageUrl, videoCoverSources } = await loadTypeScript('../src/api/client.ts');
const proxy = (url) => '/api/proxy-image?url=' + encodeURIComponent(url);
const first = 'https://i1.hdslb.com/bfs/archive/first.jpg';
const second = 'https://i2.hdslb.com/bfs/archive/second.jpg';
const video = { url: 'https://www.bilibili.com/video/BV17x411w7KC/?p=2' };
const legacy = '/api/proxy-image?bili_id=BV17x411w7KC';

test('existing Bilibili covers have priority; protocol variants are not retried twice', () => {
  assert.deepEqual(videoCoverSources({ ...video, cover: first.replace('https:', ''), thumbnail: second }),
    [proxy(first), proxy(second), legacy]);
  assert.deepEqual(videoCoverSources({ ...video, cover: first.replace('https:', 'http:'), thumbnail: first }),
    [proxy(first), legacy]);
});

test('old records without artwork recover from video links, without a platform field', () => {
  assert.deepEqual(videoCoverSources(video), [legacy]);
  assert.deepEqual(videoCoverSources({ url: 'https://m.bilibili.com/video/av42' }), ['/api/proxy-image?bili_id=av42']);
  const id = 'abCD123_4-Z';
  for (const url of ['https://youtu.be/' + id, 'https://www.youtube.com/watch?v=' + id,
    'https://m.youtube.com/shorts/' + id, 'https://youtube.com/live/' + id]) {
    assert.deepEqual(videoCoverSources({ url }), [proxy('https://i.ytimg.com/vi/' + id + '/hqdefault.jpg')]);
  }
});

test('bad cover metadata falls through to the next source; unresolvable records have no requests', () => {
  for (const cover of ['https://example.org/i2.hdslb.com/cover', 'https://x@i2.hdslb.com/test',
    'https://i2.hdslb.com:8080/test', '/product-logo.png', 'data:image/png;base64,AA']) {
    assert.equal(proxyImageUrl(cover), undefined);
    assert.deepEqual(videoCoverSources({ ...video, cover, thumbnail: second }), [proxy(second), legacy]);
  }
  for (const url of ['https://example.org/video/BV17x411w7KC', 'https://www.youtube.com/channel/a',
    'https://b23.tv/unknown', 'https://www.bilibili.com/video/BVinvalid', '']) {
    assert.deepEqual(videoCoverSources({ url }), []);
  }
});
