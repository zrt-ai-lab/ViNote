import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from dotenv import load_dotenv
from backend.config.settings import get_settings
from backend.version import VERSION

PROJECT_ROOT = Path(__file__).parent.parent
load_dotenv(dotenv_path=PROJECT_ROOT / ".env")

logging.basicConfig(
    level=logging.INFO,
    format="%(levelname)s | %(message)s",
    datefmt="%H:%M:%S",
)
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("faster_whisper").setLevel(logging.WARNING)
logging.getLogger("uvicorn.access").setLevel(logging.WARNING)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    from backend.core.lifecycle import startup_event

    await startup_event()
    yield


settings = get_settings()
app = FastAPI(title="ViNote", version=VERSION, lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

from backend.routers import (job_stream, media_proxy, search_agent, settings, v2_assets, v2_dashboard, v2_highlights,
                             v2_import, v2_ingestion, v2_knowledge, v2_knowledge_base, v2_review, v2_tasks)


app.include_router(v2_assets.router)
app.include_router(v2_tasks.router)
app.include_router(settings.router)
app.include_router(search_agent.router)
app.include_router(job_stream.router)
app.include_router(media_proxy.router)
app.include_router(v2_dashboard.router)
app.include_router(v2_ingestion.router)
app.include_router(v2_knowledge.router)
app.include_router(v2_knowledge_base.router)
app.include_router(v2_review.router)
app.include_router(v2_highlights.router)
app.include_router(v2_import.router)


@app.get("/health")
async def health_check():
    from backend.config.ai_config import get_openai_config, get_openai_config_source

    config = get_openai_config()
    return {
        "status": "ok",
        "openai_configured": config.is_configured,
        "openai_model": config.model or None,
        "openai_base_url": config.base_url or None,
        "openai_source": get_openai_config_source(),
    }


@app.get("/", include_in_schema=False)
@app.get("/{path:path}", include_in_schema=False)
async def serve_spa(path: str = ""):
    if path == "api" or path.startswith("api/"):
        raise HTTPException(status_code=404, detail="API endpoint not found")
    # Vite files and /assets/:assetId share a prefix. Serve existing files first.
    spa_dir = PROJECT_ROOT / "static-build"
    requested_file = (spa_dir / path).resolve()
    if path and requested_file.is_relative_to(spa_dir.resolve()) and requested_file.is_file():
        # Vite fingerprints everything under assets/, so those can be cached for good.
        immutable = path.startswith("assets/")
        return FileResponse(str(requested_file), headers={
            "Cache-Control": "public, max-age=31536000, immutable" if immutable else "no-cache"})
    spa_index = spa_dir / "index.html"
    if spa_index.exists():
        # Always revalidate the page shell so an update is picked up on the next load.
        return FileResponse(str(spa_index), headers={"Cache-Control": "no-cache"})
    raise HTTPException(status_code=503, detail="Frontend build is unavailable")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host=settings.HOST, port=settings.PORT)
