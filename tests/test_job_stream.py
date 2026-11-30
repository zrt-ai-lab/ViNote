import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from fastapi import FastAPI
from fastapi.testclient import TestClient
from backend.db import connection, schema
from backend.repositories import assets, jobs
from backend.routers.job_stream import router
from backend.domain import JobStatus as S


class StreamContract(TestCase):
    def test_replay_resume_terminal_and_visibility(self):
        async def seed():
            await schema.init_db()
            asset = await assets.create('stream test','upload')
            job = await jobs.create(asset['id'],'transcribe')
            await jobs.transition(job['id'],S.QUEUED,S.RUNNING,stage='loading_model')
            await jobs.set_stage(job['id'],'transcribing',expected_attempt=1,message='第一段',progress=27,preview={'start_ms':0,'end_ms':1000,'text':'实际片段'})
            await jobs.transition(job['id'],S.RUNNING,S.FAILED,error='音轨不可用')
            return job['id'],asset['id']
        with TemporaryDirectory(ignore_cleanup_errors=True) as root, patch.object(connection,'DB_PATH',Path(root)/'stream.db'):
            job, asset = asyncio.run(seed()); app=FastAPI(); app.include_router(router)
            url=f'/api/v2/jobs/{job}/events/stream'
            with TestClient(app) as client:
                res=client.get(url); self.assertIn('text/event-stream',res.headers['content-type'])
                def data(r): return [json.loads(line[6:]) for line in r.text.splitlines() if line.startswith('data: ')]
                events=data(res); self.assertEqual([e['status'] for e in events],['queued','running','running','failed'])
                self.assertEqual(events[2]['preview']['text'],'实际片段'); self.assertEqual(events[2]['progress'],27)
                self.assertEqual(data(client.get(url,headers={'Last-Event-ID':str(events[1]['id'])})),events[2:])
                self.assertEqual(client.get(url,params={'after_id':events[-1]['id']}).status_code,204)
                asyncio.run(assets.delete(asset));self.assertEqual(client.get(url).status_code,404)
