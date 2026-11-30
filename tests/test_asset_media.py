import asyncio
import io
import wave
from contextlib import ExitStack
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.db import connection, schema
from backend.repositories import assets
from backend.routers.v2_ingestion import router
from backend.services import v2_ingestion


class AssetMediaTests(TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.root = Path(stack.enter_context(TemporaryDirectory(ignore_cleanup_errors=True)))
        self.uploads = self.root / 'uploads'
        stack.enter_context(patch.object(connection, 'DB_PATH', self.root / 'media.db'))
        stack.enter_context(patch.object(v2_ingestion, 'UPLOAD_DIR', self.uploads))
        stack.enter_context(patch.object(v2_ingestion, 'schedule_job'))
        asyncio.run(schema.init_db())
        app = FastAPI()
        app.include_router(router)
        self.client = stack.enter_context(TestClient(app))

    def test_play_and_seek_a_managed_upload_then_recycle_it(self):
        buffer = io.BytesIO()
        with wave.open(buffer, 'wb') as audio:
            audio.setparams((1, 2, 8000, 0, 'NONE', 'not compressed'))
            audio.writeframes(bytes(16000))
        data = buffer.getvalue()
        upload = self.client.post('/api/v2/assets/upload', files={'file': ('录音.WAV', data, 'audio/wav')})
        self.assertEqual(upload.status_code, 201)
        asset_id = upload.json()['asset']['id']
        url = f'/api/v2/assets/{asset_id}/media'
        full = self.client.get(url)
        self.assertEqual((full.status_code, full.content), (200, data))
        self.assertEqual(full.headers['content-type'], 'audio/wav')
        self.assertEqual(full.headers['accept-ranges'], 'bytes')
        self.assertEqual(full.headers['x-content-type-options'], 'nosniff')
        head = self.client.head(url)
        self.assertEqual((head.status_code, head.content, int(head.headers['content-length'])), (200, b'', len(data)))
        for value, start, end in [('4-11', 4, 11), ('16000-', 16000, len(data)-1), ('-8', len(data)-8, len(data)-1)]:
            with self.subTest(value=value):
                res = self.client.get(url, headers={'Range': 'bytes=' + value})
                self.assertEqual((res.status_code, res.content), (206, data[start:end+1]))
                self.assertEqual(res.headers['content-range'], f'bytes {start}-{end}/{len(data)}')
                self.assertEqual(int(res.headers['content-length']), end-start+1)
        beyond = self.client.get(url, headers={'Range': f'bytes={len(data)}-'})
        self.assertEqual((beyond.status_code, beyond.headers['content-range']), (416, f'bytes */{len(data)}'))
        asyncio.run(assets.delete(asset_id))
        self.assertEqual(self.client.get(url).status_code, 404)

    def test_only_visible_managed_audio_video_are_readable(self):
        data = b'fixture'
        digest = sha256(data).hexdigest()
        self.uploads.mkdir()
        regular = self.uploads / (digest + '.mp4')
        outside = self.root / regular.name
        subtitle = regular.with_suffix('.srt')
        link = regular.with_suffix('.webm')
        for item in (regular, outside, subtitle):
            item.write_bytes(data)
        link.symlink_to(outside)
        for source, kind, expected in [(regular, 'upload', 200), (regular, 'local', 404), (regular, 'url', 404),
                                       (outside, 'upload', 404), (link, 'upload', 404), (subtitle, 'upload', 404),
                                       (regular.with_suffix('.m4a'), 'upload', 404), (None, 'upload', 404)]:
            with self.subTest(source=source, kind=kind):
                row = asyncio.run(assets.create('媒体', kind, source_uri=str(source) if source else None, content_hash=digest))
                res = self.client.get('/api/v2/assets/' + row['id'] + '/media')
                self.assertEqual(res.status_code, expected)
                if expected == 200:
                    self.assertEqual(res.headers['content-type'], 'video/mp4')
                else:
                    self.assertNotIn(str(self.root), res.text)
