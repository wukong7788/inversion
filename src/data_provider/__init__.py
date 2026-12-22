"""DataProvider exports and factory."""

from __future__ import annotations

from pathlib import Path

from .fixture import FixtureProvider
from .omdo import OmdoProvider
from .protocol import (
    DailyBar,
    DataProvider,
    FundamentalsSnapshot,
    MarketSession,
    OmdoBatchSnapshotsResponse,
    OmdoClaimAuditResponse,
    OmdoCompanyEventsResponse,
    OmdoCompanyMatch,
    OmdoCompanyRatiosResponse,
    OmdoCompanySnapshot,
    OmdoFilingProvenance,
    OmdoFinancialsResponse,
    OmdoForm8kEvent,
    OmdoFxRate,
    OmdoInstitutionalHolder,
    OmdoPeriodRecord,
    OmdoStatementResponse,
    OmdoTtmSummary,
    OmdoValuationSummary,
    OmdoVerifiableMetric,
    ProviderEnvelope,
    ProviderStatus,
    SecCanonicalQuarter,
    SpotPriceSnapshot,
)
from .xnys_calendar import get_xnys_market_sessions
from .yfinance_market import YFinanceMarketProvider


def create_data_provider(
    *,
    fixture_dir: str | Path | None = None,
    api_key: str | None = None,
    base_url: str | None = None,
) -> DataProvider:
    """Create a FixtureProvider when fixture_dir is given, else OmdoProvider."""
    if fixture_dir is not None:
        return FixtureProvider(fixture_dir)
    return OmdoProvider(base_url=base_url, api_key=api_key)


__all__ = [
    "DailyBar",
    "DataProvider",
    "FixtureProvider",
    "FundamentalsSnapshot",
    "MarketSession",
    "OmdoBatchSnapshotsResponse",
    "OmdoClaimAuditResponse",
    "OmdoCompanyEventsResponse",
    "OmdoCompanyMatch",
    "OmdoCompanyRatiosResponse",
    "OmdoCompanySnapshot",
    "OmdoFilingProvenance",
    "OmdoFinancialsResponse",
    "OmdoForm8kEvent",
    "OmdoFxRate",
    "OmdoInstitutionalHolder",
    "OmdoPeriodRecord",
    "OmdoProvider",
    "OmdoStatementResponse",
    "OmdoTtmSummary",
    "OmdoValuationSummary",
    "OmdoVerifiableMetric",
    "ProviderEnvelope",
    "ProviderStatus",
    "SecCanonicalQuarter",
    "SpotPriceSnapshot",
    "YFinanceMarketProvider",
    "create_data_provider",
    "get_xnys_market_sessions",
]
