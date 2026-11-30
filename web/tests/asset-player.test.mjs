import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

let server, player;
before(async () => {
  server = await createServer({ configFile: false, esbuild: { jsx: 'automatic' },
    server: { middlewareMode: true, hmr: false, watch: null } });
  ({ default: player } = await server.ssrLoadModule('/src/components/AssetPlayer.tsx'));
});
after(() => server?.close());

function render(type, uri, metadata = {}) {
  return renderToStaticMarkup(createElement(player, { asset: {
    id: 'asset 01', title: '课程', source_type: type, source_uri: uri, ...metadata,
  } }));
}

test('platform embeds use official origins and retain an original-site fallback', () => {
  const id = 'a1B2c3D4_eF';
  for (const uri of ['https://youtu.be/' + id, 'https://www.youtube.com/watch?v=' + id,
    'https://m.youtube.com/shorts/' + id]) {
    const html = render('url', uri);
    assert.match(html, /<iframe /);
    assert.match(html, new RegExp('src="https://www.youtube(?:-nocookie)?.com/embed/' + id + '"'));
    assert.ok(html.includes('href="' + uri + '"'));
  }
  const bili = render('url', 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2');
  assert.match(bili, /src="https:\/\/player\.bilibili\.com\/player\.html\?[^"]*bvid=BV1xx411c7mD/);
  assert.match(bili, /page=2/);
  assert.match(render('url', 'https://www.bilibili.com/video/av123/'), /aid=123/);
});

test('safe unknown or unresolved links lead to the original site without framing it', () => {
  for (const uri of ['https://example.com/lesson', 'https://b23.tv/abc',
    'https://www.youtube.com/channel/someone']) {
    const html = render('url', uri);
    assert.ok(html.includes('href="' + uri + '"'));
    assert.doesNotMatch(html, /<(?:iframe|video|audio)\b/);
  }
  for (const uri of ['file:///tmp/demo.mp4', 'javascript:void(0)', 'https://user:password@example.org/v']) {
    assert.equal(render('url', uri), '');
  }
});

test('uploaded audio/video use only the asset media endpoint and never expose a file path', () => {
  for (const [suffix, tag] of [['MP4', 'video'], ['webm', 'video'], ['m4a', 'audio'], ['wav', 'audio']]) {
    const html = render('upload', '/managed/private/sample.' + suffix);
    assert.ok(html.includes('<' + tag + ' '));
    assert.ok(html.includes('src="/api/v2/assets/asset%2001/media"'));
    assert.match(html, /controls/);
    assert.doesNotMatch(html, /private|sample/);
  }
  for (const [kind, source] of [['upload', '/managed/file.srt'], ['upload', '/managed/file.vtt'],
    ['local', '/tmp/example.mp4'], ['upload', null], ['url', null]]) {
    assert.equal(render(kind, source), '');
  }
});
