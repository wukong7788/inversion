"""Tests for multi-pipeline dirty-check detector (`src.automation.pipeline_detector`)."""

from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path

from data.seed_googl_demo import seed_googl_workspace
from src.automation.pipeline_detector import detect_pipeline_updates


FIXTURE_DIR = Path(__file__).resolve().parent / "fixtures" / "omdo"


def test_pipeline_detector_recognizes_up_to_date_googl_draft_and_flags_dirty_bases(tmp_path: Path):
    seed_googl_workspace(tmp_path, fixture_dir=FIXTURE_DIR)

    # Seeded GOOGL has Q3 earnings report, analyst report, narrative, and a Q3 draft covering all hashes
    res_clean = detect_pipeline_updates(
        data_dir=tmp_path,
        symbols=["GOOGL"],
        pipelines=["earnings_watch", "analyst_benchmark", "narrative_pulse", "thesis_deduction"],
        fixture_dir=FIXTURE_DIR,
        now=datetime(2026, 10, 31, 12, 0, tzinfo=timezone.utc),
    )
    assert res_clean["status"] == "OK"
    assert res_clean["pipelines"]["earnings_watch"]["due"] == []
    assert res_clean["pipelines"]["analyst_benchmark"]["due"] == []
    assert res_clean["pipelines"]["narrative_pulse"]["due"] == []
    assert res_clean["pipelines"]["thesis_deduction"]["due"] == []

    # Mutate narrative digest -> narrative_pulse stays current, thesis_deduction becomes DUE
    nar_file = tmp_path / "research" / "narratives" / "GOOGL" / "latest.json"
    nar_json = json.loads(nar_file.read_text(encoding="utf-8"))
    nar_json["content_sha256"] = "deadbeef" * 8
    nar_file.write_text(json.dumps(nar_json, indent=2), encoding="utf-8")

    res_dirty = detect_pipeline_updates(
        data_dir=tmp_path,
        symbols=["GOOGL"],
        pipelines=["thesis_deduction"],
        fixture_dir=FIXTURE_DIR,
        now=datetime(2026, 10, 31, 12, 0, tzinfo=timezone.utc),
    )
    due_td = res_dirty["pipelines"]["thesis_deduction"]["due"]
    assert len(due_td) == 1
    assert due_td[0]["symbol"] == "GOOGL"
    assert "UPSTREAM_BASES_UPDATED" in due_td[0]["reason"]


def test_pipeline_detector_skips_etf_across_all_four_tracks(tmp_path: Path):
    seed_googl_workspace(tmp_path, fixture_dir=FIXTURE_DIR)
    res = detect_pipeline_updates(
        data_dir=tmp_path,
        symbols=["GOOGL", "SMH"],
        pipelines=["earnings_watch", "analyst_benchmark", "narrative_pulse", "thesis_deduction"],
        fixture_dir=FIXTURE_DIR,
        now=datetime(2026, 10, 31, 12, 0, tzinfo=timezone.utc),
    )
    assert res["status"] == "OK"
    assert res["due"] == []
    for pipe in ("earnings_watch", "analyst_benchmark", "narrative_pulse", "thesis_deduction"):
        bucket = res["pipelines"][pipe]
        assert [s["symbol"] for s in bucket["skipped"]] == ["SMH"]
        assert bucket["skipped"][0]["reason"] == "ETF_NOT_APPLICABLE"
        assert [u["symbol"] for u in bucket["up_to_date"]] == ["GOOGL"]
        assert bucket["due"] == []
