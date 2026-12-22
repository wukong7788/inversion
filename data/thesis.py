#!/usr/bin/env python3
"""Inversion Investment Thesis Data Contract and Management.

Manages structured investment thesis JSON documents for individual symbols,
bridging earnings deep-dive research with frontend stock-page presentation,
cross-symbol thematic comparison, and quantitative thesis evolution tracking.

Core Philosophy:
- Thesis & Challenges Coexist: Real alpha comes from identifying the hurdles
  and tracking how successive earnings reports systematically clear them.
- Growth & Scale Grounding: Ratings (S/A/B/C/D) are anchored in tangible revenue
  share, expected growth rate, and overall growth contribution (not subjective deltas).
- Short-term vs. Long-term: Unresolved short-term frictions drive price volatility;
  systematically clearing core challenges drives long-term valuation rerating (A -> S).
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import math
import os
import re
import sys
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field, ValidationError, model_validator

# Default paths and governance constants
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))
DEFAULT_DATA_DIR = PROJECT_ROOT / "data"
ROLLING_WINDOW_QUARTERS = 4  # Strictly bounds the report to rolling 4 quarters (TTM) to prevent table bloat


def get_data_dir(explicit_dir: str | Path | None = None) -> Path:
    """Resolve data directory from CLI argument, env var, or default."""
    if explicit_dir:
        return Path(explicit_dir).expanduser().resolve()
    env_dir = os.environ.get("INVERSION_DATA_DIR")
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    return DEFAULT_DATA_DIR.resolve()


def get_thesis_dir(data_dir: str | Path | None = None) -> Path:
    """Return the base directory for thesis data."""
    base = get_data_dir(data_dir)
    return base / "thesis"


def get_reports_dir(data_dir: str | Path | None = None) -> Path:
    """Return the base directory for earnings/reports."""
    base = get_data_dir(data_dir)
    return base / "earnings" / "reports"


# ============================================================================
# Pydantic Models for Evolvable Thesis Contract
# ============================================================================

TierLevel = Literal["S", "A", "B", "C", "D"]
TrendDirection = Literal["accelerating", "stable", "decelerating"]
HurdleStatus = Literal["cleared", "in_progress", "open"]
SignificanceLevel = Literal["critical", "high", "medium", "low"]
ThesisLifecycleStatus = Literal["published", "draft", "needs_review"]
ValuationVerdict = Literal["undervalued", "attractive", "fair", "stretched", "overvalued"]
PeerRelativePosition = Literal["leading", "in_line", "lagging", "mixed"]

_QUANT_COMPARATOR_RE = re.compile(r"(?:\d|[<>≤≥%])")


class HurdleItem(BaseModel):
    """A critical challenge, skepticism, or bottleneck and its resolution progress."""

    challenge: str = Field(..., description="The skepticism, bottleneck, or hurdle statement")
    status: HurdleStatus = Field(..., description="cleared (已攻克), in_progress (攻克中), open (待攻克/当前扰动)")
    impact_type: Literal["long_term_valuation", "short_term_volatility"] = Field(
        default="long_term_valuation",
        description="Whether this hurdle dictates long-term rerating or short-term volatility",
    )
    resolution_progress: str = Field(..., description="Concrete evidence of quarterly progress in clearing this hurdle")
    market_implication: str = Field(..., description="Implication for stock price / market sentiment")


class HurdleTrajectoryItem(BaseModel):
    """A cross-quarter tracking row for a core hurdle in the trajectory matrix."""

    challenge: str = Field(..., description="The skepticism, bottleneck, or hurdle statement")
    quarterly_progress: dict[str, str] = Field(
        default_factory=dict,
        description="Key manifestation / progress per fiscal period, e.g. {'2025Q3': '...', '2026Q2': '...'}",
    )
    final_status: HurdleStatus = Field(
        ..., description="cleared (已攻克), in_progress (攻克中), open (待攻克/当前扰动)"
    )
    market_implication: str = Field(
        ..., description="Implication for stock price / valuation"
    )


class BusinessMetrics(BaseModel):
    """Quantitative scale and growth metrics anchoring the thesis."""

    revenue_share_pct: float = Field(..., ge=0.0, le=100.0, description="Business revenue share percentage of total")
    expected_growth_pct: float = Field(..., description="Forward expected or reported YoY growth rate percentage")
    growth_contribution_pct: float = Field(
        ..., description="Growth contribution to total company revenue = (growth * share) / 100"
    )


class EvidenceItem(BaseModel):
    """An individual piece of supporting or weakening evidence with optional timeline tags."""

    period: str | None = Field(default=None, description="Fiscal period (e.g. 2026Q2)")
    as_of_date: str | None = Field(default=None, description="Benchmark date (YYYY-MM-DD)")
    point: str = Field(..., description="Fact or contract development summary")
    metrics: str | None = Field(default=None, description="Key numerical metrics or contract terms")
    significance: SignificanceLevel = Field(default="high", description="Impact significance")


class ThesisItem(BaseModel):
    """An individual core investment thesis pillar for a company."""

    id: str = Field(..., description="Unique machine identifier for this thesis")
    name: str = Field(..., description="Human-readable title of the thesis")
    thesis_key: str = Field(
        ...,
        description="Standardized cross-symbol keyword identifier (e.g. ai_accelerator, agentic_ai)",
    )
    keywords: list[str] = Field(
        default_factory=list,
        description="Sub-topic tags or aliases for cross-symbol search and extraction",
    )
    tier: TierLevel = Field(..., description="Current tier level: S, A, B, C, D")
    trend: TrendDirection = Field(default="stable", description="accelerating (⬆️), stable (➡️), decelerating (⬇️)")
    tier_history_path: str = Field(
        ..., description="Evolution path across quarters, e.g. 'A (2025Q3) ➔ A+ (2025Q4) ➔ S (2026Q2)'"
    )
    core_hypothesis: str = Field(..., description="What must be true for this thesis to hold")
    business_metrics: BusinessMetrics = Field(..., description="Scale, growth rate, and revenue contribution")
    hurdles: list[HurdleItem] = Field(
        default_factory=list, description="Core challenges, skepticism, and resolution progress"
    )
    strengthening_evidence: list[EvidenceItem] = Field(default_factory=list)
    weakening_evidence: list[EvidenceItem] = Field(default_factory=list)
    next_catalysts_to_watch: list[str] = Field(
        default_factory=list, description="Forward-looking checkpoints for next quarters"
    )


class OverallSummary(BaseModel):
    """Aggregated quantitative and qualitative thesis status."""

    composite_tier: TierLevel = Field(..., description="Overall company-level tier: S, A, B, C, D")
    composite_trend: TrendDirection = Field(default="stable", description="accelerating, stable, decelerating")
    badge: str = Field(..., description="Display level badge (e.g. 🚀【S级·断层式爆发】)")
    one_liner: str = Field(..., description="High-level takeaway for headline/card display")
    key_metrics_snapshot: dict[str, str] = Field(
        default_factory=dict, description="Key quarter financial metrics (Revenue, EPS, etc.)"
    )


class ImpliedExpectations(BaseModel):
    """Stage 0 deterministic Reverse-DCF implied hurdles baked into current share price."""

    as_of_quote_time: str
    price_usd: float = Field(..., gt=0.0)
    ev_usd_b: float = Field(..., gt=0.0)
    implied_5y_rev_cagr_pct: float
    implied_steady_opm_pct: float
    historical_rev_yoy_pct: float | None = None
    historical_opm_pct: float | None = None
    first_principles_cagr_band: tuple[float, float]
    first_principles_opm_band: tuple[float, float]
    fair_price_band_usd: tuple[float, float] | None = None
    fair_ev_band_usd_b: tuple[float, float] | None = None
    valuation_verdict: ValuationVerdict | None = None
    terminal_roic_pct: float | None = None
    verdict_summary: str = Field(..., min_length=1)

    @model_validator(mode="after")
    def validate_valuation_bounds(self) -> ImpliedExpectations:
        scalars: list[tuple[str, float | None]] = [
            ("price_usd", self.price_usd),
            ("ev_usd_b", self.ev_usd_b),
            ("implied_5y_rev_cagr_pct", self.implied_5y_rev_cagr_pct),
            ("implied_steady_opm_pct", self.implied_steady_opm_pct),
            ("historical_rev_yoy_pct", self.historical_rev_yoy_pct),
            ("historical_opm_pct", self.historical_opm_pct),
            ("terminal_roic_pct", self.terminal_roic_pct),
        ]
        for label, val in scalars:
            if val is not None and not math.isfinite(val):
                raise ValueError(f"{label} must be finite")
        for label, pair in [
            ("first_principles_cagr_band", self.first_principles_cagr_band),
            ("first_principles_opm_band", self.first_principles_opm_band),
        ]:
            if not (math.isfinite(pair[0]) and math.isfinite(pair[1])):
                raise ValueError(f"{label} must be finite")
        if self.terminal_roic_pct is not None and self.terminal_roic_pct <= 0.0:
            raise ValueError("terminal_roic_pct must be positive")
        if self.fair_price_band_usd is not None:
            lo, hi = self.fair_price_band_usd
            if not (math.isfinite(lo) and math.isfinite(hi)):
                raise ValueError("fair_price_band_usd must be finite")
            if lo < 0.0 or lo > hi or hi <= 0.0:
                raise ValueError("fair_price_band_usd must satisfy 0 <= lo <= hi and hi > 0")
        if self.fair_ev_band_usd_b is not None:
            ev_lo, ev_hi = self.fair_ev_band_usd_b
            if not (math.isfinite(ev_lo) and math.isfinite(ev_hi)):
                raise ValueError("fair_ev_band_usd_b must be finite")
            if ev_lo > ev_hi or ev_hi <= 0.0:
                raise ValueError("fair_ev_band_usd_b must satisfy lo <= hi and hi > 0")
        return self


class PeerBenchmarkRow(BaseModel):
    """A single company row inside a segment-level peer benchmark comparison."""

    symbol: str = Field(..., min_length=1)
    company_name: str = ""
    is_subject: bool = False
    fiscal_period: str = ""
    as_of_date: str | None = None
    metrics: dict[str, str] = Field(default_factory=dict)
    highlight_note: str | None = None

    @model_validator(mode="after")
    def validate_non_blank_symbol(self) -> PeerBenchmarkRow:
        if not self.symbol.strip():
            raise ValueError("peer row symbol cannot be blank")
        return self


class PeerBenchmarkGroup(BaseModel):
    """Segment-level industry peer comparison anchored to primary reported metrics."""

    id: str = Field(..., min_length=1)
    segment_name: str = Field(..., min_length=1)
    linked_thesis_id: str | None = None
    relative_position: PeerRelativePosition = "mixed"
    metric_columns: list[str] = Field(..., min_length=1)
    rows: list[PeerBenchmarkRow] = Field(..., min_length=1)
    takeaway: str = Field(..., min_length=1)
    source_note: str | None = None

    @model_validator(mode="after")
    def validate_group_integrity(self) -> PeerBenchmarkGroup:
        if not self.id.strip() or not self.segment_name.strip() or not self.takeaway.strip():
            raise ValueError("peer group id, segment_name, and takeaway must be non-blank")
        cleaned_cols: list[str] = []
        seen: set[str] = set()
        for col in self.metric_columns:
            c = col.strip()
            if not c:
                raise ValueError("metric_columns cannot contain blank strings")
            if c in seen:
                raise ValueError(f"duplicate column in metric_columns: {c}")
            seen.add(c)
            cleaned_cols.append(c)
        return self


class VariantPerception(BaseModel):
    """Stage 2 consensus-stripping gate contrasting market narrative vs atomic reality."""

    status: Literal["edge", "no_edge"]
    consensus_view: str = Field(..., min_length=1)
    first_principles_reality: str = Field(..., min_length=1)
    mismatch_mechanism: str = ""
    confidence_note: str | None = None


class KillSwitchItem(BaseModel):
    """Stage 3 quantitative falsification threshold emitted by isolated Red-Team context."""

    id: str = Field(..., min_length=1)
    condition: str = Field(..., min_length=1)
    metric: str = Field(..., min_length=1)
    threshold: str = Field(..., min_length=1)
    current_reading: str | None = None
    status: Literal["safe", "warning", "triggered"] = "safe"
    target_node_id: str | None = None
    action: str = Field(..., min_length=1)
    red_team_model: str | None = None


class RedTeamSummary(BaseModel):
    """Metadata and fatal pre-mortem attack summary from isolated Red-Team context."""

    isolated_context: bool = True
    runner_mode: str = "agy_dual_subagent"
    model: str
    horizon_months: int = 24
    fatal_scenario: str = Field(..., min_length=1)
    top_attacks: list[str] = Field(default_factory=list)
    reviewed_at_utc: str | None = None


class ThesisLineage(BaseModel):
    """Upstream provenance hashes linking earnings, analyst, and narrative baselines."""

    earnings_period: str | None = None
    earnings_hash: str | None = None
    analyst_report_id: str | None = None
    analyst_hash: str | None = None
    narrative_date: str | None = None
    narrative_hash: str | None = None
    price_anchor_usd: float | None = None
    compiled_at_utc: str | None = None
    compiler_mode: Literal["manual", "auto_draft", "dual_subagent"] = "auto_draft"


class ThesisContract(BaseModel):
    """The canonical schema for an investment thesis document (v2 or v3)."""

    schema_version: Literal["v2", "v3"] = "v2"
    symbol: str = Field(..., description="Ticker symbol (e.g. AMD)")
    company_name: str = Field(..., description="Company name in Chinese or English")
    fiscal_period: str = Field(..., description="Fiscal quarter (e.g. 2026Q2)")
    calendar_quarter: str = Field(..., description="Calendar quarter (e.g. 2026Q2)")
    as_of_date: str = Field(..., description="Report publication date (YYYY-MM-DD)")
    status: ThesisLifecycleStatus = Field(default="published", description="Lifecycle state")
    source_report: str | None = Field(default=None, description="Relative path to earnings report")
    overall_summary: OverallSummary
    hurdle_trajectories: list[HurdleTrajectoryItem] = Field(
        default_factory=list,
        description="Core challenges cross-quarter trajectory matrix (displayed at top of report)",
    )
    theses: list[ThesisItem] = Field(..., min_length=1, description="List of actual core thesis pillars")
    non_thesis_context: list[str] = Field(
        default_factory=list,
        description="Non-core operational footnotes or runoff risks that do not distort core thesis scoring",
    )
    implied_expectations: ImpliedExpectations | None = None
    variant_perception: VariantPerception | None = None
    kill_switches: list[KillSwitchItem] = Field(default_factory=list)
    red_team_summary: RedTeamSummary | None = None
    peer_benchmarks: list[PeerBenchmarkGroup] = Field(default_factory=list)
    logic_chain_ref: str | None = None
    lineage: ThesisLineage | None = None

    @model_validator(mode="after")
    def validate_s_tier_and_v3_gates(self) -> ThesisContract:
        # Enforce institutional anti-hype rule: A business with <10% revenue share cannot be S tier
        for t in self.theses:
            if t.tier == "S" and t.business_metrics.revenue_share_pct < 10.0:
                raise ValueError(
                    f"Anti-hype violation on '{t.name}': Business with <10% revenue share ({t.business_metrics.revenue_share_pct}%) cannot be rated S-Tier"
                )
        if self.schema_version == "v3":
            if self.variant_perception is None:
                raise ValueError("thesis-contract/v3 requires variant_perception")
            if self.variant_perception.status == "edge" and not self.variant_perception.mismatch_mechanism.strip():
                raise ValueError("variant_perception with status='edge' requires mismatch_mechanism")
            if (self.variant_perception.status == "edge" or self.status == "published") and not self.kill_switches:
                raise ValueError("thesis-contract/v3 requires at least one quantitative kill_switch")
            for ks in self.kill_switches:
                if not _QUANT_COMPARATOR_RE.search(ks.threshold):
                    raise ValueError(
                        f"kill_switch '{ks.id}' threshold must contain a quantitative threshold/comparator (no generic cliches)"
                    )
        return self


def _assert_v3_write_gates(contract: ThesisContract) -> None:
    """Enforce stricter write/validate gates on v3 contracts without breaking legacy file deserialization."""
    if (
        contract.schema_version == "v3"
        and contract.implied_expectations is not None
        and contract.implied_expectations.valuation_verdict is None
    ):
        raise ValueError(
            "thesis-contract/v3 implied_expectations requires valuation_verdict "
            "(undervalued|attractive|fair|stretched|overvalued)"
        )


def _format_validation_error(exc: Exception) -> str:
    if isinstance(exc, ValidationError):
        lines = []
        for err in exc.errors():
            loc = ".".join(str(part) for part in err.get("loc", ())) or "<root>"
            lines.append(f"- {loc}: {err.get('msg', 'validation error')}")
        return "\n".join(lines) if lines else str(exc)
    return str(exc)


# ============================================================================
# Core Logic & Utilities
# ============================================================================

def tier_to_badge(tier: TierLevel, trend: TrendDirection = "stable") -> str:
    """Map a tier and trend to a formatted badge string."""
    trend_symbol = " ⬆️" if trend == "accelerating" else (" ⬇️" if trend == "decelerating" else " ➡️")
    if tier == "S":
        return f"🚀【S级·断层式爆发】{trend_symbol}"
    if tier == "A":
        return f"🔥【A级·高景气扩张】{trend_symbol}"
    if tier == "B":
        return f"⚖️【B级·稳健中速】{trend_symbol}"
    if tier == "C":
        return f"🐌【C级·低速平稳】{trend_symbol}"
    return f"⚠️【D级·周期衰退】{trend_symbol}"


def _atomic_write_text(target: Path, content: str) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_name(f"{target.name}.{os.getpid()}.tmp")
    tmp_path.write_text(content, encoding="utf-8")
    tmp_path.replace(target)


def save_thesis(
    contract: ThesisContract, data_dir: str | Path | None = None, *, draft: bool = False
) -> Path:
    """Save a validated thesis contract to the data directory.

    When `draft=True` or `contract.status == "draft"`, writes to
    `<data_dir>/thesis/<SYMBOL>/draft.json` without mutating published
    `latest.json`, `history.json`, or `<SYMBOL>_THESIS.md`.
    """
    _assert_v3_write_gates(contract)
    root = get_thesis_dir(data_dir)
    sym = contract.symbol.strip().upper()
    symbol_dir = root / sym
    symbol_dir.mkdir(parents=True, exist_ok=True)

    if draft or contract.status in {"draft", "needs_review"}:
        next_status: ThesisLifecycleStatus = (
            "needs_review" if contract.status == "needs_review" and not draft else "draft"
        )
        draft_contract = ThesisContract.model_validate(
            {**contract.model_dump(), "symbol": sym, "status": next_status}
        )
        draft_path = symbol_dir / "draft.json"
        _atomic_write_text(draft_path, draft_contract.model_dump_json(indent=2) + "\n")
        return draft_path

    published_contract = (
        contract
        if contract.symbol == sym and contract.status == "published"
        else ThesisContract.model_validate(
            {**contract.model_dump(), "symbol": sym, "status": "published"}
        )
    )

    # 1. Save specific quarter file
    file_path = symbol_dir / f"{sym}_{published_contract.fiscal_period}.json"
    _atomic_write_text(file_path, published_contract.model_dump_json(indent=2) + "\n")

    # 2. Update all history
    history_file = symbol_dir / "history.json"
    history_entries = []

    # Scan existing quarter files in directory
    for q_file in sorted(symbol_dir.glob(f"{sym}_*.json")):
        if q_file.name in ("latest.json", "history.json", "draft.json"):
            continue
        try:
            data = json.loads(q_file.read_text(encoding="utf-8"))
            history_entries.append({
                "fiscal_period": data.get("fiscal_period"),
                "as_of_date": data.get("as_of_date"),
                "composite_tier": data.get("overall_summary", {}).get("composite_tier"),
                "composite_trend": data.get("overall_summary", {}).get("composite_trend"),
                "badge": data.get("overall_summary", {}).get("badge"),
                "one_liner": data.get("overall_summary", {}).get("one_liner"),
                "theses_summary": [
                    {
                        "id": t.get("id"),
                        "name": t.get("name"),
                        "thesis_key": t.get("thesis_key"),
                        "tier": t.get("tier"),
                        "trend": t.get("trend"),
                        "revenue_share_pct": t.get("business_metrics", {}).get("revenue_share_pct"),
                        "expected_growth_pct": t.get("business_metrics", {}).get("expected_growth_pct"),
                        "growth_contribution_pct": t.get("business_metrics", {}).get("growth_contribution_pct"),
                        "tier_history_path": t.get("tier_history_path"),
                    }
                    for t in data.get("theses", [])
                ],
            })
        except Exception:
            continue

    # Sort history entries chronologically by as_of_date or fiscal_period
    history_entries.sort(key=lambda x: (x.get("as_of_date", ""), x.get("fiscal_period", "")))
    _atomic_write_text(history_file, json.dumps(history_entries, indent=2, ensure_ascii=False) + "\n")

    # 3. Publish latest only when this period is newest by report date and period.
    period_contracts = [published_contract]
    for q_file in symbol_dir.glob(f"{sym}_*.json"):
        if q_file.name in ("latest.json", "history.json", "draft.json"):
            continue
        try:
            period_contracts.append(
                ThesisContract.model_validate_json(q_file.read_text(encoding="utf-8"))
            )
        except Exception:
            continue
    latest_contract = max(
        period_contracts, key=lambda item: (item.as_of_date, item.fiscal_period)
    )
    latest_file = symbol_dir / "latest.json"
    _atomic_write_text(latest_file, latest_contract.model_dump_json(indent=2) + "\n")

    # 4. Keep the consolidated Markdown aligned with latest.json.
    if latest_contract.fiscal_period == published_contract.fiscal_period:
        try:
            export_markdown(sym, period=None, data_dir=data_dir)
        except Exception as e:
            print(f"Warning: Failed to auto-export Markdown for {sym}: {e}", file=sys.stderr)

    return file_path


def load_thesis_draft(symbol: str, data_dir: str | Path | None = None) -> ThesisContract | None:
    """Load the pending draft thesis contract for a symbol if present."""
    draft_file = get_thesis_dir(data_dir) / symbol.strip().upper() / "draft.json"
    if not draft_file.is_file():
        return None
    try:
        return ThesisContract.model_validate_json(draft_file.read_text(encoding="utf-8"))
    except Exception as exc:
        print(f"Error loading {draft_file}: {exc}", file=sys.stderr)
        return None


def promote_thesis_draft(symbol: str, data_dir: str | Path | None = None) -> Path:
    """Validate and promote draft.json into published thesis files and remove draft.json."""
    sym = symbol.strip().upper()
    draft_file = get_thesis_dir(data_dir) / sym / "draft.json"
    if not draft_file.is_file():
        raise FileNotFoundError(f"No draft thesis found for {sym}")
    draft_contract = ThesisContract.model_validate_json(draft_file.read_text(encoding="utf-8"))
    published = ThesisContract.model_validate(
        {**draft_contract.model_dump(), "symbol": sym, "status": "published"}
    )
    out_path = save_thesis(published, data_dir=data_dir, draft=False)
    draft_file.unlink(missing_ok=True)
    return out_path


def discard_thesis_draft(symbol: str, data_dir: str | Path | None = None) -> bool:
    """Delete pending draft.json for a symbol without touching published records."""
    draft_file = get_thesis_dir(data_dir) / symbol.strip().upper() / "draft.json"
    if not draft_file.is_file():
        return False
    draft_file.unlink()
    return True


def compute_thesis_diff(
    published: ThesisContract | None, draft: ThesisContract
) -> dict[str, Any]:
    """Compute a structured diff between published latest thesis and a pending draft."""
    if published is None:
        return {
            "has_published": False,
            "published_period": None,
            "draft_period": draft.fiscal_period,
            "tier_changed": True,
            "published_tier": None,
            "draft_tier": draft.overall_summary.composite_tier,
            "implied_cagr_delta_pct": None,
            "hurdle_transitions": [
                {
                    "challenge": ht.challenge,
                    "from_status": None,
                    "to_status": ht.final_status,
                }
                for ht in draft.hurdle_trajectories
            ],
            "kill_switch_count_delta": len(draft.kill_switches),
        }

    pub_hurdles = {h.challenge: h.final_status for h in published.hurdle_trajectories}
    transitions = []
    for ht in draft.hurdle_trajectories:
        prev = pub_hurdles.get(ht.challenge)
        if prev != ht.final_status:
            transitions.append(
                {
                    "challenge": ht.challenge,
                    "from_status": prev,
                    "to_status": ht.final_status,
                }
            )

    cagr_delta = None
    if published.implied_expectations and draft.implied_expectations:
        cagr_delta = round(
            draft.implied_expectations.implied_5y_rev_cagr_pct
            - published.implied_expectations.implied_5y_rev_cagr_pct,
            2,
        )

    return {
        "has_published": True,
        "published_period": published.fiscal_period,
        "draft_period": draft.fiscal_period,
        "tier_changed": published.overall_summary.composite_tier != draft.overall_summary.composite_tier,
        "published_tier": published.overall_summary.composite_tier,
        "draft_tier": draft.overall_summary.composite_tier,
        "implied_cagr_delta_pct": cagr_delta,
        "hurdle_transitions": transitions,
        "kill_switch_count_delta": len(draft.kill_switches) - len(published.kill_switches),
    }


def _escape_md_cell(value: str) -> str:
    """Escape GFM table pipe delimiters and collapse newlines for single-line cells."""
    return value.replace("\r\n", " ").replace("\n", " ").replace("|", "\\|").strip()


def thesis_to_markdown(
    contract: ThesisContract, history_entries: list[dict[str, Any]] | None = None
) -> str:
    """Render a structured thesis contract into institutional Markdown format."""
    lines: list[str] = []
    lines.append(f"# 🎯 标的投资主线全景研报：{contract.company_name} ({contract.symbol}) · {contract.fiscal_period}\n")
    lines.append(f"**基准时间**：{contract.as_of_date}")
    lines.append(f"**分析标的**：**{contract.symbol}**")
    lines.append(f"**最新财报周期**：{contract.fiscal_period}")
    lines.append(f"**综合能级评定**：{contract.overall_summary.badge}")
    lines.append(f"**核心战略定调**：{contract.overall_summary.one_liner}")
    if contract.source_report:
        lines.append(f"**信源出处**：`{contract.source_report}`")
    lines.append("\n---\n")

    lines.append("## 💡 核心战略定调与主线全景\n")
    lines.append(f"> **核心战略定调**：{contract.overall_summary.one_liner}\n")
    if contract.overall_summary.key_metrics_snapshot:
        metrics_line = " ｜ ".join(
            f"**{k}**: `{v}`" for k, v in contract.overall_summary.key_metrics_snapshot.items()
        )
        lines.append(f"> **关键业绩基准**：{metrics_line}\n")

    lines.append("### 📊 主线能级与量化评分板 (Scorecard)\n")
    lines.append("| 核心投资主线 | 跨标的检索Key | 业务能级 | 营收占比 | 预期增速 (YoY) | 增量贡献率 | 能级演进轨迹 |")
    lines.append("| :--- | :--- | :---: | :---: | :---: | :---: | :--- |")
    for t in contract.theses:
        trend_arrow = " ⬆️" if t.trend == "accelerating" else (" ⬇️" if t.trend == "decelerating" else " ➡️")
        tier_display = f"{t.tier} 级{trend_arrow}"
        lines.append(
            f"| **{t.name}** | `{t.thesis_key}` | **{tier_display}** | {t.business_metrics.revenue_share_pct:.1f}% | {t.business_metrics.expected_growth_pct:+.1f}% | **{t.business_metrics.growth_contribution_pct:+.1f}%** | `{t.tier_history_path}` |"
        )
    lines.append("\n---\n")

    # ------------------------------------------------------------------------
    # 核心挑战突破轨迹矩阵 (Hurdles Clearance Trajectory) - 报告最上方
    # ------------------------------------------------------------------------
    if contract.hurdle_trajectories:
        lines.append("## 🧭 核心挑战突破轨迹矩阵 (Hurdles Clearance Trajectory)\n")
        quarter_set = set()
        for ht in contract.hurdle_trajectories:
            quarter_set.update(ht.quarterly_progress.keys())

        sorted_quarters = sorted(quarter_set)
        if len(sorted_quarters) > ROLLING_WINDOW_QUARTERS:
            sorted_quarters = sorted_quarters[-ROLLING_WINDOW_QUARTERS:]
        if not sorted_quarters and contract.fiscal_period:
            sorted_quarters = [contract.fiscal_period]

        header_cols = ["核心质疑 / 关卡 (Hurdle)"]
        for q in sorted_quarters:
            suffix = " (最新)" if q == contract.fiscal_period else ""
            header_cols.append(f"{q} 表现{suffix}")
        header_cols.extend(["最终状态", "对股价与长期估值定调"])

        lines.append("| " + " | ".join(header_cols) + " |")
        sep_cols = [":---"] + [":---"] * len(sorted_quarters) + [":---:", ":---"]
        lines.append("| " + " | ".join(sep_cols) + " |")

        for ht in contract.hurdle_trajectories:
            status_icon = (
                "🟩 **已攻克**"
                if ht.final_status == "cleared"
                else ("🟨 **攻克中**" if ht.final_status == "in_progress" else "🟧 **待攻克**")
            )
            row_cols = [f"**{ht.challenge}**"]
            for q in sorted_quarters:
                row_cols.append(ht.quarterly_progress.get(q, "-"))
            row_cols.extend([status_icon, ht.market_implication])
            lines.append("| " + " | ".join(row_cols) + " |")

        lines.append("\n---\n")

    lines.append("## 🧩 核心主线深度解构与演进轨迹\n")
    for idx, t in enumerate(contract.theses, 1):
        trend_arrow = " ⬆️ 升水/加速" if t.trend == "accelerating" else (" ⬇️ 贴水/减速" if t.trend == "decelerating" else " ➡️ 巩固/稳健")
        tier_display = f"【{t.tier} 级 · {trend_arrow}】"
        lines.append(f"### {idx}. {t.name} [`{t.thesis_key}`]\n")
        lines.append(f"- **业务能级评定**：**{tier_display}**（能级演进路线：`{t.tier_history_path}`）")
        lines.append(
            f"- **业务量化支柱**：营收占比 `{t.business_metrics.revenue_share_pct:.1f}%` ｜ 预期增速 `{t.business_metrics.expected_growth_pct:+.1f}%` ｜ 增量贡献率 `{t.business_metrics.growth_contribution_pct:+.1f}%`"
        )
        lines.append(f"- **核心商业假定**：{t.core_hypothesis}\n")

        if t.hurdles:
            lines.append("#### 🎯 核心挑战与通关追踪清单 (Hurdles & Rerating Radar)\n")
            lines.append("| 状态 | 核心挑战与市场疑虑 | 影响维度 | 季度攻克进展与事实证据 | 股价与估值含义 |")
            lines.append("| :---: | :--- | :---: | :--- | :--- |")
            for h in t.hurdles:
                status_icon = (
                    "🟩 **已攻克**"
                    if h.status == "cleared"
                    else ("🟨 **攻克中**" if h.status == "in_progress" else "🟧 **待攻克**")
                )
                impact_text = (
                    "长期估值中枢"
                    if h.impact_type == "long_term_valuation"
                    else "短期股价扰动"
                )
                lines.append(
                    f"| {status_icon} | {h.challenge} | {impact_text} | {h.resolution_progress} | {h.market_implication} |"
                )
            lines.append("")

        if t.strengthening_evidence:
            lines.append("#### 🟢 历季强化兑现证据 (Strengthening Drivers · 时序降序)\n")
            sorted_strengthening = sorted(
                t.strengthening_evidence,
                key=lambda x: (x.period or contract.fiscal_period, x.as_of_date or contract.as_of_date),
                reverse=True,
            )
            for e in sorted_strengthening:
                period_tag = e.period or contract.fiscal_period
                date_tag = f" · {e.as_of_date[:7]}" if e.as_of_date else ""
                metric_tag = f" `[{e.metrics}]`" if e.metrics else ""
                lines.append(f"- **【{period_tag}{date_tag}】** 🟢 **[{e.significance.upper()}]** {e.point}{metric_tag}")
            lines.append("")

        if t.weakening_evidence:
            lines.append("#### 🔴 历季减弱与风险因素 (Weakening Factors · 时序降序)\n")
            sorted_weakening = sorted(
                t.weakening_evidence,
                key=lambda x: (x.period or contract.fiscal_period, x.as_of_date or contract.as_of_date),
                reverse=True,
            )
            for e in sorted_weakening:
                period_tag = e.period or contract.fiscal_period
                date_tag = f" · {e.as_of_date[:7]}" if e.as_of_date else ""
                metric_tag = f" `[{e.metrics}]`" if e.metrics else ""
                lines.append(f"- **【{period_tag}{date_tag}】** 🔴 **[{e.significance.upper()}]** {e.point}{metric_tag}")
            lines.append("")

        if t.next_catalysts_to_watch:
            lines.append("#### 🔭 下季度关键催化验证点 (Catalysts to Watch)\n")
            for c in t.next_catalysts_to_watch:
                lines.append(f"- {c}")
            lines.append("")

        lines.append("---\n")

    if contract.implied_expectations:
        imp = contract.implied_expectations
        ev_str = f"${imp.ev_usd_b / 1000:.2f}T" if abs(imp.ev_usd_b) >= 1000 else f"${imp.ev_usd_b:.1f}B"
        lines.append("## 📐 Stage 0 逆向估值隐含门槛 (Implied Bar)\n")
        lines.append(
            f"- **股价锚点**：`${imp.price_usd:.2f}` (`{imp.as_of_quote_time}`) ｜ **EV**：`{ev_str}`"
        )
        lines.append(
            f"- **市场隐含 5Y 营收 CAGR**：`{imp.implied_5y_rev_cagr_pct:+.1f}%`（第一性原理测算区间：`{imp.first_principles_cagr_band[0]:.1f}% ~ {imp.first_principles_cagr_band[1]:.1f}%`）"
        )
        lines.append(
            f"- **市场隐含稳态营业利润率**：`{imp.implied_steady_opm_pct:.1f}%`（第一性原理测算区间：`{imp.first_principles_opm_band[0]:.1f}% ~ {imp.first_principles_opm_band[1]:.1f}%`）"
        )
        if imp.fair_price_band_usd is not None:
            p_lo, p_hi = imp.fair_price_band_usd
            verdict_tag = f" ｜ **估值定位**：`{imp.valuation_verdict}`" if imp.valuation_verdict else ""
            lines.append(
                f"- **第一性原理隐含公允价区间**：`${p_lo:.2f} ~ ${p_hi:.2f}`{verdict_tag}"
            )
        lines.append(f"- **定调**：{imp.verdict_summary}\n")
        lines.append("---\n")

    if contract.peer_benchmarks:
        lines.append("## 🏟️ 行业分部同业对标 (Peer Benchmark Matrix)\n")
        for grp in contract.peer_benchmarks:
            lines.append(f"### {grp.segment_name} (`{grp.relative_position}`)\n")
            headers = ["标的", "财季", *[_escape_md_cell(c) for c in grp.metric_columns], "备注"]
            lines.append("| " + " | ".join(headers) + " |")
            seps = [":---", ":---", *[":---:" for _ in grp.metric_columns], ":---"]
            lines.append("| " + " | ".join(seps) + " |")
            for r in grp.rows:
                sym_clean = _escape_md_cell(r.symbol)
                sym_label = f"**{sym_clean} (本标的)**" if r.is_subject else sym_clean
                vals = [_escape_md_cell(r.metrics.get(col, "-")) for col in grp.metric_columns]
                lines.append(
                    "| "
                    + " | ".join(
                        [
                            sym_label,
                            _escape_md_cell(r.fiscal_period or "-"),
                            *vals,
                            _escape_md_cell(r.highlight_note or "-"),
                        ]
                    )
                    + " |"
                )
            lines.append(f"\n> **核心取舍**：{grp.takeaway}")
            if grp.source_note:
                lines.append(f"> **口径与来源**：{grp.source_note}")
            lines.append("")
        lines.append("---\n")

    if contract.variant_perception:
        vp = contract.variant_perception
        badge = "✅ EDGE 预期差成立" if vp.status == "edge" else "⏸️ NO_EDGE 共识已充分计价"
        lines.append(f"## ⚖️ Stage 2 共识剥离与预期差 ({badge})\n")
        lines.append(f"- **市场主流叙事 (Consensus)**：{vp.consensus_view}")
        lines.append(f"- **第一性原理现实 (Reality)**：{vp.first_principles_reality}")
        lines.append(f"- **结构性错配机制 (Mismatch)**：{vp.mismatch_mechanism}\n")
        lines.append("---\n")

    if contract.kill_switches:
        lines.append("## 🚨 Stage 3 独立红队反推与定量证伪线 (Kill-Switches)\n")
        if contract.red_team_summary:
            rts = contract.red_team_summary
            lines.append(
                f"> **独立红队上下文** (`{rts.runner_mode}` · `{rts.model}` · {rts.horizon_months} 个月逆向压力测试)：{rts.fatal_scenario}\n"
            )
        lines.append("| 状态 | 指标 | 定量证伪条件 | 阈值 | 当前读数 | 触发动作 |")
        lines.append("| :---: | :--- | :--- | :---: | :---: | :--- |")
        for ks in contract.kill_switches:
            ks_icon = "🟢 安全" if ks.status == "safe" else ("🟡 警戒" if ks.status == "warning" else "🔴 触发")
            lines.append(
                f"| {ks_icon} | **{ks.metric}** | {ks.condition} | `{ks.threshold}` | {ks.current_reading or '-'} | {ks.action} |"
            )
        lines.append("\n---\n")

    if contract.non_thesis_context:
        lines.append("## 📌 非核心业务与附带背景注脚 (Non-Thesis Context)\n")
        lines.append(
            "> 💡 **制度性剥离说明**：本节记录生命周期尾声或周期性扰动的非核心业务（如游戏主机芯片、零部件通胀），已主动从核心主线中剥离，避免拉低核心主线爆发评分。\n"
        )
        for note in contract.non_thesis_context:
            lines.append(f"- • {note}")
        lines.append("\n---\n")

    if history_entries:
        lines.append("## 📈 投资主线能级演进历史轨迹 (Evolution Trajectory · 滚动4季)\n")
        lines.append("| 财报周期 | 基准日期 | 综合能级 | 核心主线评分概览 | 战略定调摘要 |")
        lines.append("| :--- | :--- | :---: | :--- | :--- |")
        sorted_history = sorted(
            history_entries,
            key=lambda x: (x.get("as_of_date", ""), x.get("fiscal_period", "")),
            reverse=True,
        )[:ROLLING_WINDOW_QUARTERS]
        for e in sorted_history:
            theses_summary_str = " <br/> ".join(
                f"• {ts.get('name')}: **{ts.get('tier')}级** ({ts.get('growth_contribution_pct', 0):+.1f}%贡献)"
                for ts in e.get("theses_summary", [])
            )
            lines.append(
                f"| **{e.get('fiscal_period')}** | {e.get('as_of_date')} | {e.get('badge')} | {theses_summary_str} | {e.get('one_liner')} |"
            )
        lines.append("\n")

    return "\n".join(lines)


def export_markdown(
    symbol: str, period: str | None = None, data_dir: str | Path | None = None
) -> Path | None:
    """Export a consolidated thesis report to data/earnings/reports/<SYMBOL>/<SYMBOL>_THESIS.md."""
    contract = load_thesis(symbol, period=period, data_dir=data_dir)
    if not contract:
        return None

    root = get_thesis_dir(data_dir)
    symbol_dir = root / symbol.upper()

    # Load history for trajectory table
    hist_file = symbol_dir / "history.json"
    history_entries = None
    if hist_file.exists():
        try:
            history_entries = json.loads(hist_file.read_text(encoding="utf-8"))
        except Exception:
            history_entries = None

    # Load all historical quarter contracts, sorted descending
    historical_contracts: list[ThesisContract] = []
    if symbol_dir.exists():
        for q_file in sorted(symbol_dir.glob(f"{symbol.upper()}_*.json")):
            if q_file.name in ("latest.json", "history.json", "draft.json"):
                continue
            try:
                historical_contracts.append(
                    ThesisContract.model_validate_json(q_file.read_text(encoding="utf-8"))
                )
            except Exception:
                continue

    historical_contracts.sort(key=lambda c: (c.as_of_date, c.fiscal_period), reverse=True)
    rolling_contracts = historical_contracts[:ROLLING_WINDOW_QUARTERS]
    rolling_periods = {c.fiscal_period for c in rolling_contracts}
    if contract.fiscal_period:
        rolling_periods.add(contract.fiscal_period)

    # Merge historical evidence into contract.theses strictly within the rolling window
    for t in contract.theses:
        # Retain only evidence within the rolling periods to bound document size
        t.strengthening_evidence = [
            e for e in t.strengthening_evidence if not e.period or e.period in rolling_periods
        ]
        t.weakening_evidence = [
            e for e in t.weakening_evidence if not e.period or e.period in rolling_periods
        ]

        existing_periods = {e.period for e in t.strengthening_evidence if e.period}
        existing_strengthening_points = {e.point for e in t.strengthening_evidence}
        existing_weakening_points = {e.point for e in t.weakening_evidence}

        for hist_c in rolling_contracts:
            if hist_c.fiscal_period in existing_periods:
                continue
            for hist_t in hist_c.theses:
                if hist_t.thesis_key == t.thesis_key or hist_t.id == t.id:
                    for he in hist_t.strengthening_evidence:
                        if he.point not in existing_strengthening_points:
                            new_e = he.model_copy()
                            if not new_e.period:
                                new_e.period = hist_c.fiscal_period
                            if not new_e.as_of_date:
                                new_e.as_of_date = hist_c.as_of_date
                            t.strengthening_evidence.append(new_e)
                            existing_strengthening_points.add(he.point)

                    for we in hist_t.weakening_evidence:
                        if we.point not in existing_weakening_points:
                            new_e = we.model_copy()
                            if not new_e.period:
                                new_e.period = hist_c.fiscal_period
                            if not new_e.as_of_date:
                                new_e.as_of_date = hist_c.as_of_date
                            t.weakening_evidence.append(new_e)
                            existing_weakening_points.add(we.point)

    md_content = thesis_to_markdown(contract, history_entries)

    # Destination directory: <data_dir>/earnings/reports/<SYMBOL>/
    rep_dir = get_reports_dir(data_dir) / contract.symbol.upper()
    rep_dir.mkdir(parents=True, exist_ok=True)

    # Clean up any legacy per-quarter thesis markdown files
    for old_file in rep_dir.glob(f"{contract.symbol.upper()}_THESIS_*.md"):
        try:
            old_file.unlink()
        except Exception:
            pass

    target_md = rep_dir / f"{contract.symbol.upper()}_THESIS.md"
    target_md.write_text(md_content, encoding="utf-8")
    return target_md


def load_thesis(symbol: str, period: str | None = None, data_dir: str | Path | None = None) -> ThesisContract | None:
    """Load a thesis contract for a symbol and optional period (defaults to latest)."""
    root = get_thesis_dir(data_dir)
    symbol_dir = root / symbol.upper()
    if not symbol_dir.exists():
        return None

    if period:
        target = symbol_dir / f"{symbol.upper()}_{period}.json"
    else:
        target = symbol_dir / "latest.json"

    if not target.exists():
        return None

    try:
        content = json.loads(target.read_text(encoding="utf-8"))
        return ThesisContract.model_validate(content)
    except Exception as e:
        print(f"Error loading {target}: {e}", file=sys.stderr)
        return None


def list_symbols(data_dir: str | Path | None = None) -> dict[str, list[str]]:
    """List all symbols and their available thesis periods."""
    root = get_thesis_dir(data_dir)
    if not root.exists():
        return {}

    result = {}
    for sym_dir in sorted(root.iterdir()):
        if sym_dir.is_dir():
            periods = []
            for f in sorted(sym_dir.glob(f"{sym_dir.name}_*.json")):
                if f.name not in ("latest.json", "history.json", "draft.json"):
                    period = f.stem.replace(f"{sym_dir.name}_", "")
                    periods.append(period)
            if periods:
                result[sym_dir.name] = periods
    return result


def compare_thesis_key(
    key: str, period: str | None = None, data_dir: str | Path | None = None
) -> list[dict[str, Any]]:
    """Find and compare all symbols that share a standardized thesis_key."""
    root = get_thesis_dir(data_dir)
    if not root.exists():
        return []

    target_key = key.strip().lower()
    results = []

    for sym_dir in sorted(root.iterdir()):
        if not sym_dir.is_dir():
            continue
        symbol = sym_dir.name
        contract = load_thesis(symbol, period=period, data_dir=data_dir)
        if not contract:
            continue

        for t in contract.theses:
            keys_to_match = [t.thesis_key.lower()] + [k.lower() for k in t.keywords]
            if target_key in keys_to_match or target_key == t.id.lower():
                results.append({
                    "symbol": contract.symbol,
                    "company_name": contract.company_name,
                    "fiscal_period": contract.fiscal_period,
                    "as_of_date": contract.as_of_date,
                    "overall_badge": contract.overall_summary.badge,
                    "thesis_name": t.name,
                    "thesis_key": t.thesis_key,
                    "tier": t.tier,
                    "trend": t.trend,
                    "tier_history_path": t.tier_history_path,
                    "revenue_share_pct": t.business_metrics.revenue_share_pct,
                    "expected_growth_pct": t.business_metrics.expected_growth_pct,
                    "growth_contribution_pct": t.business_metrics.growth_contribution_pct,
                    "core_hypothesis": t.core_hypothesis,
                    "hurdles": [h.model_dump() for h in t.hurdles],
                    "strengthening_evidence": [e.model_dump() for e in t.strengthening_evidence],
                    "weakening_evidence": [e.model_dump() for e in t.weakening_evidence],
                    "next_catalysts_to_watch": t.next_catalysts_to_watch,
                })

    return results


# ============================================================================
# CLI Interface
# ============================================================================

def compute_upstream_lineage(
    symbol: str,
    *,
    data_dir: str | Path | None = None,
    price_anchor_usd: float | None = None,
    compiler_mode: Literal["manual", "auto_draft", "dual_subagent"] = "auto_draft",
) -> ThesisLineage:
    """Resolve upstream SHA256 hashes & dates from local earnings/analyst/narrative files."""
    from src.automation.research_bundle import compute_upstream_lineage_fields

    fields = compute_upstream_lineage_fields(
        symbol,
        data_dir=get_data_dir(data_dir),
        price_anchor_usd=price_anchor_usd,
    )
    return ThesisLineage(
        earnings_period=fields["earnings_period"],
        earnings_hash=fields["earnings_hash"],
        analyst_report_id=fields["analyst_report_id"],
        analyst_hash=fields["analyst_hash"],
        narrative_date=fields["narrative_date"],
        narrative_hash=fields["narrative_hash"],
        price_anchor_usd=price_anchor_usd,
        compiled_at_utc=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        compiler_mode=compiler_mode,
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Inversion Evolvable Investment Thesis CLI")
    subparsers = parser.add_subparsers(dest="command", required=True)

    # validate
    validate_p = subparsers.add_parser("validate", help="Validate a thesis JSON file against schema")
    validate_p.add_argument("file", help="Path to thesis JSON file")

    # save
    save_p = subparsers.add_parser("save", help="Validate and save a thesis JSON into data/thesis")
    save_p.add_argument("file", help="Path to thesis JSON file to save")
    save_p.add_argument("--data-dir", default=None, help="Explicit data directory")
    save_p.add_argument("--draft", action="store_true", help="Save as draft.json without publishing")
    save_p.add_argument(
        "--auto-lineage",
        action="store_true",
        help="Automatically compute and inject current upstream SHA256 hashes into lineage",
    )

    # lineage
    lineage_p = subparsers.add_parser("lineage", help="Print upstream SHA256 lineage metadata for a symbol")
    lineage_p.add_argument("symbol", help="Ticker symbol (e.g. NVDA)")
    lineage_p.add_argument("--data-dir", default=None, help="Explicit data directory")

    # promote-draft
    prom_p = subparsers.add_parser("promote-draft", help="Promote draft.json to published thesis")
    prom_p.add_argument("symbol", help="Ticker symbol (e.g. GOOGL)")
    prom_p.add_argument("--data-dir", default=None, help="Explicit data directory")

    # discard-draft
    disc_p = subparsers.add_parser("discard-draft", help="Discard pending draft.json")
    disc_p.add_argument("symbol", help="Ticker symbol (e.g. GOOGL)")
    disc_p.add_argument("--data-dir", default=None, help="Explicit data directory")

    # show
    show_p = subparsers.add_parser("show", help="Display formatted thesis report with hurdles and metrics")
    show_p.add_argument("symbol", help="Ticker symbol (e.g. AMD)")
    show_p.add_argument("--period", default=None, help="Specific fiscal period (e.g. 2026Q2)")
    show_p.add_argument("--data-dir", default=None, help="Explicit data directory")

    # history
    hist_p = subparsers.add_parser("history", help="Show thesis tier evolution trajectory for symbol")
    hist_p.add_argument("symbol", help="Ticker symbol (e.g. AMD)")
    hist_p.add_argument("--data-dir", default=None, help="Explicit data directory")

    # list
    list_p = subparsers.add_parser("list", help="List all symbols with thesis data")
    list_p.add_argument("--data-dir", default=None, help="Explicit data directory")

    # compare
    compare_p = subparsers.add_parser("compare", help="Cross-compare symbols sharing a thesis keyword")
    compare_p.add_argument("key", help="Standardized thesis keyword (e.g. ai_accelerator, agentic_ai)")
    compare_p.add_argument("--period", default=None, help="Specific fiscal period (defaults to latest)")
    compare_p.add_argument("--data-dir", default=None, help="Explicit data directory")

    # export-markdown
    export_p = subparsers.add_parser("export-markdown", help="Export thesis JSONs into Markdown reports")
    export_p.add_argument("symbol", nargs="?", default=None, help="Specific symbol (or all if omitted)")
    export_p.add_argument("--period", default=None, help="Specific fiscal period")
    export_p.add_argument("--data-dir", default=None, help="Explicit data directory")

    args = parser.parse_args()

    if args.command == "validate":
        path = Path(args.file)
        if not path.exists():
            print(f"Error: File not found: {path}", file=sys.stderr)
            return 1
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            contract = ThesisContract.model_validate(data)
            _assert_v3_write_gates(contract)
            print(f"✅ Validation successful: {contract.symbol} {contract.fiscal_period}")
            print(f"   Tier: {contract.overall_summary.composite_tier} | Badge: {contract.overall_summary.badge}")
            print(f"   Pillars: {len(contract.theses)}")
            return 0
        except Exception as e:
            print(f"❌ Validation failed for {path}:\n{_format_validation_error(e)}", file=sys.stderr)
            return 1

    elif args.command == "save":
        path = Path(args.file)
        if not path.exists():
            print(f"Error: File not found: {path}", file=sys.stderr)
            return 1
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            contract = ThesisContract.model_validate(data)
            _assert_v3_write_gates(contract)
            if args.auto_lineage:
                existing_anchor = (
                    contract.lineage.price_anchor_usd
                    if contract.lineage and contract.lineage.price_anchor_usd is not None
                    else (
                        contract.implied_expectations.price_usd
                        if contract.implied_expectations
                        and contract.implied_expectations.price_usd is not None
                        and math.isfinite(contract.implied_expectations.price_usd)
                        and contract.implied_expectations.price_usd > 0
                        else None
                    )
                )
                existing_mode = contract.lineage.compiler_mode if contract.lineage else "auto_draft"
                computed = compute_upstream_lineage(
                    contract.symbol,
                    data_dir=args.data_dir,
                    price_anchor_usd=existing_anchor,
                    compiler_mode=existing_mode,
                )
                contract = contract.model_copy(update={"lineage": computed})
            out_path = save_thesis(contract, data_dir=args.data_dir, draft=args.draft)
            print(f"✅ Saved thesis to: {out_path}")
            return 0
        except Exception as e:
            print(f"❌ Failed to save thesis:\n{_format_validation_error(e)}", file=sys.stderr)
            return 1

    elif args.command == "promote-draft":
        try:
            out_path = promote_thesis_draft(args.symbol, data_dir=args.data_dir)
            print(f"✅ Promoted draft thesis to: {out_path}")
            return 0
        except Exception as e:
            print(f"❌ Failed to promote draft:\n{e}", file=sys.stderr)
            return 1

    elif args.command == "discard-draft":
        ok = discard_thesis_draft(args.symbol, data_dir=args.data_dir)
        print("✅ Discarded draft." if ok else "No draft found.")
        return 0

    elif args.command == "show":
        contract = load_thesis(args.symbol, period=args.period, data_dir=args.data_dir)
        if not contract:
            print(f"No thesis found for {args.symbol} (period={args.period or 'latest'})", file=sys.stderr)
            return 1

        print(f"\n{'='*75}")
        print(f"🎯 标的投资主线报告: {contract.company_name} ({contract.symbol}) · {contract.fiscal_period}")
        print(f"📅 报告基准日: {contract.as_of_date} | 综合能级评定: {contract.overall_summary.badge}")
        print(f"💡 核心战略定调: {contract.overall_summary.one_liner}")
        if contract.overall_summary.key_metrics_snapshot:
            metrics_line = " | ".join(f"{k}: {v}" for k, v in contract.overall_summary.key_metrics_snapshot.items())
            print(f"📊 关键业绩基准: {metrics_line}")
        print(f"{'='*75}\n")

        for idx, t in enumerate(contract.theses, 1):
            trend_icon = "⬆️ 升水" if t.trend == "accelerating" else ("⬇️ 贴水" if t.trend == "decelerating" else "➡️ 巩固")
            print(f"【核心主线 {idx}】{t.name} [{t.thesis_key}]")
            print(f"   🔥 业务能级评定: 【{t.tier} 级 · {trend_icon}】 (跃迁路线: {t.tier_history_path})")
            print(f"   📐 业务量化锚点: 营收占比 {t.business_metrics.revenue_share_pct:.1f}% | 预期增速 {t.business_metrics.expected_growth_pct:+.1f}% | 增量贡献率 {t.business_metrics.growth_contribution_pct:+.1f}%")
            print(f"   💡 核心商业假定: {t.core_hypothesis}\n")

            if t.hurdles:
                print("   🎯 核心挑战与通关追踪清单 (Hurdle Clearance Radar):")
                for h in t.hurdles:
                    status_badge = "🟩 [已攻克/击碎]" if h.status == "cleared" else ("🟨 [攻克中/大进展]" if h.status == "in_progress" else "🟧 [当前主要瓶颈/待观察]")
                    impact_label = "【长期估值中枢重估】" if h.impact_type == "long_term_valuation" else "【短期股价波动扰动】"
                    print(f"      • {status_badge} {h.challenge} {impact_label}")
                    print(f"        └─ 解决进展: {h.resolution_progress}")
                    print(f"        └─ 股价影响: {h.market_implication}")
                print()

            if t.strengthening_evidence:
                print(f"   🟢 强化兑现证据 ({len(t.strengthening_evidence)} 项):")
                for e in t.strengthening_evidence:
                    metrics_str = f" [{e.metrics}]" if e.metrics else ""
                    print(f"      - [{e.significance.upper()}] {e.point}{metrics_str}")

            if t.weakening_evidence:
                print(f"   🔴 减弱与风险因素 ({len(t.weakening_evidence)} 项):")
                for e in t.weakening_evidence:
                    metrics_str = f" [{e.metrics}]" if e.metrics else ""
                    print(f"      - [{e.significance.upper()}] {e.point}{metrics_str}")

            if t.next_catalysts_to_watch:
                print(f"   🔭 下季度关键催化验证点: {', '.join(t.next_catalysts_to_watch)}")
            print("-" * 75)

        if contract.non_thesis_context:
            print("\n📌 附带背景/非核心业务注脚 (已剥离，不计入核心主线打分):")
            for note in contract.non_thesis_context:
                print(f"   • {note}")
            print()

        return 0

    elif args.command == "history":
        data_dir = get_data_dir(args.data_dir)
        hist_path = get_thesis_dir(data_dir) / args.symbol.upper() / "history.json"
        if not hist_path.exists():
            print(f"No history found for {args.symbol}", file=sys.stderr)
            return 1
        entries = json.loads(hist_path.read_text(encoding="utf-8"))
        entries.sort(key=lambda x: (x.get("as_of_date", ""), x.get("fiscal_period", "")), reverse=True)
        print(f"\n📈 {args.symbol.upper()} 投资主线能级演进历史轨迹 (共 {len(entries)} 季，最新在最前):")
        print(f"{'='*75}")
        for e in entries:
            print(f"• {e.get('fiscal_period'):<8} ({e.get('as_of_date')}): {e.get('badge')}")
            print(f"  {e.get('one_liner')}")
            for t in e.get("theses_summary", []):
                share = t.get('revenue_share_pct', 0)
                contrib = t.get('growth_contribution_pct', 0)
                print(f"    - {t.get('name')} [{t.get('thesis_key')}]: 【{t.get('tier')}级】(占比 {share:.1f}%, 增量贡献 {contrib:+.1f}%) | 路线: {t.get('tier_history_path')}")
            print()
        return 0

    elif args.command == "list":
        result = list_symbols(args.data_dir)
        if not result:
            print("No thesis records found in data directory.")
            return 0
        print(f"Found {len(result)} symbol(s) with thesis data:")
        for sym, periods in result.items():
            print(f"  {sym:<8}: {', '.join(periods)}")
        return 0

    elif args.command == "compare":
        results = compare_thesis_key(args.key, period=args.period, data_dir=args.data_dir)
        if not results:
            print(f"未找到共享主线关键字 [{args.key}] 的标的数据。")
            return 0

        print(f"\n{'='*85}")
        print(f"🔍 跨标的主线横向能级对决: [{args.key.upper()}] (共找到 {len(results)} 个匹配标的)")
        print(f"{'='*85}")
        print(f"{'标的代码':<8} {'公司名称':<12} {'财报季度':<10} {'主线评级':<8} {'营收占比':<10} {'预期增速':<12} {'增量贡献率':<12} {'主线名称'}")
        print(f"{'-'*85}")
        for r in results:
            trend_mark = "⬆️" if r['trend'] == "accelerating" else ("⬇️" if r['trend'] == "decelerating" else "➡️")
            tier_str = f"{r['tier']} {trend_mark}"
            print(
                f"{r['symbol']:<8} {r['company_name']:<12} {r['fiscal_period']:<10} "
                f"{tier_str:<8} {r['revenue_share_pct']:>5.1f}%     {r['expected_growth_pct']:>+6.1f}%      {r['growth_contribution_pct']:>+6.1f}%       {r['thesis_name']}"
            )

        print(f"\n{'-'*85}")
        print("🎯 核心挑战与通关进度横向对决:")
        print(f"{'-'*85}")
        for r in results:
            print(f"\n▶ 【{r['company_name']} ({r['symbol']}) · {r['fiscal_period']}】 (主线能级: {r['tier']} 级 | 跃迁路线: {r['tier_history_path']})")
            print(f"   核心假定: {r['core_hypothesis']}")
            if r['hurdles']:
                print("   关卡攻克进展:")
                for h in r['hurdles']:
                    st_badge = "🟩 [已攻克]" if h['status'] == "cleared" else ("🟨 [攻克中]" if h['status'] == "in_progress" else "🟧 [主要瓶颈]")
                    print(f"      • {st_badge} {h['challenge']}")
                    print(f"        └─ 解决证据: {h['resolution_progress']}")
                    print(f"        └─ 股价影响: {h['market_implication']}")

        print(f"\n{'='*85}\n")
        return 0

    elif args.command == "export-markdown":
        data_dir = get_data_dir(args.data_dir)
        symbols_map = list_symbols(data_dir)
        target_symbols = [args.symbol.upper()] if args.symbol else list(symbols_map.keys())

        if not target_symbols:
            print("No thesis records found to export.", file=sys.stderr)
            return 1

        exported_count = 0
        for sym in target_symbols:
            out = export_markdown(sym, period=args.period, data_dir=data_dir)
            if out:
                print(f"✅ Exported: {out}")
                exported_count += 1

        print(f"\n🎉 Successfully exported {exported_count} consolidated Markdown thesis report(s).")
        return 0

    elif args.command == "lineage":
        lineage_obj = compute_upstream_lineage(args.symbol, data_dir=args.data_dir)
        print(json.dumps(lineage_obj.model_dump(), ensure_ascii=False, indent=2, allow_nan=False))
        return 0

    return 0


if __name__ == "__main__":
    sys.exit(main())
