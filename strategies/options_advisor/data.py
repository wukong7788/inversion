"""Bounded read-only daily bar and fixture loading via DataProvider."""
from __future__ import annotations

import json
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from src.data_provider import DataProvider, ProviderStatus, create_data_provider
from .models import InputError


def load_fixture(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise InputError("fixture must be readable JSON") from None
    if not isinstance(value, dict):
        raise InputError("fixture must be an object")
    if isinstance(value.get("normalized_input"), dict):
        value = value["normalized_input"]
    else:
        value["data_mode"] = "DEMO"
    return value


def local_daily(data_dir: Path, symbol: str) -> list[dict[str, Any]]:
    path = data_dir / "research" / "daily_bars" / f"{symbol.upper()}.json"
    if not path.is_file():
        return []
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return []
    rows = payload.get("bars", payload) if isinstance(payload, dict) else payload
    return [row for row in rows if isinstance(row, dict)] if isinstance(rows, list) else []


def _expiry(value: Any) -> str | None:
    try:
        if isinstance(value, str) and len(value) >= 10 and value[4] == "-":
            return date.fromisoformat(value[:10]).isoformat()
        number = int(value)
        if 10_000_000 <= number <= 99_999_999:
            return datetime.strptime(str(number), "%Y%m%d").date().isoformat()
        return (
            datetime.fromtimestamp(
                number / 1000 if number > 10_000_000_000 else number, timezone.utc
            )
            .astimezone(ZoneInfo("America/New_York"))
            .date()
            .isoformat()
        )
    except (TypeError, ValueError, OSError, OverflowError):
        return None


def live_snapshot(
    context: dict[str, Any],
    data_dir: Path,
    props_path: str | None = None,
    quote_client: Any = None,
    quote_market: str | None = None,
    telemetry: dict[str, Any] | None = None,
    provider: DataProvider | None = None,
) -> dict[str, Any]:
    """Assemble a bounded SNAPSHOT context using DataProvider without legacy ETL."""
    del props_path, quote_client, quote_market
    from .engine import _bars, _completed_date

    symbol = context["symbol"]
    analysis_at = datetime.fromisoformat(context["analysis_at"].replace("Z", "+00:00"))
    active_provider = provider or create_data_provider()
    completed = _completed_date(analysis_at, provider=active_provider)
    timings: list[dict[str, Any]] = []
    warnings: list[str] = []

    def timed(step: str, source: str, function: Any) -> Any:
        started = time.monotonic()
        status = "success"
        try:
            return function()
        except Exception:
            status = "failed"
            raise
        finally:
            timings.append(
                {
                    "step": step,
                    "source": source,
                    "status": status,
                    "elapsed_seconds": round(time.monotonic() - started, 6),
                }
            )

    daily = timed(
        "daily_local",
        str(data_dir / "research" / "daily_bars" / f"{symbol}.json"),
        lambda: local_daily(data_dir, symbol),
    )
    usable = _bars(daily, completed)
    if len(usable) >= 65 and usable[-1]["date"] >= completed:
        if telemetry is not None:
            telemetry["local_daily_hits"] = telemetry.get("local_daily_hits", 0) + 1
    else:
        def fetch_daily() -> list[dict[str, Any]]:
            if telemetry is not None:
                telemetry["remote_daily_fetches"] = telemetry.get("remote_daily_fetches", 0) + 1
            envelope = active_provider.get_daily_bars(
                symbol,
                (completed - timedelta(days=160)).isoformat(),
                completed.isoformat(),
                adjustment_mode="raw_with_adj_close",
            )
            if envelope.status != ProviderStatus.OK or not envelope.data:
                raise InputError(
                    f"omdo daily response {envelope.status.value} for {symbol}: {envelope.error or 'empty'}"
                )
            return [bar.model_dump() for bar in envelope.data]

        try:
            daily = timed("daily_refresh", "omdo daily raw OHLC with adj_close", fetch_daily)
        except Exception as exc:
            warnings.append(f"OMDO_DAILY_UNAVAILABLE: {exc}")

    usable = _bars(daily, completed)
    daily = [
        row
        for row in daily
        if _expiry(str(row.get("date", ""))) and date.fromisoformat(str(row["date"])[:10]) <= completed
    ]

    if not usable:
        raise InputError("underlying and completed daily close unavailable")
    underlying = {
        "price": str(usable[-1]["close"]),
        "quote_asof": None,
        "source_asof": usable[-1]["date"].isoformat(),
        "source": "omdo/local completed raw close",
    }
    warnings.append("UNDERLYING_USING_COMPLETED_RAW_CLOSE")
    warnings.append("OPTION_CHAIN_REQUIRES_MOOMOO_OR_IBKR_MCP")

    events = dict(context.get("events") or {})
    contracts = list(context.get("contracts") or [])
    return {
        **context,
        "events": events,
        "data_mode": "SNAPSHOT",
        "daily_bars": daily,
        "underlying": underlying,
        "contracts": contracts,
        "source": "omdo daily bars",
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "timings": timings,
        "data_warnings": warnings,
    }
