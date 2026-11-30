import json
from unittest import TestCase
from unittest.mock import patch

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.routers import media_proxy


class Chunks(httpx.AsyncByteStream):
    def __init__(self, *chunks):
        self.chunks = chunks
        self.read = 0
        self.closed = False

    async def __aiter__(self):
        for chunk in self.chunks:
            self.read += 1
            yield chunk

    async def aclose(self):
        self.closed = True


JPEG = bytes.fromhex('ffd8ffe0') + b'test'
COVER = 'https://i2.hdslb.com/bfs/archive/sample.jpg'


class CoverProxyTests(TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(media_proxy.router)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        self.replies = []
        self.urls = []

        def upstream(request):
            self.urls.append(str(request.url))
            status, headers, stream = self.replies.pop(0)
            return httpx.Response(status, headers=headers, stream=stream)

        make_client = httpx.AsyncClient
        patcher = patch.object(media_proxy.httpx, 'AsyncClient', side_effect=lambda **kwargs: make_client(
            transport=httpx.MockTransport(upstream), **kwargs))
        patcher.start()
        self.addCleanup(patcher.stop)

    def get(self, **params):
        return self.client.get('/api/proxy-image', params=params)

    def test_direct_and_legacy_records_return_same_image(self):
        for key, query in [('BV17x411w7KC', 'bvid=BV17x411w7KC'), ('av42', 'aid=42')]:
            meta = json.dumps({'code': 0, 'data': {'pic': COVER.replace('https:', '')}}).encode()
            self.replies.extend([(200, {'content-type': 'application/json'}, Chunks(meta)),
                                 (200, {'content-type': 'image/jpeg'}, Chunks(JPEG))])
            res = self.get(bili_id=key)
            self.assertEqual((res.status_code, res.content), (200, JPEG))
            self.assertEqual(self.urls[-2:], [media_proxy.BILI_VIEW + '?' + query, COVER])
        self.replies.append((200, {'content-type': 'image/jpeg'}, Chunks(JPEG)))
        res = self.get(url=COVER.replace('https:', 'http:'))
        self.assertEqual(self.urls[-1], COVER)
        self.assertEqual((res.headers['content-type'], res.headers['x-content-type-options']), ('image/jpeg', 'nosniff'))

    def test_unapproved_inputs_never_start_an_upstream_request(self):
        for params in ({'url': 'https://example.org/cover.jpg'}, {'url': 'file:///example.jpg'},
                       {'url': 'https://i2.hdslb.com:8080/cover'}, {'url': 'https://me@i2.hdslb.com/test'},
                       {}, {'bili_id': 'not-a-video'}, {'url': COVER, 'bili_id': 'av42'}):
            self.assertEqual(self.get(**params).status_code, 400)
        self.assertEqual(self.urls, [])

    def test_no_redirects_and_metadata_cover_must_be_on_bili_cdn(self):
        for params in ({'url': COVER}, {'bili_id': 'av42'}):
            self.replies.append((302, {'location': COVER}, Chunks()))
            self.assertEqual(self.get(**params).status_code, 502)
        meta = json.dumps({'code': 0, 'data': {'pic': 'https://example.org/test'}}).encode()
        self.replies.append((200, {'content-type': 'application/json'}, Chunks(meta)))
        self.assertEqual(self.get(bili_id='av42').status_code, 502)
        self.assertEqual(len(self.urls), 3)

    def test_rejects_excess_bytes_early_and_closes_the_stream(self):
        chunk = bytes(64 * 1024)
        for params, limit, mime in [({'url': COVER}, media_proxy.MAX_IMAGE, 'image/jpeg'),
                                    ({'bili_id': 'av42'}, media_proxy.MAX_METADATA, 'application/json')]:
            pieces = limit // len(chunk)
            for headers, reads in [({'content-length': str(limit + 1)}, 0), ({}, pieces + 1)]:
                stream = Chunks(*([chunk] * (pieces + 2)))
                self.replies.append((200, {'content-type': mime, **headers}, stream))
                self.assertEqual(self.get(**params).status_code, 502)
                self.assertEqual(stream.read, reads)
                self.assertTrue(stream.closed)

    def test_non_image_content_is_not_republished(self):
        for mime, body in [('image/svg+xml', b'<svg/>'), ('text/html', b'error'), ('image/jpeg', b'not an image')]:
            self.replies.append((200, {'content-type': mime}, Chunks(body)))
            self.assertEqual(self.get(url=COVER).status_code, 502)
