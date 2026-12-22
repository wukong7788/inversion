"""Centralized path definitions for Inversion unstructured research artifacts."""

from __future__ import annotations

from pathlib import Path

from src.core.config import DATA_DIR


def get_earnings_reports_dir(data_dir: Path = DATA_DIR) -> Path:
    return (Path(data_dir) / "earnings" / "reports").resolve()


def get_earnings_transcripts_dir(data_dir: Path = DATA_DIR) -> Path:
    return (Path(data_dir) / "earnings" / "transcripts").resolve()


def get_earnings_summaries_dir(data_dir: Path = DATA_DIR) -> Path:
    return (Path(data_dir) / "earnings" / "summaries").resolve()


def get_earnings_evidence_dir(data_dir: Path = DATA_DIR) -> Path:
    return (Path(data_dir) / "earnings" / "evidence").resolve()


def get_research_theses_dir(data_dir: Path = DATA_DIR) -> Path:
    return (Path(data_dir) / "thesis").resolve()


def get_research_logic_chains_dir(data_dir: Path = DATA_DIR) -> Path:
    return (Path(data_dir) / "research" / "logic_chains").resolve()


def get_logs_dir(data_dir: Path = DATA_DIR) -> Path:
    return (Path(data_dir) / "logs").resolve()
