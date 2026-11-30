"""
AI模型统一配置
管理所有AI服务的配置参数
"""
from dataclasses import dataclass, field
from typing import Optional, get_args
import json
import os
from pathlib import Path
from dotenv import load_dotenv
from openai.types.shared import ReasoningEffort


_REASONING_EFFORT_VALUES = frozenset(
    value
    for member in get_args(ReasoningEffort)
    for value in (get_args(member) or (member,))
    if isinstance(value, str)
)
_SAVED_CONFIG_NAME = "ai-config.json"
_config_source = "environment"

# 加载环境变量
PROJECT_ROOT = Path(__file__).parent.parent.parent
load_dotenv(dotenv_path=PROJECT_ROOT / ".env")


@dataclass
class WhisperConfig:
    """Whisper模型配置"""
    model_size: str = "base"
    device: str = "cpu"
    compute_type: str = "int8"
    
    # VAD参数
    vad_filter: bool = True
    min_silence_duration_ms: int = 900
    speech_pad_ms: int = 300
    
    # 识别参数
    beam_size: int = 5
    best_of: int = 5
    temperature: list = None
    no_speech_threshold: float = 0.7
    compression_ratio_threshold: float = 2.3
    log_prob_threshold: float = -1.0
    condition_on_previous_text: bool = False
    
    def __post_init__(self):
        if self.temperature is None:
            self.temperature = [0.0, 0.2, 0.4]


@dataclass
class ASRConfig:
    provider: str = "whisper"
    model: Optional[str] = None
    download_source: str = "huggingface"
    model_dir: Optional[str] = None
    device: str = "cpu"
    compute_type: str = "int8"
    max_input_seconds: int = 60
    batch_size: int = 1
    whisper: WhisperConfig = field(default_factory=WhisperConfig)
    
    def __post_init__(self):
        env_provider = os.getenv("ASR_PROVIDER")
        if env_provider:
            self.provider = env_provider.lower()
        
        env_model = os.getenv("ASR_MODEL")
        if env_model:
            self.model = env_model
        
        env_source = os.getenv("ASR_MODEL_SOURCE")
        if env_source:
            self.download_source = env_source.lower()
        
        env_model_dir = os.getenv("ASR_MODEL_DIR")
        if env_model_dir:
            self.model_dir = env_model_dir
        
        env_device = os.getenv("ASR_DEVICE")
        if env_device:
            self.device = env_device
        
        env_compute_type = os.getenv("ASR_COMPUTE_TYPE")
        if env_compute_type:
            self.compute_type = env_compute_type
        
        env_max_input_seconds = os.getenv("ASR_MAX_INPUT_SECONDS")
        if env_max_input_seconds:
            try:
                self.max_input_seconds = int(env_max_input_seconds)
            except ValueError:
                pass

        env_batch_size = os.getenv("ASR_MAX_INFERENCE_BATCH_SIZE")
        if env_batch_size:
            try:
                self.batch_size = int(env_batch_size)
            except ValueError:
                pass
        
        if not self.model:
            if self.provider == "whisper":
                self.model = "base"
            elif self.provider == "funasr":
                self.model = "SenseVoiceSmall"
            elif self.provider == "qwen3":
                self.model = "Qwen3-ASR-0.6B"
            else:
                self.model = "base"
        
        if self.provider == "whisper":
            self.whisper.model_size = self.model
            self.whisper.device = self.device
            self.whisper.compute_type = self.compute_type


@dataclass
class OpenAIConfig:
    """OpenAI API配置"""
    # Nothing is assumed: the model only exists once the user configures all three.
    api_key: Optional[str] = None
    base_url: str = ""
    model: str = ""
    reasoning_effort: Optional[str] = None
    # Knowledge-base vectors: "" picks an embedding model from the gateway, "off" disables.
    embedding_model: str = ""
    
    qa_temperature: float = 0.3
    # Reasoning models spend part of this budget thinking before they answer.
    qa_max_tokens: int = 4096
    
    timeout: int = 60
    
    def __post_init__(self):
        # 从环境变量读取
        key = os.getenv("OPENAI_API_KEY")
        self.api_key = key.strip() if key and key.strip() else None
        self.base_url = os.getenv("OPENAI_BASE_URL", "").strip().rstrip("/")
        self.model = os.getenv("OPENAI_MODEL", "").strip()
        self.embedding_model = os.getenv("EMBEDDING_MODEL", self.embedding_model).strip()

        qa_budget = os.getenv("QA_MAX_TOKENS", "").strip()
        if qa_budget.isdigit() and 256 <= int(qa_budget) <= 32768:
            self.qa_max_tokens = int(qa_budget)

        effort = os.getenv("OPENAI_REASONING_EFFORT", self.reasoning_effort)
        if effort is not None and not isinstance(effort, str):
            raise ValueError("OPENAI_REASONING_EFFORT 必须是 SDK 支持的推理等级")
        self.reasoning_effort = (effort.strip() or None) if effort is not None else None
        if self.reasoning_effort is not None and self.reasoning_effort not in _REASONING_EFFORT_VALUES:
            raise ValueError("OPENAI_REASONING_EFFORT 必须是 SDK 支持的推理等级")
    
    @property
    def is_configured(self) -> bool:
        """地址、密钥、模型三项齐全才算配置好"""
        return bool(self.api_key and self.base_url and self.model)


@dataclass
class AIServiceConfig:
    """ASR and chat-model configuration used by the running app."""
    asr: ASRConfig
    openai: OpenAIConfig


# 创建全局配置实例
ai_config = AIServiceConfig(
    asr=ASRConfig(),
    openai=OpenAIConfig()
)


def _saved_config_path() -> Path:
    return PROJECT_ROOT / "temp" / _SAVED_CONFIG_NAME


def load_saved_openai_config() -> None:
    """Apply the local UI override after environment defaults are loaded."""
    global _config_source
    path = _saved_config_path()
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, OSError, json.JSONDecodeError):
        return
    if not isinstance(payload, dict):
        return
    config = ai_config.openai
    for key in ("base_url", "model", "reasoning_effort"):
        value = payload.get(key)
        if isinstance(value, str) and value.strip():
            setattr(config, key, value.strip())
    embedding = payload.get("embedding_model")
    if isinstance(embedding, str):
        config.embedding_model = embedding.strip()
    api_key = payload.get("api_key")
    if isinstance(api_key, str) and api_key:
        config.api_key = api_key
    _config_source = "page"


def save_openai_config(*, base_url: str, model: str, reasoning_effort: str | None,
                       api_key: str | None = None, clear_api_key: bool = False,
                       embedding_model: str | None = None) -> None:
    """Persist only local model settings; the file is private and never returned."""
    global _config_source
    config = ai_config.openai
    config.base_url = base_url
    config.model = model
    config.reasoning_effort = reasoning_effort or None
    if embedding_model is not None:
        config.embedding_model = embedding_model.strip()
    if clear_api_key:
        config.api_key = None
    elif api_key:
        config.api_key = api_key
    path = _saved_config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps({
        "base_url": config.base_url,
        "model": config.model,
        "reasoning_effort": config.reasoning_effort,
        "embedding_model": config.embedding_model,
        "api_key": config.api_key or "",
    }, ensure_ascii=False), encoding="utf-8")
    try:
        os.chmod(temporary, 0o600)
    except OSError:
        pass
    temporary.replace(path)
    _config_source = "page"


def get_openai_config_source() -> str:
    return _config_source


load_saved_openai_config()


def get_asr_config() -> ASRConfig:
    return ai_config.asr


# 便捷访问函数
def get_whisper_config() -> WhisperConfig:
    """获取Whisper配置"""
    return ai_config.asr.whisper


def get_openai_config() -> OpenAIConfig:
    """获取OpenAI配置"""
    return ai_config.openai
