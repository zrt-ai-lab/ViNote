"""Process-wide speech recognition model singletons."""
from __future__ import annotations

from typing import Optional, TYPE_CHECKING
import logging
if TYPE_CHECKING:
    from faster_whisper import WhisperModel

from backend.config.ai_config import get_asr_config, get_whisper_config

logger = logging.getLogger(__name__)


class WhisperModelSingleton:
    """Whisper模型单例"""
    _instance: Optional[WhisperModel] = None
    _model_size: Optional[str] = None
    
    @classmethod
    def get_instance(cls) -> WhisperModel:
        """获取Whisper模型实例（懒加载）"""
        from faster_whisper import WhisperModel
        config = get_whisper_config()
        
        # 如果模型大小改变，重新加载
        if cls._instance is None or cls._model_size != config.model_size:
            logger.info(f"加载Whisper模型: {config.model_size}")
            cls._instance = WhisperModel(
                config.model_size,
                device=config.device,
                compute_type=config.compute_type
            )
            cls._model_size = config.model_size
            logger.info("Whisper模型加载完成")
        
        return cls._instance
    
    @classmethod
    def clear_instance(cls):
        """清除实例（用于测试或重新加载）"""
        cls._instance = None
        cls._model_size = None


def _normalize_source(source: str) -> str:
    if source in {"modelscope", "ms"}:
        return "modelscope"
    if source in {"huggingface", "hf"}:
        return "huggingface"
    return "huggingface"


def _resolve_funasr_model_id(model: str, source: str) -> str:
    if "/" in model or model.startswith("."):
        return model
    normalized = model.replace("_", "-").lower()
    if normalized in {"sensevoicesmall", "sensevoice-small"}:
        return "iic/SenseVoiceSmall" if source == "modelscope" else "FunAudioLLM/SenseVoiceSmall"
    return model


def _resolve_qwen_model_id(model: str) -> str:
    if "/" in model or model.startswith("."):
        return model
    normalized = model.replace("_", "-").lower()
    if normalized in {"qwen3-asr-0.6b", "qwen3-asr-06b"}:
        return "Qwen/Qwen3-ASR-0.6B"
    if normalized in {"qwen3-asr-1.7b", "qwen3-asr-17b"}:
        return "Qwen/Qwen3-ASR-1.7B"
    return model


def _download_model(model_id: str, source: str, cache_dir: Optional[str]) -> str:
    if source == "modelscope":
        from modelscope.hub.snapshot_download import snapshot_download
        return snapshot_download(model_id, cache_dir=cache_dir)
    from huggingface_hub import snapshot_download
    return snapshot_download(repo_id=model_id, cache_dir=cache_dir)


class ASRModelSingleton:
    _instance = None
    _key: Optional[str] = None
    
    @classmethod
    def get_instance(cls):
        config = get_asr_config()
        source = _normalize_source(config.download_source)
        key = f"{config.provider}:{config.model}:{source}:{config.model_dir}:{config.device}:{config.compute_type}"
        if cls._instance is None or cls._key != key:
            cls._instance = cls._load_model(config, source)
            cls._key = key
        return cls._instance
    
    @staticmethod
    def _load_model(config, source: str):
        provider = config.provider.lower()
        if provider == "whisper":
            from faster_whisper import WhisperModel
            logger.info(f"加载Whisper模型: {config.model}")
            model = WhisperModel(
                config.model_dir or config.model,
                device=config.device,
                compute_type=config.compute_type
            )
            logger.info("Whisper模型加载完成")
            return model
        
        if provider == "funasr":
            try:
                from funasr import AutoModel
            except ImportError as exc:
                raise RuntimeError("FunASR 依赖未安装，请运行 uv sync --extra funasr") from exc
            model_id = config.model_dir or _resolve_funasr_model_id(config.model, source)
            hub = "ms" if source == "modelscope" else "hf"
            
            kwargs = {
                "model": model_id,
                "device": config.device,
                "hub": hub,
                "vad_model": "fsmn-vad",
                "vad_kwargs": {"max_single_segment_time": 30000},
                "trust_remote_code": True,
                "disable_update": True
            }
            
            model = AutoModel(**kwargs)
            return model
        
        if provider == "qwen3":
            try:
                from qwen_asr import Qwen3ASRModel
            except ImportError as exc:
                raise RuntimeError("Qwen3 ASR 依赖未安装，请运行 uv sync --extra qwen3") from exc
            # Monkey patch MAX_ASR_INPUT_SECONDS to avoid OOM on long audio
            try:
                import qwen_asr.inference.utils
                import qwen_asr.inference.qwen3_asr
                
                # Reduce max chunk size (default is 1200s which causes OOM)
                qwen_asr.inference.utils.MAX_ASR_INPUT_SECONDS = config.max_input_seconds
                # Also patch the imported value in qwen3_asr module
                qwen_asr.inference.qwen3_asr.MAX_ASR_INPUT_SECONDS = config.max_input_seconds
                
                logger.info(f"Successfully patched MAX_ASR_INPUT_SECONDS to {config.max_input_seconds}s")
            except (ImportError, AttributeError) as e:
                logger.warning(f"Failed to patch MAX_ASR_INPUT_SECONDS: {e}")

            model_id = config.model_dir or _resolve_qwen_model_id(config.model)
            if config.model_dir:
                model_path = model_id
            else:
                model_path = _download_model(model_id, source, config.model_dir)
            model = Qwen3ASRModel.from_pretrained(
                model_path,
                device_map=config.device,
                trust_remote_code=True,
                max_inference_batch_size=config.batch_size,  # Force batch size to avoid OOM
            )
            return model
        
        raise ValueError(f"不支持的ASR提供方: {config.provider}")


# 便捷访问函数
def get_whisper_model() -> WhisperModel:
    """获取Whisper模型"""
    return WhisperModelSingleton.get_instance()


def get_asr_model():
    return ASRModelSingleton.get_instance()
