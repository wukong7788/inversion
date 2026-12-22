"""Typed DataProvider protocol and canonical research + OMDO v0.10.7 data contracts."""

from __future__ import annotations

from datetime import date, datetime
from enum import Enum
from typing import Any, Generic, Literal, Protocol, TypeVar, runtime_checkable

from pydantic import BaseModel, Field

T = TypeVar("T")


class ProviderStatus(str, Enum):
    """Explicit upstream/cache outcome states without silent proxy substitution."""

    OK = "OK"
    EMPTY = "EMPTY"
    MISSING = "MISSING"
    UNSUPPORTED_FORM = "UNSUPPORTED_FORM"
    TRANSIENT_FAILURE = "TRANSIENT_FAILURE"
    PERMANENT_FAILURE = "PERMANENT_FAILURE"


class ProviderEnvelope(BaseModel, Generic[T]):
    """Standard response envelope preserving failure and provenance semantics."""

    status: ProviderStatus
    data: T | None = None
    error: str | None = None
    source: str = ""
    fetched_at: str | None = None

    @property
    def ok(self) -> bool:
        return self.status == ProviderStatus.OK and self.data is not None


class DailyBar(BaseModel):
    """Single OHLCV daily bar with source observation metadata."""

    date: str
    open: float | None = None
    high: float | None = None
    low: float | None = None
    close: float | None = None
    adj_close: float | None = None
    volume: float | None = None
    source_timestamp: str | None = None
    qc_status: str | None = None


class SpotPriceSnapshot(BaseModel):
    """Point-in-time client-side market quote snapshot for BYOK OMDO valuation."""

    symbol: str
    price: float
    currency: str | None = None
    quote_time: str | None = None
    source: str = ""


class FundamentalsSnapshot(BaseModel):
    """Point-in-time valuation multiples (BYOK via OMDO) and forward consensus fields."""

    symbol: str
    market_cap: float | None = None
    enterprise_value: float | None = None
    forward_pe: float | None = None
    forward_eps: float | None = None
    pe_ttm: float | None = None
    ps_ttm: float | None = None
    p_fcf_ttm: float | None = None
    ev_to_ebitda_ttm: float | None = None
    ev_to_fcf_ttm: float | None = None
    fcf_yield: float | None = None
    price_basis: str | None = None
    notes: list[str] = Field(default_factory=list)
    quote_time: str | None = None
    fetched_at: str | None = None


class SecCanonicalQuarter(BaseModel):
    """Authoritative SEC quarterly income & XBRL fact binding record."""

    symbol: str
    report_date: str
    fiscal_period: str | None = None
    income_source: str | None = None
    income_accession: str | None = None
    income_source_url: str | None = None
    total_revenue_latest: str | int | float | None = None
    gross_profit_latest: str | int | float | None = None
    operating_income_latest: str | int | float | None = None
    total_revenue_prev_year: str | int | float | None = None
    gross_profit_prev_year: str | int | float | None = None
    operating_income_prev_year: str | int | float | None = None
    revenue_ttm: str | int | float | None = None
    sec_evidence_json: str | dict[str, Any] | None = None
    unsupported_form_reason: str | None = None


class MarketSession(BaseModel):
    """NYSE/exchange regular trading session boundaries in ISO format."""

    session_date: date
    open_at: datetime
    close_at: datetime
    is_half_day: bool = False


# ---------------------------------------------------------------------------
# OMDO v0.10.7 REST API Typed Models
# ---------------------------------------------------------------------------

OmdoViewMode = Literal["compact", "verifiable"]
OmdoFieldStatus = Literal["PRESENT", "MISSING"]
OmdoAuditVerdict = Literal[
    "MATCH",
    "SCALE_MISMATCH",
    "SIGN_MISMATCH",
    "MISMATCH",
    "MISSING_IN_FILING",
    "FILING_NOT_FOUND",
    "UNKNOWN_ENTITY",
]
OmdoPositionAction = Literal["NEW", "INCREASED", "DECREASED", "UNCHANGED"]


class OmdoVerifiableMetric(BaseModel):
    """Single OMDO SEC line item with explicit missingness and XBRL lineage."""

    value: str | None = None
    status: OmdoFieldStatus
    unit: str | None = None
    xbrl_tag: str | None = None
    selection_reason: str | None = None


class OmdoFilingProvenance(BaseModel):
    """Citation-ready SEC EDGAR, FX, ADR, and quality provenance."""

    accession_number: str
    form: str
    is_amendment: bool
    filing_date: str
    report_date: str
    accepted_at_utc: str
    taxonomy: str
    original_currency: str | None = None
    fx_status: str
    fx_flow_rate_to_usd: str | None = None
    fx_flow_source: str | None = None
    fx_bs_rate_to_usd: str | None = None
    fx_bs_source: str | None = None
    adr_ratio_status: str | None = None
    ordinary_shares_per_adr: str | None = None
    share_basis: str | None = None
    quality_flags: list[str] = Field(default_factory=list)
    sec_edgar_url: str


class OmdoPeriodRecord(BaseModel):
    """One fiscal period row returned by OMDO /snapshot, /financials, or statement routes."""

    fiscal_year: int
    fiscal_period: str
    period_kind: str
    period_start: str | None = None
    period_end: str
    provenance: OmdoFilingProvenance
    metrics: dict[str, OmdoVerifiableMetric] | None = None
    values: dict[str, str | None] | None = None
    missing_fields: list[str] = Field(default_factory=list)


class OmdoTtmSummary(BaseModel):
    """Strict 4-quarter Trailing Twelve Months summary from OMDO."""

    quarters_used: list[str] = Field(default_factory=list)
    complete_4q: bool
    values: dict[str, str | None] = Field(default_factory=dict)
    missing_fields: list[str] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)


class OmdoAdrSummary(BaseModel):
    """Latest PIT-visible SEC Form 20-F/40-F ADR ratio summary."""

    status: str
    ordinary_shares_per_adr: str | None = None
    share_basis: str | None = None
    form: str | None = None
    accepted_at_utc: str | None = None
    ratio_source: str | None = None


class OmdoValuationSummary(BaseModel):
    """BYOK caller-supplied share price valuation multiples from OMDO."""

    price_input_usd: str
    price_basis: str = "caller_supplied"
    valuation_basis: str = "TTM"
    fy_period_end: str | None = None
    shares_used: str | None = None
    shares_source: str | None = None
    shares_period_end: str | None = None
    share_basis: str | None = None
    ttm_complete_4q: bool
    market_cap_usd: str | None = None
    enterprise_value_usd: str | None = None
    pe_ttm: str | None = None
    pb: str | None = None
    ps_ttm: str | None = None
    p_fcf_ttm: str | None = None
    ev_to_revenue_ttm: str | None = None
    ev_to_ebitda_ttm: str | None = None
    ev_to_fcf_ttm: str | None = None
    fcf_yield: str | None = None
    shareholder_yield: str | None = None
    pe_fy: str | None = None
    ps_fy: str | None = None
    p_fcf_fy: str | None = None
    ev_to_revenue_fy: str | None = None
    ev_to_ebitda_fy: str | None = None
    ev_to_fcf_fy: str | None = None
    fcf_yield_fy: str | None = None
    shareholder_yield_fy: str | None = None
    notes: list[str] = Field(default_factory=list)


class OmdoCompanyMatch(BaseModel):
    """Single company match from GET /v1/companies/search."""

    symbol: str
    cik: str
    entity_name: str | None = None


class OmdoCompanySearchResponse(BaseModel):
    query: str
    count: int
    results: list[OmdoCompanyMatch] = Field(default_factory=list)


class OmdoCompanySnapshot(BaseModel):
    """Response contract for GET /v1/companies/{symbol}/snapshot."""

    cik: str
    symbol: str
    symbols: list[str] = Field(default_factory=list)
    entity_name: str | None = None
    as_of_utc: str | None = None
    latest_annual: OmdoPeriodRecord | None = None
    latest_quarters: list[OmdoPeriodRecord] = Field(default_factory=list)
    ttm: OmdoTtmSummary
    ratios: dict[str, str | None] = Field(default_factory=dict)
    valuation: OmdoValuationSummary | None = None
    adr: OmdoAdrSummary | None = None
    quality_alerts: list[str] = Field(default_factory=list)


class OmdoBatchSnapshotsResponse(BaseModel):
    """Response contract for POST /v1/batch/snapshots."""

    as_of_utc: str | None = None
    view: OmdoViewMode = "compact"
    count: int
    snapshots: list[OmdoCompanySnapshot] = Field(default_factory=list)
    unresolved_symbols: list[str] = Field(default_factory=list)
    failed_symbols: dict[str, str] = Field(default_factory=dict)


class OmdoFinancialsResponse(BaseModel):
    """Response contract for GET /v1/companies/{symbol}/financials."""

    cik: str
    symbol: str
    symbols: list[str] = Field(default_factory=list)
    entity_name: str | None = None
    as_of_utc: str | None = None
    history_window_years: int | None = None
    include_superseded: bool = False
    count: int
    periods: list[OmdoPeriodRecord] = Field(default_factory=list)


class OmdoStatementResponse(BaseModel):
    """Response contract for split income-statements / balance-sheets / cash-flows."""

    cik: str
    symbol: str
    symbols: list[str] = Field(default_factory=list)
    entity_name: str | None = None
    statement_type: Literal["income_statement", "balance_sheet", "cash_flow"]
    period_filter: str | None = None
    as_of_utc: str | None = None
    history_window_years: int | None = None
    include_superseded: bool = False
    count: int
    periods: list[OmdoPeriodRecord] = Field(default_factory=list)


class OmdoRatiosPeriodItem(BaseModel):
    fiscal_year: int
    fiscal_period: str
    period_kind: str
    period_end: str
    accepted_at_utc: str
    accession_number: str | None = None
    form: str | None = None
    fx_status: str | None = None
    adr_ratio_status: str | None = None
    sec_edgar_url: str | None = None
    ratios: dict[str, str | None] = Field(default_factory=dict)
    valuation: OmdoValuationSummary | None = None


class OmdoCompanyRatiosResponse(BaseModel):
    """Response contract for GET /v1/companies/{symbol}/ratios."""

    cik: str
    symbol: str
    symbols: list[str] = Field(default_factory=list)
    entity_name: str | None = None
    period_filter: str
    as_of_utc: str | None = None
    history_window_years: int | None = None
    count: int
    items: list[OmdoRatiosPeriodItem] = Field(default_factory=list)


class OmdoClaimAuditResponse(BaseModel):
    """Response contract for POST /v1/audit/claim."""

    verdict: OmdoAuditVerdict
    symbol: str
    cik: str | None = None
    metric: str
    fiscal_year: int
    fiscal_period: str
    claimed_value: str
    actual_value: str | None = None
    unit: str | None = None
    relative_diff_pct: str | None = None
    suggested_scale_factor: str | None = None
    explanation: str
    provenance: OmdoFilingProvenance | None = None


class OmdoForm8kEvent(BaseModel):
    cik: str
    symbol: str | None = None
    entity_name: str | None = None
    accession_number: str
    form: str
    is_amendment: bool
    filing_date: str
    report_date: str | None = None
    accepted_at_utc: str
    items: list[str] = Field(default_factory=list)
    item_descriptions: list[str] = Field(default_factory=list)
    primary_document: str | None = None
    primary_doc_description: str | None = None
    has_non_reliance: bool = False
    has_earnings_release: bool = False
    sec_edgar_url: str
    primary_document_url: str | None = None


class OmdoCompanyEventsResponse(BaseModel):
    """Response contract for GET /v1/companies/{symbol}/events."""

    cik: str
    symbol: str
    symbols: list[str] = Field(default_factory=list)
    entity_name: str | None = None
    item_filter: list[str] = Field(default_factory=list)
    start_date: str | None = None
    end_date: str | None = None
    as_of_utc: str | None = None
    history_window_years: int | None = None
    amendments_only: bool = False
    count: int
    events: list[OmdoForm8kEvent] = Field(default_factory=list)


class OmdoInstitutionalHolder(BaseModel):
    manager_cik: str
    manager_name: str | None = None
    accession_number: str
    form: str
    is_amendment: bool
    report_date: str
    filing_date: str | None = None
    accepted_at_utc: str
    holding_id: str
    ticker: str | None = None
    issuer_cik: str | None = None
    issuer_name: str | None = None
    title_of_class: str | None = None
    shares: str | None = None
    share_type: str | None = None
    put_call: str | None = None
    value_usd: str | None = None
    weight_pct: str | None = None
    investment_discretion: str | None = None
    prev_shares: str | None = None
    shares_change: str | None = None
    shares_change_pct: str | None = None
    position_action: OmdoPositionAction | None = None
    sec_edgar_url: str


class OmdoSecurityInstitutionalHoldersResponse(BaseModel):
    """Response contract for GET /v1/securities/{ticker}/institutional-holders."""

    ticker: str
    resolved_cik: str | None = None
    entity_name: str | None = None
    quarter: str | None = None
    as_of_utc: str | None = None
    history_window_years: int | None = None
    count: int
    holders: list[OmdoInstitutionalHolder] = Field(default_factory=list)


class OmdoFxRate(BaseModel):
    currency: str
    rate_date: str
    usd_per_unit: str
    source: str | None = None
    available_at_utc: str | None = None


class OmdoFxRatesResponse(BaseModel):
    """Response contract for GET /v1/fx/rates."""

    currency: str
    start_date: str | None = None
    end_date: str | None = None
    as_of_utc: str | None = None
    count: int
    rates: list[OmdoFxRate] = Field(default_factory=list)


@runtime_checkable
class DataProvider(Protocol):
    """Thin boundary decoupling Inversion from omdo HTTP API, client-side prices, and fixtures."""

    def get_daily_bars(
        self,
        symbol: str,
        start_date: str,
        end_date: str,
        *,
        adjustment_mode: str = "raw_with_adj_close",
    ) -> ProviderEnvelope[list[DailyBar]]: ...

    def get_fundamentals(self, symbol: str) -> ProviderEnvelope[FundamentalsSnapshot]: ...

    def get_sec_canonical_quarter(
        self,
        symbol: str,
        period_end: str | None = None,
    ) -> ProviderEnvelope[SecCanonicalQuarter]: ...

    def get_market_sessions(
        self,
        start_date: str,
        end_date: str,
        *,
        calendar: str = "XNYS",
    ) -> ProviderEnvelope[list[MarketSession]]: ...


class SectorMetricsRecord(BaseModel):
    """Compact JSON snapshot input for deterministic sector analysis."""

    symbol: str
    fundamentals: dict[str, Any] | None = None
    features: dict[str, Any] | None = None
    earnings: list[dict[str, Any]] = Field(default_factory=list)
    sector_metrics: dict[str, Any] | None = None
    bigtech_annual: dict[str, Any] | None = None
