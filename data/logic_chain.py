#!/usr/bin/env python3
"""Inversion Living Verifiable Causal Logic Chain Contract (`logic-chain/v1`).

Stores and deterministically validates the 5-column causal DAG:
  premise -> mechanism -> leading_signal -> financial_lag -> rerating
alongside four-way evidence provenance (`fact`, `management_statement`,
`calculation`, `inference`), kill-switch node targets, and cross-quarter
post-mortem catalyst scorecards.
"""

from __future__ import annotations

import argparse
from collections import deque
import os
from pathlib import Path
import sys
from typing import Literal

from pydantic import BaseModel, Field, ValidationError, model_validator

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))
DEFAULT_DATA_DIR = PROJECT_ROOT / "data"

ColumnKind = Literal["premise", "mechanism", "leading_signal", "financial_lag", "rerating"]
ClaimKind = Literal["fact", "management_statement", "calculation", "inference"]
SignalStatus = Literal["bullish", "neutral", "warning", "bearish"]
SensitivityKind = Literal["high", "medium", "low"]
PostMortemOutcome = Literal["hit", "miss", "pending"]


def get_data_dir(explicit_dir: str | Path | None = None) -> Path:
    if explicit_dir:
        return Path(explicit_dir).expanduser().resolve()
    env_dir = os.environ.get("INVERSION_DATA_DIR")
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    return DEFAULT_DATA_DIR.resolve()


def get_logic_chains_dir(data_dir: str | Path | None = None) -> Path:
    return get_data_dir(data_dir) / "research" / "logic_chains"


class EvidenceRef(BaseModel):
    id: str = Field(..., min_length=1)
    claim_type: ClaimKind
    source_kind: str = Field(..., min_length=1, description="e.g. sec_10q, transcript, calculation, inference")
    locator: str = Field(..., min_length=1)
    quote: str | None = None
    sha256: str | None = None
    sec_status: str | None = None
    report_id: str | None = None
    url: str | None = None


class LogicNode(BaseModel):
    id: str = Field(..., min_length=1)
    column: ColumnKind
    title: str = Field(..., min_length=1)
    detail: str = Field(..., min_length=1)
    claim_type: ClaimKind
    evidence_ids: list[str] = Field(default_factory=list)
    signal_status: SignalStatus | None = None
    current_reading: str | None = None
    threshold: str | None = None
    cadence: str | None = None


class LogicEdge(BaseModel):
    source: str = Field(..., min_length=1)
    target: str = Field(..., min_length=1)
    lag_quarters: str | None = None
    sensitivity: SensitivityKind = "medium"
    note: str | None = None


class PostMortemItem(BaseModel):
    quarter: str = Field(..., min_length=1)
    catalyst: str = Field(..., min_length=1)
    outcome: PostMortemOutcome
    evidence_note: str = Field(..., min_length=1)


class LogicChainContract(BaseModel):
    schema_version: Literal["logic-chain/v1"] = "logic-chain/v1"
    symbol: str = Field(..., min_length=1)
    fiscal_period: str = Field(..., min_length=1)
    as_of_date: str = Field(..., min_length=8)
    status: Literal["published", "draft"] = "published"
    nodes: list[LogicNode] = Field(..., min_length=2)
    edges: list[LogicEdge] = Field(..., min_length=1)
    kill_switch_node_links: dict[str, str] = Field(default_factory=dict)
    post_mortem_history: list[PostMortemItem] = Field(default_factory=list)
    evidence_refs: list[EvidenceRef] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_graph_and_evidence(self) -> LogicChainContract:
        node_ids = [n.id for n in self.nodes]
        if len(set(node_ids)) != len(node_ids):
            raise ValueError("duplicate node id in logic chain")
        node_set = set(node_ids)

        ev_ids = [e.id for e in self.evidence_refs]
        if len(set(ev_ids)) != len(ev_ids):
            raise ValueError("duplicate evidence_ref id in logic chain")

        if not any(n.column == "leading_signal" for n in self.nodes):
            raise ValueError("logic chain requires at least one leading_signal node")

        ev_by_id = {e.id: e for e in self.evidence_refs}
        for node in self.nodes:
            missing_ev = set(node.evidence_ids) - set(ev_by_id)
            if missing_ev:
                raise ValueError(f"node {node.id} references unknown evidence_ids: {sorted(missing_ev)}")
            if node.claim_type in {"fact", "calculation", "management_statement"} and not node.evidence_ids:
                raise ValueError(
                    f"node {node.id} ({node.claim_type}) requires at least one evidence_id"
                )
            if node.claim_type == "fact" and not any(
                ev_by_id[eid].claim_type == "fact" for eid in node.evidence_ids
            ):
                raise ValueError(
                    f"fact node {node.id} must reference at least one fact evidence_ref"
                )

        indegree: dict[str, int] = {nid: 0 for nid in node_ids}
        adj: dict[str, list[str]] = {nid: [] for nid in node_ids}
        for edge in self.edges:
            if edge.source not in node_set:
                raise ValueError(f"edge source missing: {edge.source}")
            if edge.target not in node_set:
                raise ValueError(f"edge target missing: {edge.target}")
            if edge.source == edge.target:
                raise ValueError(f"self-loop not allowed on node {edge.source}")
            adj[edge.source].append(edge.target)
            indegree[edge.target] += 1

        # Kahn's topological sort to forbid cycles
        queue = deque([nid for nid, deg in indegree.items() if deg == 0])
        visited = 0
        while queue:
            curr = queue.popleft()
            visited += 1
            for nxt in adj[curr]:
                indegree[nxt] -= 1
                if indegree[nxt] == 0:
                    queue.append(nxt)
        if visited != len(node_ids):
            raise ValueError("logic chain edges contain a cycle; must be a DAG")

        for ks_id, target_node_id in self.kill_switch_node_links.items():
            if target_node_id not in node_set:
                raise ValueError(
                    f"kill_switch_node_links[{ks_id}] targets unknown node {target_node_id}"
                )

        return self


def _atomic_write_json(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    tmp_path.write_text(text, encoding="utf-8")
    tmp_path.replace(path)


def save_logic_chain(
    contract: LogicChainContract,
    data_dir: str | Path | None = None,
    *,
    draft: bool = False,
) -> Path:
    sym = contract.symbol.strip().upper()
    sym_dir = get_logic_chains_dir(data_dir) / sym
    is_draft = draft or contract.status == "draft"
    if is_draft:
        payload = LogicChainContract.model_validate(
            {**contract.model_dump(), "symbol": sym, "status": "draft"}
        )
        out = sym_dir / "draft.json"
        _atomic_write_json(out, payload.model_dump_json(indent=2) + "\n")
        return out

    payload = LogicChainContract.model_validate(
        {**contract.model_dump(), "symbol": sym, "status": "published"}
    )
    period_out = sym_dir / f"{sym}_{payload.fiscal_period}.json"
    latest_out = sym_dir / "latest.json"
    serialized = payload.model_dump_json(indent=2) + "\n"
    _atomic_write_json(period_out, serialized)
    _atomic_write_json(latest_out, serialized)
    return latest_out


def load_logic_chain(
    symbol: str,
    *,
    draft: bool = False,
    data_dir: str | Path | None = None,
) -> LogicChainContract | None:
    sym = symbol.strip().upper()
    target = get_logic_chains_dir(data_dir) / sym / ("draft.json" if draft else "latest.json")
    if not target.is_file():
        return None
    try:
        return LogicChainContract.model_validate_json(target.read_text(encoding="utf-8"))
    except Exception as exc:
        print(f"Error loading {target}: {exc}", file=sys.stderr)
        return None


def promote_logic_chain_draft(symbol: str, data_dir: str | Path | None = None) -> Path | None:
    sym = symbol.strip().upper()
    draft_path = get_logic_chains_dir(data_dir) / sym / "draft.json"
    if not draft_path.is_file():
        return None
    contract = LogicChainContract.model_validate_json(draft_path.read_text(encoding="utf-8"))
    published = LogicChainContract.model_validate(
        {**contract.model_dump(), "symbol": sym, "status": "published"}
    )
    out = save_logic_chain(published, data_dir=data_dir, draft=False)
    draft_path.unlink(missing_ok=True)
    return out


def discard_logic_chain_draft(symbol: str, data_dir: str | Path | None = None) -> bool:
    sym = symbol.strip().upper()
    draft_path = get_logic_chains_dir(data_dir) / sym / "draft.json"
    if not draft_path.is_file():
        return False
    draft_path.unlink()
    return True


def _format_validation_error(exc: Exception) -> str:
    if isinstance(exc, ValidationError):
        lines = []
        for err in exc.errors():
            loc = ".".join(str(part) for part in err.get("loc", ())) or "<root>"
            lines.append(f"- {loc}: {err.get('msg', 'validation error')}")
        return "\n".join(lines) if lines else str(exc)
    return str(exc)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    p_val = sub.add_parser("validate", help="Validate a logic-chain/v1 JSON file")
    p_val.add_argument("file", type=Path)

    p_save = sub.add_parser("save", help="Validate and save a logic-chain/v1 JSON file")
    p_save.add_argument("file", type=Path)
    p_save.add_argument("--draft", action="store_true")
    p_save.add_argument("--data-dir", default=None)

    p_prom = sub.add_parser("promote-draft", help="Promote draft logic chain to published")
    p_prom.add_argument("symbol")
    p_prom.add_argument("--data-dir", default=None)

    p_disc = sub.add_parser("discard-draft", help="Discard draft logic chain")
    p_disc.add_argument("symbol")
    p_disc.add_argument("--data-dir", default=None)

    args = parser.parse_args(argv)
    if args.command == "validate":
        try:
            contract = LogicChainContract.model_validate_json(args.file.read_text(encoding="utf-8"))
            print(
                f"OK: {contract.symbol} {contract.fiscal_period} ({len(contract.nodes)} nodes, {len(contract.edges)} edges)"
            )
            return 0
        except Exception as exc:
            print(f"ERROR:\n{_format_validation_error(exc)}", file=sys.stderr)
            return 2
    if args.command == "save":
        try:
            contract = LogicChainContract.model_validate_json(args.file.read_text(encoding="utf-8"))
            out = save_logic_chain(contract, data_dir=args.data_dir, draft=args.draft)
            print(f"SAVED: {out}")
            return 0
        except Exception as exc:
            print(f"ERROR:\n{_format_validation_error(exc)}", file=sys.stderr)
            return 2
    if args.command == "promote-draft":
        out = promote_logic_chain_draft(args.symbol, data_dir=args.data_dir)
        if out is None:
            print("No draft logic chain found", file=sys.stderr)
            return 1
        print(f"PROMOTED: {out}")
        return 0
    if args.command == "discard-draft":
        ok = discard_logic_chain_draft(args.symbol, data_dir=args.data_dir)
        print("DISCARDED" if ok else "NO_DRAFT")
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
