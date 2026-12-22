"""Validate a compact, source-linked evidence index for analyst reports.

The validator checks identifiers and reference topology.  It intentionally does
not interpret source text or execute formulas; those remain review and
calculation responsibilities respectively.
"""
from __future__ import annotations

import argparse
import json
import re
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any


class EvidenceIndexError(ValueError):
    """The evidence index is malformed or has an unresolved reference."""


_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$")
_CLAIM_TYPES = {"fact", "management_statement", "calculation", "inference"}
_SOURCE_STATUSES = {"source_linked", "filing_index_linked", "provider_record", "cached_snapshot", "needs_review"}
_CLAIM_MARKER = re.compile(r"<!--\s*claim:([A-Za-z0-9][A-Za-z0-9._:-]{0,119})\s*-->")


def _items(value: Any, name: str) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        raise EvidenceIndexError(f"{name} must be a list")
    if not all(isinstance(item, dict) for item in value):
        raise EvidenceIndexError(f"{name} entries must be objects")
    return value


def _ids(items: list[dict[str, Any]], name: str) -> set[str]:
    result: set[str] = set()
    for item in items:
        identifier = item.get("id")
        if not isinstance(identifier, str) or not _ID.fullmatch(identifier):
            raise EvidenceIndexError(f"{name} has invalid id")
        if identifier in result:
            raise EvidenceIndexError(f"duplicate {name} id: {identifier}")
        result.add(identifier)
    return result


def _reference_ids(item: dict[str, Any], field: str, known: set[str], owner: str) -> list[str]:
    value = item.get(field, [])
    if not isinstance(value, list) or not all(isinstance(entry, str) for entry in value):
        raise EvidenceIndexError(f"{owner}.{field} must be a list of ids")
    missing = set(value) - known
    if missing:
        raise EvidenceIndexError(f"{owner}.{field} has unknown ids: {', '.join(sorted(missing))}")
    return list(value)


def _nonempty_string(item: dict[str, Any], field: str, owner: str) -> None:
    if not isinstance(item.get(field), str) or not item[field].strip():
        raise EvidenceIndexError(f"{owner} requires {field}")


def _finite_decimal(item: dict[str, Any], fields: tuple[str, ...], owner: str) -> None:
    field = next((candidate for candidate in fields if candidate in item), None)
    if field is None or isinstance(item[field], bool):
        raise EvidenceIndexError(f"{owner} requires a finite numeric {fields[0]}")
    try:
        value = Decimal(str(item[field]))
    except (InvalidOperation, ValueError):
        raise EvidenceIndexError(f"{owner} requires a finite numeric {field}") from None
    if not value.is_finite():
        raise EvidenceIndexError(f"{owner} requires a finite numeric {field}")


def validate_index(index: dict[str, Any], report: str | None = None) -> dict[str, int]:
    """Validate index structure and optional report claim markers."""
    if not isinstance(index, dict) or index.get("schema_version") != "evidence-index/v1":
        raise EvidenceIndexError("schema_version must be evidence-index/v1")
    if index.get("framework_version") not in {"v5", "v6"}:
        raise EvidenceIndexError("framework_version must be v5 or v6")
    sources = _items(index.get("sources"), "sources")
    inputs = _items(index.get("inputs", []), "inputs")
    calculations = _items(index.get("calculations", []), "calculations")
    claims = _items(index.get("claims"), "claims")
    source_ids, input_ids = _ids(sources, "source"), _ids(inputs, "input")
    calculation_ids, claim_ids = _ids(calculations, "calculation"), _ids(claims, "claim")
    if not sources:
        raise EvidenceIndexError("sources must not be empty")
    if not claims:
        raise EvidenceIndexError("claims must not be empty")

    for source in sources:
        source_id = source["id"]
        if not isinstance(source.get("locator"), str) or not source["locator"].strip():
            raise EvidenceIndexError(f"source {source_id} requires locator")
        if not isinstance(source.get("status"), str) or source["status"] not in _SOURCE_STATUSES:
            raise EvidenceIndexError(f"source {source_id} has invalid status")
        if not any(isinstance(source.get(key), str) and source[key].strip() for key in ("url", "path")):
            raise EvidenceIndexError(f"source {source_id} requires url or path")

    for item in inputs:
        item_id = item["id"]
        input_reference = item
        if "source_id" in item and "source_ids" not in item:
            input_reference = {**item, "source_ids": [item["source_id"]]}
        input_sources = _reference_ids(input_reference, "source_ids", source_ids, f"input {item_id}")
        if not input_sources:
            raise EvidenceIndexError(f"input {item_id} requires source_ids")
        for field in ("metric", "period", "unit"):
            _nonempty_string(item, field, f"input {item_id}")
        _finite_decimal(item, ("value",), f"input {item_id}")

    for item in calculations:
        item_id = item["id"]
        calculation_inputs = _reference_ids(item, "input_ids", input_ids, f"calculation {item_id}")
        if not calculation_inputs or not isinstance(item.get("formula"), str) or not item["formula"].strip():
            raise EvidenceIndexError(f"calculation {item_id} requires formula and input_ids")
        _nonempty_string(item, "unit", f"calculation {item_id}")
        _finite_decimal(item, ("result", "value"), f"calculation {item_id}")

    for item in claims:
        item_id = item["id"]
        if item.get("type") not in _CLAIM_TYPES:
            raise EvidenceIndexError(f"claim {item_id} has invalid type")
        source_refs = _reference_ids(item, "source_ids", source_ids, f"claim {item_id}")
        input_refs = _reference_ids(item, "input_ids", input_ids, f"claim {item_id}")
        calculation_refs = _reference_ids(item, "calculation_ids", calculation_ids, f"claim {item_id}")
        refs = source_refs + input_refs + calculation_refs
        if not refs:
            raise EvidenceIndexError(f"claim {item_id} requires evidence references")
        if item["type"] in {"fact", "management_statement"} and not source_refs:
            raise EvidenceIndexError(f"claim {item_id} requires source_ids")
        if item["type"] == "calculation" and not (input_refs or calculation_refs):
            raise EvidenceIndexError(f"claim {item_id} requires input_ids or calculation_ids")

    markers = _CLAIM_MARKER.findall(report or "")
    if report is not None and not markers:
        raise EvidenceIndexError("report requires at least one claim marker")
    missing_markers = set(markers) - claim_ids
    if missing_markers:
        raise EvidenceIndexError(f"report has unknown claim markers: {', '.join(sorted(missing_markers))}")
    return {"sources": len(source_ids), "inputs": len(input_ids), "calculations": len(calculation_ids), "claims": len(claim_ids), "report_claim_markers": len(markers)}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("index", type=Path)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args(argv)
    try:
        index = json.loads(args.index.read_text(encoding="utf-8"))
        report = args.report.read_text(encoding="utf-8") if args.report else None
        print(json.dumps({"status": "passed", **validate_index(index, report)}, ensure_ascii=False, indent=2))
        return 0
    except (OSError, json.JSONDecodeError, EvidenceIndexError) as exc:
        print(f"error: {exc}")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
