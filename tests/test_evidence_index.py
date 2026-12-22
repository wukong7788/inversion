from __future__ import annotations

import copy

import pytest

from data.evidence_index import EvidenceIndexError, validate_index


def index():
    return {
        "schema_version": "evidence-index/v1", "framework_version": "v5",
        "sources": [{"id": "SEC-AAA", "url": "https://example.com/a", "locator": "10-K p. 1", "status": "source_linked"}],
        "inputs": [{"id": "AAA-REV", "source_id": "SEC-AAA", "metric": "revenue", "period": "2026-01-31", "value": "100", "unit": "USD"}],
        "calculations": [{"id": "AAA-GROWTH", "formula": "(revenue/prior-1)*100", "input_ids": ["AAA-REV"], "value": "10", "unit": "percent"}],
        "claims": [{"id": "AAA-THESIS", "type": "inference", "source_ids": ["SEC-AAA"], "input_ids": ["AAA-REV"], "calculation_ids": ["AAA-GROWTH"]}],
    }


def test_validates_source_chain_and_hidden_report_marker():
    evidence = index()
    original = copy.deepcopy(evidence)
    expected = {"sources": 1, "inputs": 1, "calculations": 1, "claims": 1, "report_claim_markers": 1}
    assert validate_index(evidence, "text <!-- claim:AAA-THESIS -->") == expected
    assert validate_index(evidence, "text <!-- claim:AAA-THESIS -->") == expected
    assert evidence == original


def test_v6_preserves_evidence_chain_validation():
    evidence = index()
    evidence["framework_version"] = "v6"
    assert validate_index(evidence, "<!-- claim:AAA-THESIS -->")["claims"] == 1
    evidence["claims"][0]["input_ids"] = ["missing"]
    with pytest.raises(EvidenceIndexError, match="unknown ids"):
        validate_index(evidence)


def test_rejects_unresolved_marker_and_source():
    with pytest.raises(EvidenceIndexError, match="unknown claim markers"):
        validate_index(index(), "<!-- claim:NOPE -->")
    broken = index()
    broken["inputs"][0]["source_id"] = "NOPE"
    with pytest.raises(EvidenceIndexError, match="unknown ids"):
        validate_index(broken)


@pytest.mark.parametrize("path, error", [
    (("inputs", 0, "value"), "finite numeric"),
    (("inputs", 0, "metric"), "requires metric"),
    (("calculations", 0, "input_ids"), "requires formula and input_ids"),
])
def test_rejects_missing_or_nonfinite_required_fields(path, error):
    broken = index()
    collection, row, field = path
    broken[collection][row].pop(field)
    with pytest.raises(EvidenceIndexError, match=error):
        validate_index(broken)


def test_rejects_nonfinite_values_empty_topology_and_calculation_with_only_source():
    broken = index()
    broken["inputs"][0]["value"] = "NaN"
    with pytest.raises(EvidenceIndexError, match="finite numeric"):
        validate_index(broken)
    broken = index()
    broken["inputs"][0]["value"] = True
    with pytest.raises(EvidenceIndexError, match="finite numeric"):
        validate_index(broken)
    broken = index()
    broken["calculations"][0]["value"] = "Infinity"
    with pytest.raises(EvidenceIndexError, match="finite numeric"):
        validate_index(broken)
    broken = index()
    broken["sources"] = []
    with pytest.raises(EvidenceIndexError, match="sources must not be empty"):
        validate_index(broken)
    broken = index()
    broken["claims"] = []
    with pytest.raises(EvidenceIndexError, match="claims must not be empty"):
        validate_index(broken)
    broken = index()
    broken["claims"][0].update({"type": "calculation", "input_ids": [], "calculation_ids": []})
    with pytest.raises(EvidenceIndexError, match="requires input_ids or calculation_ids"):
        validate_index(broken)
    with pytest.raises(EvidenceIndexError, match="claim marker"):
        validate_index(index(), "plain report")
