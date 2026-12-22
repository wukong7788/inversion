#!/usr/bin/env python3
"""Narrative & Leading-Signal Snapshot Contract (`narrative/v1`).

Captures periodic market consensus narratives (collected via Agy Hydrogen web
search + OMDO 8-K/13F filings without external news-cluster APIs) and strictly
marks them with `isolation_tag = "consensus_narrative"` so Stage 0-1 can never
be contaminated by consensus commentary.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import sys
from typing import Literal

from pydantic import BaseModel, Field, model_validator

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))
DEFAULT_DATA_DIR = PROJECT_ROOT / "data"


def get_data_dir(explicit_dir: str | Path | None = None) -> Path:
    if explicit_dir:
        return Path(explicit_dir).expanduser().resolve()
    env_dir = os.environ.get("INVERSION_DATA_DIR")
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    return DEFAULT_DATA_DIR.resolve()


def get_narratives_dir(data_dir: str | Path | None = None) -> Path:
    return get_data_dir(data_dir) / "research" / "narratives"


class NarrativePoint(BaseModel):
    headline: str = Field(..., min_length=1)
    summary: str = Field(..., min_length=1)
    heat: Literal["rising", "steady", "fading"] = "steady"
    source_url: str | None = None
    published_at: str | None = None


class NarrativeEvent(BaseModel):
    date: str = Field(..., min_length=8)
    kind: Literal["8k", "13f", "news", "regulatory", "product"]
    title: str = Field(..., min_length=1)
    impact: Literal["positive", "negative", "neutral"] = "neutral"
    source_url: str | None = None


class LeadingSignalReading(BaseModel):
    signal_id: str = Field(..., min_length=1)
    label: str = Field(..., min_length=1)
    reading: str = Field(..., min_length=1)
    status: Literal["bullish", "neutral", "warning", "bearish"] = "neutral"
    source: str = Field(..., min_length=1)
    observed_at: str = Field(..., min_length=8)


class NarrativeCollector(BaseModel):
    engine: Literal["agy"] = "agy"
    model: str = "gemini-4-hydrogen"
    sources: list[str] = Field(
        default_factory=lambda: ["agy_web_search", "omdo_8k", "omdo_13f"]
    )


def compute_narrative_sha256(contract: NarrativeContract) -> str:
    canonical = {
        "symbol": contract.symbol.upper(),
        "as_of_date": contract.as_of_date,
        "dominant_bull_narratives": [item.model_dump() for item in contract.dominant_bull_narratives],
        "dominant_bear_narratives": [item.model_dump() for item in contract.dominant_bear_narratives],
        "recent_events": [item.model_dump() for item in contract.recent_events],
        "leading_signal_readings": [item.model_dump() for item in contract.leading_signal_readings],
    }
    encoded = json.dumps(canonical, sort_keys=True, ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


class NarrativeContract(BaseModel):
    schema_version: Literal["narrative/v1"] = "narrative/v1"
    isolation_tag: Literal["consensus_narrative"] = "consensus_narrative"
    allowed_stages: list[int] = Field(default_factory=lambda: [2, 4, 5])
    symbol: str = Field(..., min_length=1)
    as_of_date: str = Field(..., min_length=8)
    generated_at_utc: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    collector: NarrativeCollector = Field(default_factory=NarrativeCollector)
    dominant_bull_narratives: list[NarrativePoint] = Field(default_factory=list)
    dominant_bear_narratives: list[NarrativePoint] = Field(default_factory=list)
    recent_events: list[NarrativeEvent] = Field(default_factory=list)
    leading_signal_readings: list[LeadingSignalReading] = Field(default_factory=list)
    content_sha256: str = ""

    @model_validator(mode="after")
    def validate_isolation_and_digest(self) -> NarrativeContract:
        if any(stage in {0, 1} for stage in self.allowed_stages):
            raise ValueError(
                "Stage 0-1 isolation violation: consensus_narrative cannot enter Stage 0 or Stage 1"
            )
        if not self.dominant_bull_narratives and not self.dominant_bear_narratives:
            raise ValueError("narrative requires at least one bull or bear narrative entry")
        expected_hash = compute_narrative_sha256(self)
        if not self.content_sha256:
            self.content_sha256 = expected_hash
        elif self.content_sha256 != expected_hash:
            raise ValueError(
                f"content_sha256 mismatch: expected {expected_hash}, got {self.content_sha256}"
            )
        return self


def _atomic_write_json(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    tmp_path.write_text(text, encoding="utf-8")
    tmp_path.replace(path)


def save_narrative(contract: NarrativeContract, data_dir: str | Path | None = None) -> Path:
    sym = contract.symbol.strip().upper()
    digest = compute_narrative_sha256(contract)
    normalized = contract.model_copy(update={"symbol": sym, "content_sha256": digest})
    sym_dir = get_narratives_dir(data_dir) / sym
    dated_out = sym_dir / f"{normalized.as_of_date}.json"
    latest_out = sym_dir / "latest.json"
    serialized = normalized.model_dump_json(indent=2) + "\n"
    _atomic_write_json(dated_out, serialized)
    _atomic_write_json(latest_out, serialized)
    return latest_out


def load_narrative(symbol: str, data_dir: str | Path | None = None) -> NarrativeContract | None:
    sym = symbol.strip().upper()
    target = get_narratives_dir(data_dir) / sym / "latest.json"
    if not target.is_file():
        return None
    try:
        return NarrativeContract.model_validate_json(target.read_text(encoding="utf-8"))
    except Exception as exc:
        print(f"Error loading {target}: {exc}", file=sys.stderr)
        return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    p_val = sub.add_parser("validate", help="Validate a narrative/v1 JSON file")
    p_val.add_argument("file", type=Path)

    p_save = sub.add_parser("save", help="Validate and save a narrative/v1 JSON file")
    p_save.add_argument("file", type=Path)
    p_save.add_argument("--data-dir", default=None)

    args = parser.parse_args(argv)
    if args.command == "validate":
        try:
            contract = NarrativeContract.model_validate_json(args.file.read_text(encoding="utf-8"))
            print(
                f"OK: {contract.symbol} {contract.as_of_date} ({contract.collector.model}, sha256={contract.content_sha256[:12]})"
            )
            return 0
        except Exception as exc:
            print(f"ERROR: {exc}", file=sys.stderr)
            return 2
    if args.command == "save":
        contract = NarrativeContract.model_validate_json(args.file.read_text(encoding="utf-8"))
        out = save_narrative(contract, data_dir=args.data_dir)
        print(f"SAVED: {out}")
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
