"""Tests for `data/narrative.py` (`narrative/v1`)."""

from __future__ import annotations

from pathlib import Path
import pytest
from pydantic import ValidationError

from data.narrative import (
    NarrativeCollector,
    NarrativeContract,
    NarrativePoint,
    load_narrative,
    save_narrative,
)


def test_narrative_blocks_stage_0_and_1_contamination():
    with pytest.raises(ValidationError):
        NarrativeContract(
            symbol="GOOGL",
            as_of_date="2026-10-30",
            allowed_stages=[0, 2],
            dominant_bull_narratives=[
                NarrativePoint(headline="Bull", summary="Summary"),
            ],
        )


def test_narrative_save_load_and_digest_determinism(tmp_path: Path):
    c1 = NarrativeContract(
        symbol="GOOGL",
        as_of_date="2026-10-30",
        collector=NarrativeCollector(engine="agy", model="gemini-4-hydrogen"),
        dominant_bull_narratives=[NarrativePoint(headline="Cloud OPM", summary="Up to 20.7%")],
        dominant_bear_narratives=[NarrativePoint(headline="CapEx", summary="High depreciation")],
    )
    c2 = NarrativeContract(
        symbol="GOOGL",
        as_of_date="2026-10-30",
        collector=NarrativeCollector(engine="agy", model="gemini-4-hydrogen"),
        dominant_bull_narratives=[NarrativePoint(headline="Cloud OPM", summary="Up to 20.7%")],
        dominant_bear_narratives=[NarrativePoint(headline="CapEx", summary="High depreciation")],
    )
    assert c1.content_sha256 == c2.content_sha256
    assert c1.isolation_tag == "consensus_narrative"

    save_narrative(c1, data_dir=tmp_path)
    loaded = load_narrative("GOOGL", data_dir=tmp_path)
    assert loaded is not None
    assert loaded.collector.model == "gemini-4-hydrogen"
    assert loaded.content_sha256 == c1.content_sha256
