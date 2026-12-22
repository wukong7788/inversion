"""Core runtime configuration for Inversion."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
ENV_PATH = PROJECT_ROOT / ".env"

load_dotenv(ENV_PATH)


def _resolve_data_dir() -> Path:
    env_dir = os.environ.get("INVERSION_DATA_DIR")
    if env_dir and env_dir.strip():
        return Path(env_dir).expanduser().resolve()
    return (PROJECT_ROOT / "data").resolve()


def _resolve_option_config_path() -> Path:
    env_path = os.environ.get("INVERSION_OPTION_CONFIG_PATH")
    if env_path and env_path.strip():
        return Path(env_path).expanduser().resolve()
    return (PROJECT_ROOT / "option_config.json").resolve()


DATA_DIR = _resolve_data_dir()
OPTION_CONFIG_PATH = _resolve_option_config_path()
OMDO_API_BASE_URL = os.environ.get("OMDO_API_BASE_URL", "https://omdo.dev").strip() or "https://omdo.dev"
OMDO_API_KEY = os.environ.get("OMDO_API_KEY", "").strip()


def get_option_config_path(custom_path: str | Path | None = None) -> Path:
    """Resolve option_config.json path without touching DATA_DIR."""
    if custom_path is not None:
        return Path(custom_path).expanduser().resolve()
    return _resolve_option_config_path()


def ensure_data_dir(data_dir: Path | None = None) -> Path:
    """Create the configured research data directory on demand."""
    target = DATA_DIR if data_dir is None else Path(data_dir)
    target.mkdir(parents=True, exist_ok=True)
    return target
