"""Deterministic offline FixtureProvider for CI and local testing."""

from __future__ import annotations

import json
from pathlib import Path
import re
from typing import Any

from pydantic import ValidationError

from .protocol import (
    DailyBar,
    FundamentalsSnapshot,
    MarketSession,
    ProviderEnvelope,
    ProviderStatus,
    SecCanonicalQuarter,
)


_SAFE_SEGMENT_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,31}\Z")


def _safe_segment(raw: str, label: str) -> str | None:
    clean = str(raw or "").strip()
    if not clean or ".." in clean or not _SAFE_SEGMENT_RE.fullmatch(clean):
        return None
    return clean


class FixtureProvider:
    """Offline DataProvider backed by sanitized JSON files under fixture_dir."""

    def __init__(self, fixture_dir: str | Path) -> None:
        self.fixture_dir = Path(fixture_dir).expanduser().resolve()

    def _read_json(self, rel_path: str) -> tuple[ProviderStatus, Any, str | None]:
        path = (self.fixture_dir / rel_path).resolve()
        if path != self.fixture_dir and self.fixture_dir not in path.parents:
            return ProviderStatus.PERMANENT_FAILURE, None, f"unsafe fixture path: {rel_path}"
        if not path.is_file():
            return ProviderStatus.MISSING, None, f"fixture missing: {rel_path}"
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            return ProviderStatus.PERMANENT_FAILURE, None, f"invalid fixture JSON ({rel_path}): {exc}"
        return ProviderStatus.OK, payload, None

    def get_daily_bars(
        self,
        symbol: str,
        start_date: str,
        end_date: str,
        *,
        adjustment_mode: str = "raw_with_adj_close",
    ) -> ProviderEnvelope[list[DailyBar]]:
        del adjustment_mode
        clean = _safe_segment(symbol.upper(), "symbol")
        if clean is None:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"invalid symbol: {symbol!r}",
                source="fixture",
            )
        status, payload, error = self._read_json(f"daily_bars/{clean}.json")
        if status != ProviderStatus.OK:
            return ProviderEnvelope(status=status, error=error, source="fixture")
        raw_rows = payload.get("bars") if isinstance(payload, dict) and "bars" in payload else payload
        if not isinstance(raw_rows, list):
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error="daily_bars fixture must contain a list",
                source="fixture",
            )
        try:
            bars = [
                DailyBar.model_validate(row)
                for row in raw_rows
                if isinstance(row, dict) and start_date <= str(row.get("date", ""))[:10] <= end_date
            ]
        except ValidationError as exc:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"invalid daily_bars fixture schema: {exc}",
                source="fixture",
            )
        if not bars:
            return ProviderEnvelope(status=ProviderStatus.EMPTY, data=[], source="fixture")
        return ProviderEnvelope(status=ProviderStatus.OK, data=bars, source="fixture")

    def get_fundamentals(self, symbol: str) -> ProviderEnvelope[FundamentalsSnapshot]:
        clean = _safe_segment(symbol.upper(), "symbol")
        if clean is None:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"invalid symbol: {symbol!r}",
                source="fixture",
            )
        status, payload, error = self._read_json(f"fundamentals/{clean}.json")
        if status != ProviderStatus.OK:
            return ProviderEnvelope(status=status, error=error, source="fixture")
        if not isinstance(payload, dict):
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error="fundamentals fixture must be an object",
                source="fixture",
            )
        if not payload:
            return ProviderEnvelope(status=ProviderStatus.EMPTY, source="fixture")
        try:
            snapshot = FundamentalsSnapshot.model_validate(payload)
        except ValidationError as exc:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"invalid fundamentals fixture schema: {exc}",
                source="fixture",
            )
        return ProviderEnvelope(
            status=ProviderStatus.OK,
            data=snapshot,
            source="fixture",
        )

    def get_sec_canonical_quarter(
        self,
        symbol: str,
        period_end: str | None = None,
    ) -> ProviderEnvelope[SecCanonicalQuarter]:
        clean = _safe_segment(symbol.upper(), "symbol")
        if clean is None:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"invalid symbol: {symbol!r}",
                source="fixture",
            )
        status, payload, error = self._read_json(f"sec_quarters/{clean}.json")
        if status != ProviderStatus.OK:
            return ProviderEnvelope(status=status, error=error, source="fixture")

        records: list[dict[str, Any]]
        if isinstance(payload, list):
            records = [item for item in payload if isinstance(item, dict)]
        elif isinstance(payload, dict) and isinstance(payload.get("quarters"), list):
            records = [item for item in payload["quarters"] if isinstance(item, dict)]
        elif isinstance(payload, dict):
            records = [payload]
        else:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error="sec_quarters fixture has unsupported shape",
                source="fixture",
            )

        if not records:
            return ProviderEnvelope(status=ProviderStatus.EMPTY, source="fixture")

        chosen: dict[str, Any] | None = None
        if period_end:
            for row in records:
                if str(row.get("report_date", ""))[:10] == str(period_end)[:10]:
                    chosen = row
                    break
            if chosen is None:
                return ProviderEnvelope(
                    status=ProviderStatus.MISSING,
                    error=f"period_end {period_end} not found for {clean}",
                    source="fixture",
                )
        else:
            chosen = sorted(records, key=lambda r: str(r.get("report_date", "")), reverse=True)[0]

        if chosen.get("status") == "UNSUPPORTED_FORM":
            return ProviderEnvelope(
                status=ProviderStatus.UNSUPPORTED_FORM,
                error=str(chosen.get("unsupported_form_reason") or chosen.get("reason") or "unsupported SEC filing form"),
                source="fixture",
            )
        try:
            quarter = SecCanonicalQuarter.model_validate(chosen)
        except ValidationError as exc:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"invalid sec_quarters fixture schema: {exc}",
                source="fixture",
            )
        return ProviderEnvelope(
            status=ProviderStatus.OK,
            data=quarter,
            source="fixture",
        )

    def get_market_sessions(
        self,
        start_date: str,
        end_date: str,
        *,
        calendar: str = "XNYS",
    ) -> ProviderEnvelope[list[MarketSession]]:
        clean_cal = _safe_segment(calendar.lower(), "calendar")
        if clean_cal is None:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"invalid calendar: {calendar!r}",
                source="fixture",
            )
        status, payload, error = self._read_json(f"calendars/{clean_cal}_sessions.json")
        if status != ProviderStatus.OK:
            return ProviderEnvelope(status=status, error=error, source="fixture")
        raw_rows = payload.get("sessions") if isinstance(payload, dict) and "sessions" in payload else payload
        if not isinstance(raw_rows, list):
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error="sessions fixture must contain a list",
                source="fixture",
            )
        try:
            sessions = [
                MarketSession.model_validate(row)
                for row in raw_rows
                if isinstance(row, dict) and start_date <= str(row.get("session_date", ""))[:10] <= end_date
            ]
        except ValidationError as exc:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"invalid market_sessions fixture schema: {exc}",
                source="fixture",
            )
        if not sessions:
            return ProviderEnvelope(status=ProviderStatus.EMPTY, data=[], source="fixture")
        return ProviderEnvelope(status=ProviderStatus.OK, data=sessions, source="fixture")
