"""Application settings. Only values the running app reads; every one has a default."""
import os
from pathlib import Path

from dotenv import load_dotenv

from backend.version import VERSION

PROJECT_ROOT = Path(__file__).parent.parent.parent
load_dotenv(dotenv_path=PROJECT_ROOT / ".env")


class Settings:
    PROJECT_ROOT: Path = PROJECT_ROOT
    # Runtime data: database, uploads, artifacts and everything configured in the UI.
    TEMP_DIR: Path = PROJECT_ROOT / "temp"
    # Optional platform cookies, saved from the settings page; only used for their own host.
    BILIBILI_COOKIES: Path = TEMP_DIR / "bilibili_cookies.txt"
    DOUYIN_COOKIES: Path = TEMP_DIR / "douyin_cookies.txt"
    APP_VERSION: str = VERSION

    HOST: str = os.getenv("APP_HOST", "127.0.0.1")
    PORT: int = int(os.getenv("APP_PORT", "8999"))
    # Only the Vite dev server needs cross-origin access; the built app is same-origin.
    CORS_ORIGINS: list = [
        origin.strip()
        for origin in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
        if origin.strip()
    ]
    # Local transcriptions running at once. The model is shared; each run takes a CPU core.
    ASR_CONCURRENCY: int = int(os.getenv("ASR_CONCURRENCY", "1"))

    def __init__(self):
        self.TEMP_DIR.mkdir(exist_ok=True)


settings = Settings()


def get_settings() -> Settings:
    return settings
