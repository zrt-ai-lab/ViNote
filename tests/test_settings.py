import os
import json
import importlib
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import httpx

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.routers import settings as settings_router
from backend.routers.settings import router

ai_module = importlib.import_module('backend.config.ai_config')


class SettingsApiTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory(ignore_cleanup_errors=True)
        self.root = Path(self.temp.name)
        self.app = FastAPI()
        self.app.include_router(router)
        self.client = TestClient(self.app)
        self.original = (ai_module.ai_config.openai.api_key, ai_module.ai_config.openai.base_url, ai_module.ai_config.openai.model)
        self.path_patch = patch.object(ai_module, 'PROJECT_ROOT', self.root)
        self.path_patch.start()
        ai_module.ai_config.openai.api_key = 'old-key'
        ai_module.ai_config.openai.base_url = 'https://before.example/v1'
        ai_module.ai_config.openai.model = 'before-model'
        self.addCleanup(self.cleanup)

    def cleanup(self):
        ai_module.ai_config.openai.api_key, ai_module.ai_config.openai.base_url, ai_module.ai_config.openai.model = self.original
        self.path_patch.stop()
        self.temp.cleanup()

    def test_read_is_redacted_and_save_updates_runtime(self):
        initial = self.client.get('/api/v2/settings/ai')
        self.assertEqual(initial.status_code, 200)
        self.assertTrue(initial.json()['api_key_saved'])
        self.assertNotIn('old-key', initial.text)
        response = self.client.put('/api/v2/settings/ai', json={
            'base_url': 'https://api.deepseek.com/v1', 'model': 'deepseek-chat', 'api_key': 'new-key',
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(ai_module.get_openai_config().model, 'deepseek-chat')
        self.assertEqual(json.loads((self.root / 'temp' / 'ai-config.json').read_text())['api_key'], 'new-key')
        self.assertNotIn('new-key', response.text)

    def test_no_model_is_assumed_until_all_three_fields_are_set(self):
        from unittest.mock import patch as env_patch
        blank = {'OPENAI_API_KEY': '', 'OPENAI_BASE_URL': '', 'OPENAI_MODEL': ''}
        with env_patch.dict('os.environ', blank):
            config = ai_module.OpenAIConfig()
        self.assertEqual((config.base_url, config.model, config.api_key), ('', '', None))
        self.assertFalse(config.is_configured)
        with env_patch.dict('os.environ', {**blank, 'OPENAI_API_KEY': 'k', 'OPENAI_BASE_URL': 'http://localhost:9/v1/'}):
            self.assertFalse(ai_module.OpenAIConfig().is_configured)
        with env_patch.dict('os.environ', {'OPENAI_API_KEY': 'k', 'OPENAI_BASE_URL': 'http://localhost:9/v1/', 'OPENAI_MODEL': 'gpt-4o-mini'}):
            config = ai_module.OpenAIConfig()
        self.assertTrue(config.is_configured)
        self.assertEqual(config.base_url, 'http://localhost:9/v1')

    def test_platform_cookies_are_saved_privately_and_never_returned(self):
        from backend.config.settings import settings as app_settings
        from backend.services.import_video import cookiefile_for
        from backend.services.search_providers.local_provider import LocalSearchProvider
        bili, douyin = self.root / 'bilibili_cookies.txt', self.root / 'douyin_cookies.txt'
        with patch.object(app_settings, 'BILIBILI_COOKIES', bili), patch.object(app_settings, 'DOUYIN_COOKIES', douyin):
            self.assertEqual(self.client.get('/api/v2/settings/cookies').json(), {'bilibili': False, 'douyin': False})
            self.assertEqual(self.client.put('/api/v2/settings/cookies/bilibili', json={'content': 'not a cookie'}).status_code, 422)
            self.assertEqual(self.client.put('/api/v2/settings/cookies/weibo', json={'content': 'a=b'}).status_code, 404)
            saved = self.client.put('/api/v2/settings/cookies/bilibili', json={'content': 'Cookie: SESSDATA=xxxxxxxx; bili_jct=your_bili_jct'})
            self.assertEqual(saved.json(), {'bilibili': True, 'douyin': False})
            self.assertNotIn('xxxxxxxx', saved.text)
            if os.name != 'nt':  # Windows has no POSIX permission bits
                self.assertEqual(bili.stat().st_mode & 0o777, 0o600)
            self.assertEqual(LocalSearchProvider._load_bilibili_cookies(), {'SESSDATA': 'xxxxxxxx', 'bili_jct': 'your_bili_jct'})
            exported = '# Netscape HTTP Cookie File\n.bilibili.com\tTRUE\t/\tFALSE\t0\tSESSDATA\tfrom-file\n.example.com\tTRUE\t/\tFALSE\t0\tother\tx\n'
            self.client.put('/api/v2/settings/cookies/bilibili', json={'content': exported})
            self.assertEqual(LocalSearchProvider._load_bilibili_cookies(), {'SESSDATA': 'from-file'})

            self.client.put('/api/v2/settings/cookies/douyin', json={'content': 'ttwid=t1; msToken=m2'})
            self.assertIn('.douyin.com\tTRUE\t/\tFALSE\t0\tttwid\tt1', douyin.read_text())
            # Each link only ever receives its own platform's cookies.
            self.assertEqual(cookiefile_for('https://www.douyin.com/video/7300000000000000001'), douyin)
            self.assertEqual(cookiefile_for('https://www.bilibili.com/video/BV1rpWjevEip'), bili)
            self.assertIsNone(cookiefile_for('https://youtu.be/dQw4w9WgXcQ'))

            self.assertEqual(self.client.delete('/api/v2/settings/cookies/bilibili').json(), {'bilibili': False, 'douyin': True})
            self.assertFalse(bili.exists())

    def test_missing_key_and_invalid_url_are_rejected(self):
        response = self.client.put('/api/v2/settings/ai', json={'base_url': 'https://example.com/v1', 'model': 'x'})
        self.assertEqual(response.status_code, 200)  # existing key may be kept
        invalid = self.client.put('/api/v2/settings/ai', json={'base_url': 'javascript:alert(1)', 'model': 'x'})
        self.assertEqual(invalid.status_code, 422)

    def test_models_are_returned_without_returning_key(self):
        class Stream(httpx.AsyncByteStream):
            async def __aiter__(self):
                yield b'{"data":[{"id":"deepseek-chat"},{"id":"deepseek-reasoner"}]}'
            async def aclose(self):
                pass

        def transport(request):
            return httpx.Response(200, headers={'content-type': 'application/json'}, stream=Stream())

        async_client = httpx.AsyncClient
        with patch.object(settings_router.httpx, 'AsyncClient', side_effect=lambda **kwargs: async_client(transport=httpx.MockTransport(transport), **kwargs)):
            response = self.client.post('/api/v2/settings/ai/models', json={'base_url': 'https://example.com/v1'})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json(), {'models': ['deepseek-chat', 'deepseek-reasoner']})


if __name__ == '__main__':
    unittest.main()
