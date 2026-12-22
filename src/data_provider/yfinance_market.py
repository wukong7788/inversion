"""Client-side on-demand US market price & daily-bar adapter backed by yfinance.

Strictly isolated to client-side market quotes and OHLCV daily bars; never used
for SEC canonical financial actuals or bundled into server redistribution.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
import math
from typing import Any, Callable
from zoneinfo import ZoneInfo

from .protocol import DailyBar, ProviderEnvelope, ProviderStatus, SpotPriceSnapshot

NY_TZ = ZoneInfo("America/New_York")


def _finite_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    return parsed if math.isfinite(parsed) else None


def _format_bar_date(raw_idx: Any) -> str | None:
    if hasattr(raw_idx, "strftime"):
        return str(raw_idx.strftime("%Y-%m-%d"))
    text = str(raw_idx or "").strip()
    if len(text) >= 10:
        return text[:10]
    return None


def _format_iso_timestamp(raw_ts: Any, fallback_date: str | None = None) -> str | None:
    if isinstance(raw_ts, (int, float)) and not isinstance(raw_ts, bool) and math.isfinite(raw_ts):
        return datetime.fromtimestamp(float(raw_ts), tz=timezone.utc).isoformat()
    if isinstance(raw_ts, datetime):
        dt = raw_ts if raw_ts.tzinfo is not None else raw_ts.replace(tzinfo=NY_TZ)
        return dt.isoformat()
    if hasattr(raw_ts, "to_pydatetime"):
        py_dt = raw_ts.to_pydatetime()
        dt = py_dt if py_dt.tzinfo is not None else py_dt.replace(tzinfo=NY_TZ)
        return dt.isoformat()
    if fallback_date:
        try:
            d = date.fromisoformat(fallback_date)
            return datetime.combine(d, time(16, 0), tzinfo=NY_TZ).isoformat()
        except ValueError:
            return None
    return None


def _iter_history_rows(frame: Any) -> list[tuple[Any, dict[str, Any]]]:
    if frame is None:
        return []
    empty_attr = getattr(frame, "empty", None)
    if empty_attr is True:
        return []
    if isinstance(frame, list):
        return [(row.get("date"), row) for row in frame if isinstance(row, dict)]
    if hasattr(frame, "iterrows"):
        return [(idx, row.to_dict() if hasattr(row, "to_dict") else dict(row)) for idx, row in frame.iterrows()]
    return []


class YFinanceMarketProvider:
    """Thin client-side yfinance adapter for US daily bars and on-demand BYOK spot prices."""

    def __init__(
        self,
        *,
        ticker_factory: Callable[[str], Any] | None = None,
    ) -> None:
        self._ticker_factory = ticker_factory

    def _get_ticker(self, symbol: str) -> tuple[ProviderStatus, Any, str | None]:
        clean = symbol.strip().upper()
        if not clean:
            return ProviderStatus.PERMANENT_FAILURE, None, "symbol is required"
        if self._ticker_factory is not None:
            return ProviderStatus.OK, self._ticker_factory(clean), None
        try:
            import yfinance as yf  # type: ignore[import-not-found]
        except ImportError:
            return (
                ProviderStatus.PERMANENT_FAILURE,
                None,
                "yfinance is not installed; run `uv sync`",
            )
        return ProviderStatus.OK, yf.Ticker(clean), None

    def get_daily_bars(
        self,
        symbol: str,
        start_date: str,
        end_date: str,
        *,
        adjustment_mode: str = "raw_with_adj_close",
    ) -> ProviderEnvelope[list[DailyBar]]:
        del adjustment_mode
        try:
            start_d = date.fromisoformat(str(start_date)[:10])
            end_d = date.fromisoformat(str(end_date)[:10])
        except ValueError as exc:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                error=f"invalid daily bar date range: {exc}",
                source="yfinance",
            )
        if end_d < start_d:
            return ProviderEnvelope(status=ProviderStatus.EMPTY, data=[], source="yfinance")

        status, ticker, error = self._get_ticker(symbol)
        if status != ProviderStatus.OK or ticker is None:
            return ProviderEnvelope(status=status, error=error, source="yfinance")

        # yfinance history() treats `end` as exclusive, so advance by one day.
        end_exclusive = (end_d + timedelta(days=1)).isoformat()
        try:
            frame = ticker.history(
                start=start_d.isoformat(),
                end=end_exclusive,
                interval="1d",
                auto_adjust=False,
                actions=False,
            )
        except Exception as exc:
            return ProviderEnvelope(
                status=ProviderStatus.TRANSIENT_FAILURE,
                error=f"yfinance history fetch failed: {exc}",
                source="yfinance",
            )

        rows = _iter_history_rows(frame)
        bars: list[DailyBar] = []
        for idx, row in rows:
            bar_date = _format_bar_date(idx)
            if not bar_date or not (start_d.isoformat() <= bar_date <= end_d.isoformat()):
                continue
            close_val = _finite_float(row.get("Close") if "Close" in row else row.get("close"))
            adj_val = _finite_float(row.get("Adj Close") if "Adj Close" in row else row.get("adj_close"))
            if close_val is None or close_val <= 0:
                continue
            bars.append(
                DailyBar(
                    date=bar_date,
                    open=_finite_float(row.get("Open") if "Open" in row else row.get("open")),
                    high=_finite_float(row.get("High") if "High" in row else row.get("high")),
                    low=_finite_float(row.get("Low") if "Low" in row else row.get("low")),
                    close=close_val,
                    adj_close=adj_val,
                    volume=_finite_float(row.get("Volume") if "Volume" in row else row.get("volume")),
                    source_timestamp=_format_iso_timestamp(idx, fallback_date=bar_date),
                    qc_status="CLIENT_YFINANCE_EOD",
                )
            )

        if not bars:
            return ProviderEnvelope(status=ProviderStatus.EMPTY, data=[], source="yfinance")
        return ProviderEnvelope(status=ProviderStatus.OK, data=bars, source="yfinance")

    def get_spot_price(self, symbol: str) -> ProviderEnvelope[SpotPriceSnapshot]:
        """Resolve latest finite positive quote + observation timestamp via yfinance."""
        clean = symbol.strip().upper()
        status, ticker, error = self._get_ticker(clean)
        if status != ProviderStatus.OK or ticker is None:
            return ProviderEnvelope(status=status, error=error, source="yfinance")

        try:
            fast_info = getattr(ticker, "fast_info", None)
            price = None
            currency = None
            if fast_info is not None:
                price = _finite_float(
                    fast_info.get("lastPrice")
                    if isinstance(fast_info, dict)
                    else getattr(fast_info, "last_price", None)
                )
                currency = (
                    fast_info.get("currency")
                    if isinstance(fast_info, dict)
                    else getattr(fast_info, "currency", None)
                )
            info = getattr(ticker, "info", None)
            quote_time = None
            if isinstance(info, dict):
                if price is None or price <= 0:
                    price = _finite_float(info.get("regularMarketPrice") or info.get("currentPrice"))
                currency = currency or info.get("currency")
                quote_time = _format_iso_timestamp(info.get("regularMarketTime"))

            if price is not None and price > 0:
                if quote_time is None:
                    # Try latest 5d bar index strictly as observation date if fast_info lacked marketTime
                    hist = ticker.history(period="5d", interval="1d", auto_adjust=False)
                    rows = _iter_history_rows(hist)
                    if rows:
                        quote_time = _format_iso_timestamp(rows[-1][0], fallback_date=_format_bar_date(rows[-1][0]))
                return ProviderEnvelope(
                    status=ProviderStatus.OK,
                    data=SpotPriceSnapshot(
                        symbol=clean,
                        price=price,
                        currency=str(currency) if currency else None,
                        quote_time=quote_time,
                        source="yfinance",
                    ),
                    source="yfinance",
                )

            hist = ticker.history(period="5d", interval="1d", auto_adjust=False)
            rows = _iter_history_rows(hist)
        except Exception as exc:
            return ProviderEnvelope(
                status=ProviderStatus.TRANSIENT_FAILURE,
                error=f"yfinance spot price fetch failed: {exc}",
                source="yfinance",
            )

        for idx, row in reversed(rows):
            close_val = _finite_float(row.get("Close") if "Close" in row else row.get("close"))
            if close_val is not None and close_val > 0:
                bar_date = _format_bar_date(idx)
                return ProviderEnvelope(
                    status=ProviderStatus.OK,
                    data=SpotPriceSnapshot(
                        symbol=clean,
                        price=close_val,
                        currency=None,
                        quote_time=_format_iso_timestamp(idx, fallback_date=bar_date),
                        source="yfinance",
                    ),
                    source="yfinance",
                )

        return ProviderEnvelope(status=ProviderStatus.EMPTY, source="yfinance")
