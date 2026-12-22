"""Tests for `data/logic_chain.py` (`logic-chain/v1`)."""

from __future__ import annotations

from pathlib import Path
import pytest
from pydantic import ValidationError

from data.logic_chain import (
    EvidenceRef,
    LogicChainContract,
    LogicEdge,
    LogicNode,
    discard_logic_chain_draft,
    load_logic_chain,
    promote_logic_chain_draft,
    save_logic_chain,
)


def _sample_chain(*, status: str = "published") -> LogicChainContract:
    return LogicChainContract(
        symbol="GOOGL",
        fiscal_period="2026Q3",
        as_of_date="2026-10-30",
        status=status,  # type: ignore[arg-type]
        evidence_refs=[
            EvidenceRef(
                id="ev1",
                claim_type="fact",
                source_kind="sec_10q",
                locator="10-Q Q3",
            )
        ],
        nodes=[
            LogicNode(
                id="n1",
                column="premise",
                title="TPU 成本优势",
                detail="自研 TPU 降本",
                claim_type="fact",
                evidence_ids=["ev1"],
            ),
            LogicNode(
                id="n2",
                column="leading_signal",
                title="Cloud OPM",
                detail="Q3 20.7%",
                claim_type="fact",
                evidence_ids=["ev1"],
                signal_status="bullish",
            ),
        ],
        edges=[LogicEdge(source="n1", target="n2")],
        kill_switch_node_links={"ks1": "n2"},
    )


def test_logic_chain_rejects_cycles_and_missing_evidence():
    with pytest.raises(ValidationError):
        LogicChainContract(
            symbol="GOOGL",
            fiscal_period="2026Q3",
            as_of_date="2026-10-30",
            evidence_refs=[EvidenceRef(id="ev1", claim_type="fact", source_kind="sec_10q", locator="10-Q")],
            nodes=[
                LogicNode(id="n1", column="premise", title="A", detail="A", claim_type="fact", evidence_ids=["ev1"]),
                LogicNode(id="n2", column="leading_signal", title="B", detail="B", claim_type="fact", evidence_ids=["ev1"]),
            ],
            edges=[LogicEdge(source="n1", target="n2"), LogicEdge(source="n2", target="n1")],
        )

    with pytest.raises(ValidationError):
        LogicChainContract(
            symbol="GOOGL",
            fiscal_period="2026Q3",
            as_of_date="2026-10-30",
            evidence_refs=[],
            nodes=[
                LogicNode(id="n1", column="premise", title="A", detail="A", claim_type="fact", evidence_ids=[]),
                LogicNode(id="n2", column="leading_signal", title="B", detail="B", claim_type="inference", evidence_ids=[]),
            ],
            edges=[LogicEdge(source="n1", target="n2")],
        )


def test_logic_chain_draft_promote_and_discard(tmp_path: Path):
    draft = _sample_chain(status="draft")
    out = save_logic_chain(draft, data_dir=tmp_path, draft=True)
    assert out.name == "draft.json"
    assert load_logic_chain("GOOGL", draft=False, data_dir=tmp_path) is None
    assert load_logic_chain("GOOGL", draft=True, data_dir=tmp_path) is not None

    promoted = promote_logic_chain_draft("GOOGL", data_dir=tmp_path)
    assert promoted is not None and promoted.name == "latest.json"
    assert load_logic_chain("GOOGL", draft=True, data_dir=tmp_path) is None
    pub = load_logic_chain("GOOGL", draft=False, data_dir=tmp_path)
    assert pub is not None and pub.status == "published"

    save_logic_chain(draft, data_dir=tmp_path, draft=True)
    assert discard_logic_chain_draft("GOOGL", data_dir=tmp_path) is True
    assert discard_logic_chain_draft("GOOGL", data_dir=tmp_path) is False


def test_logic_chain_cli_save_formats_validation_errors_without_traceback(tmp_path: Path):
    import subprocess
    import sys

    bad = tmp_path / "bad_chain.json"
    bad.write_text('{"schema_version": "logic-chain/v1", "nodes": [], "edges": []}', encoding="utf-8")
    proc = subprocess.run(
        [sys.executable, "data/logic_chain.py", "save", str(bad), "--draft", "--data-dir", str(tmp_path)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 2
    assert "Traceback" not in proc.stderr
    assert "- symbol:" in proc.stderr
    assert "- nodes:" in proc.stderr
