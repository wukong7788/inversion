"""HTTP DataProvider backed by the real OMDO v0.10.7 Financial Facts API (https://omdo.dev)
plus encapsulated client-side US market quotes/bars (yfinance) and local XNYS calendar.
"""

from __future__ import annotations

from datetime import date, datetime, timezone
import json
import math
import os
import time
from typing import Any, Literal

from pydantic import ValidationError
import requests

from .protocol import (
    DailyBar,
    FundamentalsSnapshot,
    MarketSession,
    OmdoBatchSnapshotsResponse,
    OmdoClaimAuditResponse,
    OmdoCompanyEventsResponse,
    OmdoCompanyMatch,
    OmdoCompanyRatiosResponse,
    OmdoCompanySearchResponse,
    OmdoCompanySnapshot,
    OmdoFinancialsResponse,
    OmdoFxRate,
    OmdoFxRatesResponse,
    OmdoInstitutionalHolder,
    OmdoPeriodRecord,
    OmdoSecurityInstitutionalHoldersResponse,
    OmdoStatementResponse,
    OmdoVerifiableMetric,
    ProviderEnvelope,
    ProviderStatus,
    SecCanonicalQuarter,
)
from .xnys_calendar import get_xnys_market_sessions
from .yfinance_market import YFinanceMarketProvider


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _extract_error_detail(response: requests.Response) -> str | None:
    try:
        payload = response.json()
    except ValueError:
        return None
    if isinstance(payload, dict):
        detail = payload.get("detail") or payload.get("error") or payload.get("message")
        if isinstance(detail, str) and detail.strip():
            return detail.strip()
        if isinstance(detail, list) and detail:
            return str(detail[0])
    return None


def _as_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _metric_value(record: OmdoPeriodRecord, key: str) -> str | None:
    if record.metrics and key in record.metrics:
        metric = record.metrics[key]
        if metric.status == "PRESENT" and metric.value is not None:
            return metric.value
        return None
    if record.values and key in record.values:
        return record.values[key]
    return None


def _build_bound_fact(
    record: OmdoPeriodRecord,
    metric_key: str,
) -> dict[str, Any] | None:
    if not record.metrics or metric_key not in record.metrics:
        return None
    metric: OmdoVerifiableMetric = record.metrics[metric_key]
    if metric.status != "PRESENT" or metric.value is None:
        return None
    tag = metric.xbrl_tag or f"omdo:{metric_key}"
    return {
        "fact_identity": f"{record.provenance.accession_number}:{tag}:{record.period_end}",
        "context_ref": f"{record.fiscal_year}_{record.fiscal_period}_{record.period_end}",
        "period_end": record.period_end,
        "unit": metric.unit or "USD",
        "value": metric.value,
        "xbrl_tag": tag,
    }


class OmdoProvider:
    """Default DataProvider aligned to OMDO v0.10.7 REST API (https://omdo.dev)."""

    def __init__(
        self,
        *,
        base_url: str | None = None,
        api_key: str | None = None,
        timeout: float = 15.0,
        session: requests.Session | None = None,
        market_provider: YFinanceMarketProvider | None = None,
        max_retries: int = 2,
        retry_backoff_seconds: float = 0.35,
    ) -> None:
        raw_url = (
            base_url
            if base_url is not None
            else os.environ.get("OMDO_API_BASE_URL", "https://omdo.dev")
        )
        self.base_url = raw_url.strip().rstrip("/") or "https://omdo.dev"
        self.api_key = (
            api_key if api_key is not None else os.environ.get("OMDO_API_KEY", "")
        ).strip()
        self.timeout = timeout
        self._owns_session = session is None
        self._session = session or requests.Session()
        self._market_provider = market_provider or YFinanceMarketProvider()
        self.max_retries = max(0, int(max_retries))
        backoff = float(retry_backoff_seconds)
        if not math.isfinite(backoff) or backoff < 0:
            raise ValueError("retry_backoff_seconds must be a finite non-negative number")
        self.retry_backoff_seconds = backoff

    def _reset_owned_session(self) -> None:
        if not self._owns_session:
            return
        try:
            self._session.close()
        except OSError:
            pass
        self._session = requests.Session()

    def _request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
    ) -> tuple[ProviderStatus, Any, str | None]:
        if not self.api_key:
            return ProviderStatus.PERMANENT_FAILURE, None, "OMDO_API_KEY is not configured"
        url = f"{self.base_url}{path}"
        headers = {"X-API-Key": self.api_key, "Accept": "application/json"}
        clean_params = {k: v for k, v in (params or {}).items() if v is not None}
        attempts = (1 + self.max_retries) if method.upper() == "GET" else 1

        response: requests.Response | None = None
        for attempt in range(attempts):
            try:
                response = self._session.request(
                    method,
                    url,
                    params=clean_params or None,
                    json=json_body,
                    headers=headers,
                    timeout=self.timeout,
                )
            except requests.Timeout:
                if attempt + 1 < attempts:
                    self._reset_owned_session()
                    if self.retry_backoff_seconds > 0:
                        time.sleep(self.retry_backoff_seconds * (2**attempt))
                    continue
                return ProviderStatus.TRANSIENT_FAILURE, None, f"omdo request timed out: {path}"
            except requests.RequestException as exc:
                if attempt + 1 < attempts:
                    self._reset_owned_session()
                    if self.retry_backoff_seconds > 0:
                        time.sleep(self.retry_backoff_seconds * (2**attempt))
                    continue
                return ProviderStatus.TRANSIENT_FAILURE, None, f"omdo transport error: {exc}"

            if response.status_code in {502, 503, 504} and attempt + 1 < attempts:
                response.close()
                if self.retry_backoff_seconds > 0:
                    time.sleep(self.retry_backoff_seconds * (2**attempt))
                continue
            break

        assert response is not None

        detail = _extract_error_detail(response)
        suffix = f": {detail}" if detail else ""
        if response.status_code in {400, 401, 402, 403, 422}:
            return (
                ProviderStatus.PERMANENT_FAILURE,
                None,
                f"omdo rejected request ({response.status_code}){suffix}",
            )
        if response.status_code == 404:
            return (
                ProviderStatus.MISSING,
                None,
                f"omdo resource not found: {path}{suffix}",
            )
        if response.status_code == 429 or response.status_code >= 500:
            return (
                ProviderStatus.TRANSIENT_FAILURE,
                None,
                f"omdo temporary error ({response.status_code}){suffix}",
            )
        if not response.ok:
            return (
                ProviderStatus.PERMANENT_FAILURE,
                None,
                f"omdo unexpected status ({response.status_code}){suffix}",
            )

        try:
            payload = response.json()
        except ValueError as exc:
            return ProviderStatus.TRANSIENT_FAILURE, None, f"omdo returned invalid JSON: {exc}"
        return ProviderStatus.OK, payload, None

    # ------------------------------------------------------------------
    # Direct OMDO v0.10.7 REST Endpoints
    # ------------------------------------------------------------------

    def search_companies(self, query: str, *, limit: int = 20) -> ProviderEnvelope[list[OmdoCompanyMatch]]:
        clean_q = query.strip()
        fetched_at = _now_iso()
        if not clean_q:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error="search query is required",
                source="omdo",
                fetched_at=fetched_at,
            )
        status, payload, error = self._request(
            "GET",
            "/v1/companies/search",
            params={"q": clean_q, "limit": limit},
        )
        if status != ProviderStatus.OK:
            return ProviderEnvelope(status=status, error=error, source="omdo", fetched_at=fetched_at)
        try:
            parsed = OmdoCompanySearchResponse.model_validate(payload)
        except ValidationError as exc:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"omdo company search schema error: {exc}",
                source="omdo",
                fetched_at=fetched_at,
            )
        if not parsed.results:
            return ProviderEnvelope(status=ProviderStatus.EMPTY, data=[], source="omdo", fetched_at=fetched_at)
        return ProviderEnvelope(
            status=ProviderStatus.OK,
            data=parsed.results,
            source="omdo",
            fetched_at=fetched_at,
        )

    def get_company_snapshot(
        self,
        symbol: str,
        *,
        as_of: str | None = None,
        view: Literal["compact", "verifiable"] = "compact",
        share_price: str | float | None = None,
    ) -> ProviderEnvelope[OmdoCompanySnapshot]:
        clean = symbol.strip().upper()
        fetched_at = _now_iso()
        status, payload, error = self._request(
            "GET",
            f"/v1/companies/{clean}/snapshot",
            params={
                "as_of": as_of,
                "view": view,
                "share_price": str(share_price) if share_price is not None else None,
            },
        )
        if status != ProviderStatus.OK:
            return ProviderEnvelope(status=status, error=error, source="omdo", fetched_at=fetched_at)
        try:
            snapshot = OmdoCompanySnapshot.model_validate(payload)
        except ValidationError as exc:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"omdo company snapshot schema error: {exc}",
                source="omdo",
                fetched_at=fetched_at,
            )
        return ProviderEnvelope(status=ProviderStatus.OK, data=snapshot, source="omdo", fetched_at=fetched_at)

    def get_financials(
        self,
        symbol: str,
        *,
        period: str | None = None,
        period_kind: str | None = None,
        start_year: int | None = None,
        end_year: int | None = None,
        as_of: str | None = None,
        include_superseded: bool = False,
        limit: int = 20,
        view: Literal["compact", "verifiable"] = "verifiable",
    ) -> ProviderEnvelope[OmdoFinancialsResponse]:
        clean = symbol.strip().upper()
        fetched_at = _now_iso()
        status, payload, error = self._request(
            "GET",
            f"/v1/companies/{clean}/financials",
            params={
                "period": period,
                "period_kind": period_kind,
                "start_year": start_year,
                "end_year": end_year,
                "as_of": as_of,
                "include_superseded": str(include_superseded).lower() if include_superseded else None,
                "limit": limit,
                "view": view,
            },
        )
        if status != ProviderStatus.OK:
            return ProviderEnvelope(status=status, error=error, source="omdo", fetched_at=fetched_at)
        try:
            parsed = OmdoFinancialsResponse.model_validate(payload)
        except ValidationError as exc:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"omdo financials schema error: {exc}",
                source="omdo",
                fetched_at=fetched_at,
            )
        if not parsed.periods:
            return ProviderEnvelope(
                status=ProviderStatus.EMPTY,
                data=parsed,
                source="omdo",
                fetched_at=fetched_at,
            )
        return ProviderEnvelope(status=ProviderStatus.OK, data=parsed, source="omdo", fetched_at=fetched_at)

    def get_statement(
        self,
        symbol: str,
        statement_type: Literal["income_statement", "balance_sheet", "cash_flow"],
        *,
        period: str | None = None,
        as_of: str | None = None,
        limit: int = 20,
        view: Literal["compact", "verifiable"] = "verifiable",
    ) -> ProviderEnvelope[OmdoStatementResponse]:
        clean = symbol.strip().upper()
        fetched_at = _now_iso()
        route_map = {
            "income_statement": "income-statements",
            "balance_sheet": "balance-sheets",
            "cash_flow": "cash-flows",
        }
        route = route_map[statement_type]
        status, payload, error = self._request(
            "GET",
            f"/v1/companies/{clean}/{route}",
            params={
                "period": period,
                "as_of": as_of,
                "limit": limit,
                "view": view,
            },
        )
        if status != ProviderStatus.OK:
            return ProviderEnvelope(status=status, error=error, source="omdo", fetched_at=fetched_at)
        try:
            parsed = OmdoStatementResponse.model_validate(payload)
        except ValidationError as exc:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"omdo statement schema error: {exc}",
                source="omdo",
                fetched_at=fetched_at,
            )
        if not parsed.periods:
            return ProviderEnvelope(
                status=ProviderStatus.EMPTY,
                data=parsed,
                source="omdo",
                fetched_at=fetched_at,
            )
        return ProviderEnvelope(status=ProviderStatus.OK, data=parsed, source="omdo", fetched_at=fetched_at)

    def get_company_ratios(
        self,
        symbol: str,
        *,
        period: Literal["ttm", "annual", "quarterly"] = "ttm",
        as_of: str | None = None,
        share_price: str | float | None = None,
        limit: int = 12,
    ) -> ProviderEnvelope[OmdoCompanyRatiosResponse]:
        clean = symbol.strip().upper()
        fetched_at = _now_iso()
        status, payload, error = self._request(
            "GET",
            f"/v1/companies/{clean}/ratios",
            params={
                "period": period,
                "as_of": as_of,
                "share_price": str(share_price) if share_price is not None else None,
                "limit": limit,
            },
        )
        if status != ProviderStatus.OK:
            return ProviderEnvelope(status=status, error=error, source="omdo", fetched_at=fetched_at)
        try:
            parsed = OmdoCompanyRatiosResponse.model_validate(payload)
        except ValidationError as exc:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"omdo ratios schema error: {exc}",
                source="omdo",
                fetched_at=fetched_at,
            )
        if not parsed.items:
            return ProviderEnvelope(
                status=ProviderStatus.EMPTY,
                data=parsed,
                source="omdo",
                fetched_at=fetched_at,
            )
        return ProviderEnvelope(status=ProviderStatus.OK, data=parsed, source="omdo", fetched_at=fetched_at)

    def get_company_events_8k(
        self,
        symbol: str,
        *,
        item: str | None = None,
        start_date: str | None = None,
        end_date: str | None = None,
        as_of: str | None = None,
        limit: int = 20,
    ) -> ProviderEnvelope[OmdoCompanyEventsResponse]:
        clean = symbol.strip().upper()
        fetched_at = _now_iso()
        status, payload, error = self._request(
            "GET",
            f"/v1/companies/{clean}/events",
            params={
                "item": item,
                "start_date": start_date,
                "end_date": end_date,
                "as_of": as_of,
                "limit": limit,
            },
        )
        if status != ProviderStatus.OK:
            return ProviderEnvelope(status=status, error=error, source="omdo", fetched_at=fetched_at)
        try:
            parsed = OmdoCompanyEventsResponse.model_validate(payload)
        except ValidationError as exc:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"omdo 8-K events schema error: {exc}",
                source="omdo",
                fetched_at=fetched_at,
            )
        if not parsed.events:
            return ProviderEnvelope(status=ProviderStatus.EMPTY, data=parsed, source="omdo", fetched_at=fetched_at)
        return ProviderEnvelope(status=ProviderStatus.OK, data=parsed, source="omdo", fetched_at=fetched_at)

    def get_institutional_holders_13f(
        self,
        symbol: str,
        *,
        quarter: str | None = None,
        as_of: str | None = None,
        limit: int = 25,
    ) -> ProviderEnvelope[list[OmdoInstitutionalHolder]]:
        clean = symbol.strip().upper()
        fetched_at = _now_iso()
        status, payload, error = self._request(
            "GET",
            f"/v1/securities/{clean}/institutional-holders",
            params={"quarter": quarter, "as_of": as_of, "limit": limit},
        )
        if status != ProviderStatus.OK:
            return ProviderEnvelope(status=status, error=error, source="omdo", fetched_at=fetched_at)
        try:
            parsed = OmdoSecurityInstitutionalHoldersResponse.model_validate(payload)
        except ValidationError as exc:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"omdo 13F holders schema error: {exc}",
                source="omdo",
                fetched_at=fetched_at,
            )
        if not parsed.holders:
            return ProviderEnvelope(status=ProviderStatus.EMPTY, data=[], source="omdo", fetched_at=fetched_at)
        return ProviderEnvelope(status=ProviderStatus.OK, data=parsed.holders, source="omdo", fetched_at=fetched_at)

    def get_fx_rates(
        self,
        currency: str,
        *,
        start_date: str | None = None,
        end_date: str | None = None,
        as_of: str | None = None,
        limit: int = 90,
    ) -> ProviderEnvelope[list[OmdoFxRate]]:
        clean_ccy = currency.strip().upper()
        fetched_at = _now_iso()
        status, payload, error = self._request(
            "GET",
            "/v1/fx/rates",
            params={
                "currency": clean_ccy,
                "start_date": start_date,
                "end_date": end_date,
                "as_of": as_of,
                "limit": limit,
            },
        )
        if status != ProviderStatus.OK:
            return ProviderEnvelope(status=status, error=error, source="omdo", fetched_at=fetched_at)
        try:
            parsed = OmdoFxRatesResponse.model_validate(payload)
        except ValidationError as exc:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"omdo fx_rates schema error: {exc}",
                source="omdo",
                fetched_at=fetched_at,
            )
        if not parsed.rates:
            return ProviderEnvelope(status=ProviderStatus.EMPTY, data=[], source="omdo", fetched_at=fetched_at)
        return ProviderEnvelope(status=ProviderStatus.OK, data=parsed.rates, source="omdo", fetched_at=fetched_at)

    def audit_financial_claim(
        self,
        symbol: str,
        metric: str,
        claimed_value: str | float | int,
        fiscal_year: int,
        fiscal_period: str,
        *,
        period_kind: str | None = None,
        as_of: str | None = None,
        tolerance_pct: float = 1.0,
    ) -> ProviderEnvelope[OmdoClaimAuditResponse]:
        fetched_at = _now_iso()
        body: dict[str, Any] = {
            "symbol": symbol.strip().upper(),
            "metric": metric.strip(),
            "claimed_value": claimed_value,
            "fiscal_year": fiscal_year,
            "fiscal_period": fiscal_period.strip().upper(),
            "tolerance_pct": tolerance_pct,
        }
        if period_kind is not None:
            body["period_kind"] = period_kind
        if as_of is not None:
            body["as_of"] = as_of
        status, payload, error = self._request("POST", "/v1/audit/claim", json_body=body)
        if status != ProviderStatus.OK:
            return ProviderEnvelope(status=status, error=error, source="omdo", fetched_at=fetched_at)
        try:
            parsed = OmdoClaimAuditResponse.model_validate(payload)
        except ValidationError as exc:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"omdo audit/claim schema error: {exc}",
                source="omdo",
                fetched_at=fetched_at,
            )
        return ProviderEnvelope(status=ProviderStatus.OK, data=parsed, source="omdo", fetched_at=fetched_at)

    def batch_snapshots(
        self,
        symbols: list[str],
        *,
        as_of: str | None = None,
        view: Literal["compact", "verifiable"] = "compact",
        prices: dict[str, str | float | int] | None = None,
    ) -> ProviderEnvelope[OmdoBatchSnapshotsResponse]:
        """Fetch batched company snapshots via POST /v1/batch/snapshots (chunked by 10)."""
        cleaned = list(dict.fromkeys(str(s or "").strip().upper() for s in symbols if str(s or "").strip()))
        fetched_at = _now_iso()
        if not cleaned:
            return ProviderEnvelope(
                status=ProviderStatus.EMPTY,
                data=OmdoBatchSnapshotsResponse(as_of_utc=as_of, view=view, count=0),
                source="omdo",
                fetched_at=fetched_at,
            )

        snapshots: list[OmdoCompanySnapshot] = []
        unresolved: list[str] = []
        failed_symbols: dict[str, str] = {}
        chunk_errors: list[str] = []
        last_error_status: ProviderStatus | None = None

        for offset in range(0, len(cleaned), 10):
            chunk = cleaned[offset : offset + 10]
            body: dict[str, Any] = {"symbols": chunk, "view": view}
            if as_of is not None:
                body["as_of"] = as_of
            if prices:
                chunk_prices = {sym: prices[sym] for sym in chunk if sym in prices}
                if chunk_prices:
                    body["prices"] = chunk_prices
            status, payload, error = self._request("POST", "/v1/batch/snapshots", json_body=body)
            if status != ProviderStatus.OK:
                last_error_status = status
                if error:
                    chunk_errors.append(error)
                for sym in chunk:
                    failed_symbols[sym] = status.value
                unresolved.extend(chunk)
                continue
            try:
                parsed = OmdoBatchSnapshotsResponse.model_validate(payload)
            except ValidationError as exc:
                last_error_status = ProviderStatus.PERMANENT_FAILURE
                chunk_errors.append(f"omdo batch/snapshots schema error: {exc}")
                for sym in chunk:
                    failed_symbols[sym] = ProviderStatus.PERMANENT_FAILURE.value
                unresolved.extend(chunk)
                continue
            snapshots.extend(parsed.snapshots)
            unresolved.extend(parsed.unresolved_symbols)

        if not snapshots and last_error_status is not None:
            return ProviderEnvelope(
                status=last_error_status,
                error="; ".join(chunk_errors) or "omdo batch/snapshots failed",
                source="omdo",
                fetched_at=fetched_at,
            )

        dedup_unresolved = list(dict.fromkeys(unresolved))
        return ProviderEnvelope(
            status=ProviderStatus.OK if snapshots else ProviderStatus.EMPTY,
            data=OmdoBatchSnapshotsResponse(
                as_of_utc=as_of,
                view=view,
                count=len(snapshots),
                snapshots=snapshots,
                unresolved_symbols=dedup_unresolved,
                failed_symbols=failed_symbols,
            ),
            error="; ".join(chunk_errors) if chunk_errors else None,
            source="omdo",
            fetched_at=fetched_at,
        )

    # ------------------------------------------------------------------
    # DataProvider Compatibility Methods
    # ------------------------------------------------------------------

    def get_daily_bars(
        self,
        symbol: str,
        start_date: str,
        end_date: str,
        *,
        adjustment_mode: str = "raw_with_adj_close",
    ) -> ProviderEnvelope[list[DailyBar]]:
        """Delegate US daily bars to client-side yfinance adapter (never OMDO resale)."""
        return self._market_provider.get_daily_bars(
            symbol,
            start_date,
            end_date,
            adjustment_mode=adjustment_mode,
        )

    def get_fundamentals(
        self,
        symbol: str,
        *,
        share_price: str | float | None = None,
        resolve_spot: bool = False,
    ) -> ProviderEnvelope[FundamentalsSnapshot]:
        """Query OMDO snapshot, optionally passing BYOK spot price for valuation multiples."""
        quote_time: str | None = None
        effective_price = share_price
        if effective_price is None and resolve_spot:
            spot_env = self._market_provider.get_spot_price(symbol)
            if spot_env.ok and spot_env.data is not None:
                effective_price = spot_env.data.price
                quote_time = spot_env.data.quote_time

        snap_env = self.get_company_snapshot(symbol, view="compact", share_price=effective_price)
        if snap_env.status != ProviderStatus.OK or snap_env.data is None:
            return ProviderEnvelope(
                status=snap_env.status,
                error=snap_env.error,
                source="omdo",
                fetched_at=snap_env.fetched_at,
            )

        snap = snap_env.data
        val = snap.valuation
        return ProviderEnvelope(
            status=ProviderStatus.OK,
            data=FundamentalsSnapshot(
                symbol=snap.symbol,
                market_cap=_as_float(val.market_cap_usd) if val else None,
                enterprise_value=_as_float(val.enterprise_value_usd) if val else None,
                pe_ttm=_as_float(val.pe_ttm) if val else None,
                ps_ttm=_as_float(val.ps_ttm) if val else None,
                p_fcf_ttm=_as_float(val.p_fcf_ttm) if val else None,
                ev_to_ebitda_ttm=_as_float(val.ev_to_ebitda_ttm) if val else None,
                ev_to_fcf_ttm=_as_float(val.ev_to_fcf_ttm) if val else None,
                fcf_yield=_as_float(val.fcf_yield or snap.ratios.get("fcf_yield")) if val else None,
                price_basis=val.price_basis if val else None,
                notes=list(val.notes) if val else list(snap.quality_alerts),
                quote_time=quote_time,
                fetched_at=snap_env.fetched_at,
            ),
            source="omdo",
            fetched_at=snap_env.fetched_at,
        )

    def get_sec_canonical_quarter(
        self,
        symbol: str,
        period_end: str | None = None,
    ) -> ProviderEnvelope[SecCanonicalQuarter]:
        """Resolve an OMDO verifiable quarterly SEC period into SecCanonicalQuarter."""
        clean = symbol.strip().upper()
        fin_env = self.get_financials(clean, period="quarterly", view="verifiable", limit=20)
        if fin_env.status != ProviderStatus.OK or fin_env.data is None:
            return ProviderEnvelope(
                status=fin_env.status,
                error=fin_env.error,
                source="omdo",
                fetched_at=fin_env.fetched_at,
            )

        periods = fin_env.data.periods
        chosen: OmdoPeriodRecord | None = None
        if period_end:
            target = str(period_end)[:10]
            chosen = next((p for p in periods if p.period_end[:10] == target), None)
            if chosen is None:
                return ProviderEnvelope(
                    status=ProviderStatus.MISSING,
                    error=f"period_end {target} not found in OMDO quarterly financials for {clean}",
                    source="omdo",
                    fetched_at=fin_env.fetched_at,
                )
        else:
            chosen = max(periods, key=lambda p: p.period_end)

        try:
            chosen_date = date.fromisoformat(chosen.period_end[:10])
        except ValueError:
            chosen_date = None

        prior: OmdoPeriodRecord | None = None
        if chosen_date is not None:
            for candidate in periods:
                try:
                    cand_date = date.fromisoformat(candidate.period_end[:10])
                except ValueError:
                    continue
                if 330 <= (chosen_date - cand_date).days <= 400:
                    prior = candidate
                    break

        bound_facts: dict[str, Any] = {}
        mapping = {
            "total_revenue_latest": (chosen, "revenue_usd"),
            "gross_profit_latest": (chosen, "gross_profit_usd"),
            "operating_income_latest": (chosen, "operating_income_usd"),
        }
        if prior is not None:
            mapping.update(
                {
                    "total_revenue_prev_year": (prior, "revenue_usd"),
                    "gross_profit_prev_year": (prior, "gross_profit_usd"),
                    "operating_income_prev_year": (prior, "operating_income_usd"),
                }
            )
        for slot, (rec, metric_key) in mapping.items():
            bf = _build_bound_fact(rec, metric_key)
            if bf is not None:
                bound_facts[slot] = bf

        form_clean = chosen.provenance.form.upper().replace("-", "")
        sec_record = SecCanonicalQuarter(
            symbol=fin_env.data.symbol or clean,
            report_date=chosen.period_end[:10],
            fiscal_period=f"FY{chosen.fiscal_year}{chosen.fiscal_period}",
            income_source=f"SEC_{form_clean}",
            income_accession=chosen.provenance.accession_number,
            income_source_url=chosen.provenance.sec_edgar_url,
            total_revenue_latest=_metric_value(chosen, "revenue_usd"),
            gross_profit_latest=_metric_value(chosen, "gross_profit_usd"),
            operating_income_latest=_metric_value(chosen, "operating_income_usd"),
            total_revenue_prev_year=_metric_value(prior, "revenue_usd") if prior else None,
            gross_profit_prev_year=_metric_value(prior, "gross_profit_usd") if prior else None,
            operating_income_prev_year=_metric_value(prior, "operating_income_usd") if prior else None,
            sec_evidence_json=json.dumps(
                {
                    "accession_number": chosen.provenance.accession_number,
                    "bound_facts": bound_facts,
                }
            ),
        )
        return ProviderEnvelope(
            status=ProviderStatus.OK,
            data=sec_record,
            source="omdo",
            fetched_at=fin_env.fetched_at,
        )

    def get_market_sessions(
        self,
        start_date: str,
        end_date: str,
        *,
        calendar: str = "XNYS",
    ) -> ProviderEnvelope[list[MarketSession]]:
        """Delegate XNYS session calendar to local deterministic stdlib generator."""
        return get_xnys_market_sessions(start_date, end_date, calendar=calendar)
