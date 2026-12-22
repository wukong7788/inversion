"""Screener snapshot generator combining client-side daily bars with OMDO batch valuation.

Persists compact JSON to `<INVERSION_DATA_DIR>/screener/snapshot.json` for fast SSR
rendering in `/screener` using Open-Core `DataProvider` contracts only.
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile
from typing import Any
from zoneinfo import ZoneInfo

try:
    import fcntl
except ImportError:  # pragma: no cover - non-POSIX fallback
    fcntl = None  # type: ignore[assignment]

from src.core.config import DATA_DIR, ensure_data_dir
from src.data_provider import DailyBar, DataProvider, ProviderStatus, create_data_provider

NY_TZ = ZoneInfo("America/New_York")
_BAR_SYMBOL_RE = re.compile(r"^[A-Z0-9][A-Z0-9.-]{0,11}\Z")
_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}\Z")


def _finite_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    return parsed if math.isfinite(parsed) else None


def _finite_positive_float(value: Any) -> float | None:
    parsed = _finite_float(value)
    return parsed if parsed is not None and parsed > 0 else None


def _normalize_bar_dict(raw: Any) -> dict[str, Any] | None:
    """Normalize a DailyBar or cached bar dict; require valid ISO date and consistent OHLC."""
    if isinstance(raw, DailyBar):
        raw_date = raw.date
        raw_open = raw.open
        raw_high = raw.high
        raw_low = raw.low
        raw_close = raw.close
        raw_adj_close = raw.adj_close
        raw_volume = raw.volume
        raw_ts = raw.source_timestamp
        raw_qc = raw.qc_status
    elif isinstance(raw, dict):
        raw_date = raw.get("date")
        raw_open = raw.get("open")
        raw_high = raw.get("high")
        raw_low = raw.get("low")
        raw_close = raw.get("close")
        raw_adj_close = raw.get("adj_close")
        raw_volume = raw.get("volume")
        raw_ts = raw.get("source_timestamp")
        raw_qc = raw.get("qc_status")
    else:
        return None

    date_str = str(raw_date or "").strip()[:10]
    if not _ISO_DATE_RE.fullmatch(date_str):
        return None
    try:
        date.fromisoformat(date_str)
    except ValueError:
        return None

    open_px = _finite_positive_float(raw_open)
    high_px = _finite_positive_float(raw_high)
    low_px = _finite_positive_float(raw_low)
    close_px = _finite_positive_float(raw_close)
    if open_px is None or high_px is None or low_px is None or close_px is None:
        return None
    if low_px > min(open_px, close_px) or high_px < max(open_px, close_px):
        return None

    adj_close_px = _finite_positive_float(raw_adj_close)
    volume_val = _finite_float(raw_volume)
    if volume_val is not None and volume_val < 0:
        volume_val = None

    return {
        "date": date_str,
        "open": open_px,
        "high": high_px,
        "low": low_px,
        "close": close_px,
        "adj_close": adj_close_px,
        "volume": volume_val,
        "source_timestamp": raw_ts if isinstance(raw_ts, str) else None,
        "qc_status": raw_qc if isinstance(raw_qc, str) else None,
    }


def persist_daily_bars_cache(data_dir: Path, symbol: str, bars: list[DailyBar]) -> Path | None:
    """Merge valid OHLC daily bars into `<data_dir>/screener/bars/<SYMBOL>.json` atomically."""
    clean_sym = str(symbol or "").strip().upper()
    if not clean_sym or ".." in clean_sym or not _BAR_SYMBOL_RE.fullmatch(clean_sym):
        return None

    incoming: dict[str, dict[str, Any]] = {}
    for bar in bars:
        normalized = _normalize_bar_dict(bar)
        if normalized is not None:
            incoming[normalized["date"]] = normalized

    if not incoming:
        return None

    resolved_root = data_dir.resolve()
    screener_dir = data_dir / "screener"
    bars_dir = screener_dir / "bars"
    if screener_dir.is_symlink() or bars_dir.is_symlink():
        return None
    bars_dir.mkdir(parents=True, exist_ok=True)
    if screener_dir.is_symlink() or bars_dir.is_symlink():
        return None
    if not bars_dir.resolve().is_relative_to(resolved_root):
        return None

    target = bars_dir / f"{clean_sym}.json"
    if target.is_symlink() or target.resolve().parent != bars_dir.resolve():
        return None
    if target.exists() and not target.is_file():
        return None

    lock_path = bars_dir / f".{clean_sym}.lock"
    if lock_path.is_symlink() or lock_path.resolve().parent != bars_dir.resolve():
        return None
    if lock_path.exists() and not lock_path.is_file():
        return None

    with lock_path.open("a+", encoding="utf-8") as lock_fh:
        if fcntl is not None:
            fcntl.flock(lock_fh.fileno(), fcntl.LOCK_EX)
        try:
            merged: dict[str, dict[str, Any]] = {}
            if target.exists():
                if target.is_symlink() or not target.is_file():
                    return None
                try:
                    raw_existing = json.loads(target.read_text(encoding="utf-8"))
                    existing_rows = (
                        raw_existing.get("bars")
                        if isinstance(raw_existing, dict)
                        else raw_existing
                    )
                    if isinstance(existing_rows, list):
                        for row in existing_rows:
                            normalized = _normalize_bar_dict(row)
                            if normalized is not None:
                                merged[normalized["date"]] = normalized
                except (FileNotFoundError, json.JSONDecodeError):
                    merged = {}
                except OSError:
                    return None

            merged.update(incoming)
            sorted_bars = [merged[d] for d in sorted(merged.keys())]
            return _atomic_write_json(target, {"symbol": clean_sym, "bars": sorted_bars})
        finally:
            if fcntl is not None:
                fcntl.flock(lock_fh.fileno(), fcntl.LOCK_UN)


def _ratio_to_pct(value: Any) -> float | None:
    """Convert OMDO decimal ratio (e.g. '0.4621') to percentage (46.21) cleanly."""
    parsed = _finite_float(value)
    if parsed is None:
        return None
    return round(parsed * 100.0, 2)


def _compute_wilder_rsi(closes: list[float], period: int = 14) -> float | None:
    if len(closes) < period + 1:
        return None
    deltas = [closes[i] - closes[i - 1] for i in range(1, len(closes))]
    gains = [max(0.0, d) for d in deltas]
    losses = [max(0.0, -d) for d in deltas]

    avg_gain = sum(gains[:period]) / float(period)
    avg_loss = sum(losses[:period]) / float(period)
    for idx in range(period, len(deltas)):
        avg_gain = ((avg_gain * (period - 1)) + gains[idx]) / float(period)
        avg_loss = ((avg_loss * (period - 1)) + losses[idx]) / float(period)

    if avg_loss == 0.0:
        return 100.0 if avg_gain > 0.0 else 50.0
    rs = avg_gain / avg_loss
    rsi = 100.0 - (100.0 / (1.0 + rs))
    return round(rsi, 2) if math.isfinite(rsi) else None


def compute_price_indicators(bars: list[DailyBar]) -> dict[str, Any]:
    """Compute finite price return, Wilder RSI(14), drawdown, and 3Y drawdown depth percentile."""
    usable: list[tuple[str, float, float]] = []
    for bar in sorted(bars, key=lambda b: b.date):
        close = _finite_float(bar.close)
        if close is None or close <= 0:
            continue
        high = _finite_float(bar.high)
        peak_px = high if (high is not None and high >= close) else close
        usable.append((bar.date[:10], close, peak_px))

    if not usable:
        return {
            "price": None,
            "price_date": None,
            "chg_1d_pct": None,
            "chg_1m_pct": None,
            "chg_ytd_pct": None,
            "rsi_14": None,
            "drawdown_pct": None,
            "drawdown_3y_pctile": None,
        }

    latest_date, latest_close, _ = usable[-1]
    closes = [item[1] for item in usable]

    chg_1d: float | None = None
    if len(closes) >= 2 and closes[-2] > 0:
        chg_1d = round((latest_close / closes[-2] - 1.0) * 100.0, 2)

    chg_1m: float | None = None
    if len(closes) >= 22 and closes[-22] > 0:
        chg_1m = round((latest_close / closes[-22] - 1.0) * 100.0, 2)

    latest_year = latest_date[:4]
    prior_year_closes = [c for d_str, c, _ in usable if d_str[:4] < latest_year]
    chg_ytd: float | None = None
    if prior_year_closes and prior_year_closes[-1] > 0:
        chg_ytd = round((latest_close / prior_year_closes[-1] - 1.0) * 100.0, 2)

    rsi_14 = _compute_wilder_rsi(closes, 14)

    running_peak = 0.0
    dd_depths: list[float] = []
    for _, close, peak_px in usable:
        if peak_px > running_peak:
            running_peak = peak_px
        if running_peak > 0:
            dd_depths.append(max(0.0, (running_peak - close) / running_peak))
    current_dd = round(-dd_depths[-1] * 100.0, 2) if dd_depths else None
    if current_dd == 0.0:
        current_dd = 0.0
    dd_pctile: float | None = None
    if dd_depths and current_dd is not None:
        # Empirical CDF of non-negative drawdown depth over trailing 750 trading days (~3Y):
        # 0% = at peak (zero drawdown), 100% = deepest drawdown in the trailing 3Y window.
        window_depths = dd_depths[-750:]
        current_depth = window_depths[-1]
        if current_depth == 0.0:
            dd_pctile = 0.0
        else:
            shallower_or_equal = sum(1 for d in window_depths if d <= current_depth)
            dd_pctile = round((shallower_or_equal / float(len(window_depths))) * 100.0, 1)

    return {
        "price": round(latest_close, 4),
        "price_date": latest_date,
        "chg_1d_pct": chg_1d,
        "chg_1m_pct": chg_1m,
        "chg_ytd_pct": chg_ytd,
        "rsi_14": rsi_14,
        "drawdown_pct": current_dd,
        "drawdown_3y_pctile": dd_pctile,
    }


DEFAULT_WATCHLIST_GROUPS: tuple[dict[str, Any], ...] = (
    {"name": "Mag 7", "symbols": ["AAPL", "MSFT", "NVDA", "GOOGL", "AMZN", "META", "TSLA"]},
    {"name": "AI & Cloud", "symbols": ["PLTR", "CRM", "NOW", "CRWD", "SNOW", "NET", "MDB"]},
    {"name": "Semiconductors", "symbols": ["TSM", "AVGO", "AMD", "ASML", "SMH"]},
    {"name": "Core ETFs", "symbols": ["SPY", "QQQ", "IWM", "GLD", "TLT"]},
)


def load_all_screener_symbols(data_dir: Path) -> list[str]:
    """Collect deduplicated symbols from `<data_dir>/starred.json` and `<data_dir>/watchlist.json`.

    Falls back to `DEFAULT_WATCHLIST_GROUPS` when `watchlist.json` does not exist yet or
    lacks a valid `groups` list, matching `watchlist.server.ts` defaults.
    """
    collected: list[str] = []
    starred_path = data_dir / "starred.json"
    if starred_path.is_file():
        try:
            raw = json.loads(starred_path.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                collected.extend(str(s).strip().upper() for s in raw if str(s).strip())
        except (OSError, json.JSONDecodeError):
            pass

    groups: list[dict[str, Any]] | None = None
    watchlist_path = data_dir / "watchlist.json"
    if watchlist_path.is_file():
        try:
            raw = json.loads(watchlist_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict) and isinstance(raw.get("groups"), list):
                groups = [g for g in raw["groups"] if isinstance(g, dict)]
        except (OSError, json.JSONDecodeError):
            groups = None

    effective_groups = groups if groups is not None else list(DEFAULT_WATCHLIST_GROUPS)
    for group in effective_groups:
        raw_syms = group.get("symbols")
        if isinstance(raw_syms, list):
            collected.extend(str(s).strip().upper() for s in raw_syms if str(s).strip())

    return list(dict.fromkeys(collected))


def _load_existing_snapshot_items(output_path: Path) -> dict[str, dict[str, Any]]:
    """Load existing cached Screener rows so partial refreshes preserve untouched symbols."""
    if not output_path.is_file():
        return {}
    try:
        raw = json.loads(output_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    if not isinstance(raw, dict):
        return {}
    items = raw.get("items")
    if not isinstance(items, dict):
        return {}
    preserved: dict[str, dict[str, Any]] = {}
    for key, val in items.items():
        if isinstance(key, str) and isinstance(val, dict):
            clean_key = key.strip().upper()
            if clean_key:
                preserved[clean_key] = dict(val)
    return preserved


def _compute_revenue_yoy_pct(latest_quarters: list[Any]) -> float | None:
    if not latest_quarters:
        return None
    ordered = sorted(latest_quarters, key=lambda q: q.period_end, reverse=True)
    cur = ordered[0]
    try:
        cur_date = date.fromisoformat(cur.period_end[:10])
    except ValueError:
        return None

    prior = None
    for cand in ordered[1:]:
        try:
            cand_date = date.fromisoformat(cand.period_end[:10])
        except ValueError:
            continue
        if 330 <= (cur_date - cand_date).days <= 400:
            prior = cand
            break
    if prior is None:
        return None

    def _rev(rec: Any) -> Decimal | None:
        raw = None
        if rec.values and "revenue_usd" in rec.values:
            raw = rec.values["revenue_usd"]
        elif rec.metrics and "revenue_usd" in rec.metrics:
            raw = rec.metrics["revenue_usd"].value
        if raw is None:
            return None
        try:
            d = Decimal(str(raw))
        except InvalidOperation:
            return None
        return d if d.is_finite() else None

    cur_rev = _rev(cur)
    prior_rev = _rev(prior)
    if cur_rev is None or prior_rev is None or prior_rev <= 0:
        return None
    return round(float((cur_rev / prior_rev - 1) * 100), 2)


def _atomic_write_json(target: Path, payload: dict[str, Any]) -> Path:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=str(target.parent),
            prefix=f".{target.name}.",
            suffix=".tmp",
            delete=False,
        ) as fh:
            tmp_path = fh.name
            json.dump(payload, fh, ensure_ascii=False, indent=2, allow_nan=False)
            fh.write("\n")
        os.replace(tmp_path, target)
        return target
    except Exception:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        raise


def build_screener_snapshot(
    symbols: list[str] | None = None,
    *,
    data_dir: Path | None = None,
    provider: DataProvider | None = None,
    fixture_dir: Path | None = None,
    as_of_date: date | None = None,
) -> dict[str, Any]:
    """Refresh Screener indicators & OMDO BYOK valuations and cache to JSON."""
    resolved_dir = ensure_data_dir(data_dir)
    active_provider = provider or create_data_provider(fixture_dir=fixture_dir)
    ny_today = as_of_date or datetime.now(NY_TZ).date()
    start_date = (ny_today - timedelta(days=365 * 3 + 30)).isoformat()
    end_date = ny_today.isoformat()

    raw_symbols = symbols if symbols is not None else load_all_screener_symbols(resolved_dir)
    target_symbols = list(dict.fromkeys(str(s).strip().upper() for s in raw_symbols if str(s).strip()))

    def _fetch_one(sym: str) -> tuple[str, Any, dict[str, Any]]:
        bars_env = active_provider.get_daily_bars(sym, start_date, end_date)
        indicators = (
            compute_price_indicators(bars_env.data)
            if bars_env.ok and bars_env.data
            else compute_price_indicators([])
        )
        return sym, bars_env, indicators

    fetched_bars: list[tuple[str, Any, dict[str, Any]]]
    if len(target_symbols) > 1:
        with ThreadPoolExecutor(max_workers=min(6, len(target_symbols))) as pool:
            fetched_bars = list(pool.map(_fetch_one, target_symbols))
    else:
        fetched_bars = [_fetch_one(sym) for sym in target_symbols]

    rows: dict[str, dict[str, Any]] = {}
    prices_for_omdo: dict[str, str] = {}
    latest_price_date: str | None = None
    failed_price_count = 0
    first_price_error: str | None = None
    bars_persisted_count = 0

    for sym, bars_env, indicators in fetched_bars:
        if bars_env.ok and bars_env.data:
            if persist_daily_bars_cache(resolved_dir, sym, bars_env.data) is not None:
                bars_persisted_count += 1
        p_date = indicators["price_date"]
        if p_date and (latest_price_date is None or p_date > latest_price_date):
            latest_price_date = p_date
        if indicators["price"] is not None:
            prices_for_omdo[sym] = str(indicators["price"])
        elif bars_env.status in {ProviderStatus.PERMANENT_FAILURE, ProviderStatus.TRANSIENT_FAILURE}:
            failed_price_count += 1
            if first_price_error is None and bars_env.error:
                first_price_error = bars_env.error

        rows[sym] = {
            "symbol": sym,
            **indicators,
            "price_status": bars_env.status.value,
            "price_error": bars_env.error,
            "market_cap_usd": None,
            "enterprise_value_usd": None,
            "valuation_basis": None,
            "ratios_basis": None,
            "pe_ttm": None,
            "ps_ttm": None,
            "p_fcf_ttm": None,
            "fcf_yield_pct": None,
            "pe_fy": None,
            "ps_fy": None,
            "p_fcf_fy": None,
            "fcf_yield_fy_pct": None,
            "gross_margin_pct": None,
            "operating_margin_pct": None,
            "revenue_yoy_pct": None,
            "eps_yoy_pct": None,
            "net_income_yoy_pct": None,
            "yoy_basis": None,
            "eps_yoy_basis": None,
            "ttm_complete_4q": None,
            "latest_fiscal_period": None,
            "latest_period_end": None,
            "omdo_status": "NOT_QUERIED",
            "omdo_error": None,
        }

    omdo_batch_error: str | None = None
    if target_symbols and hasattr(active_provider, "batch_snapshots"):
        batch_env = active_provider.batch_snapshots(
            target_symbols,
            view="compact",
            prices=prices_for_omdo or None,
        )
        omdo_batch_error = batch_env.error
        if batch_env.data is not None:
            for snap in batch_env.data.snapshots:
                entry = rows.get(snap.symbol.upper())
                if not entry:
                    continue
                val = snap.valuation
                latest_q = (
                    sorted(snap.latest_quarters, key=lambda q: q.period_end, reverse=True)[0]
                    if snap.latest_quarters
                    else None
                )
                ratio_yoy = _ratio_to_pct(
                    snap.ratios.get("revenue_yoy")
                    if snap.ratios.get("revenue_yoy") is not None
                    else snap.ratios.get("revenue_growth_yoy")
                )
                latest_period_label = (
                    f"FY{latest_q.fiscal_year}{latest_q.fiscal_period}"
                    if latest_q
                    else (f"FY{snap.latest_annual.fiscal_year}" if snap.latest_annual else None)
                )
                latest_period_end = (
                    latest_q.period_end[:10]
                    if latest_q
                    else (snap.latest_annual.period_end[:10] if snap.latest_annual else None)
                )
                entry.update(
                    {
                        "market_cap_usd": _finite_float(val.market_cap_usd) if val else None,
                        "enterprise_value_usd": _finite_float(val.enterprise_value_usd) if val else None,
                        "valuation_basis": val.valuation_basis if val else None,
                        "ratios_basis": snap.ratios.get("basis"),
                        "pe_ttm": _finite_float(val.pe_ttm) if val else None,
                        "ps_ttm": _finite_float(val.ps_ttm) if val else None,
                        "p_fcf_ttm": _finite_float(val.p_fcf_ttm) if val else None,
                        "fcf_yield_pct": _ratio_to_pct(
                            val.fcf_yield if (val and val.fcf_yield is not None) else snap.ratios.get("fcf_yield")
                        ),
                        "pe_fy": _finite_float(val.pe_fy) if val else None,
                        "ps_fy": _finite_float(val.ps_fy) if val else None,
                        "p_fcf_fy": _finite_float(val.p_fcf_fy) if val else None,
                        "fcf_yield_fy_pct": _ratio_to_pct(val.fcf_yield_fy) if val else None,
                        "gross_margin_pct": _ratio_to_pct(snap.ratios.get("gross_margin")),
                        "operating_margin_pct": _ratio_to_pct(snap.ratios.get("operating_margin")),
                        "revenue_yoy_pct": (
                            ratio_yoy
                            if ratio_yoy is not None
                            else _compute_revenue_yoy_pct(snap.latest_quarters)
                        ),
                        "eps_yoy_pct": _ratio_to_pct(snap.ratios.get("eps_diluted_yoy")),
                        "net_income_yoy_pct": _ratio_to_pct(snap.ratios.get("net_income_yoy")),
                        "yoy_basis": snap.ratios.get("yoy_basis"),
                        "eps_yoy_basis": snap.ratios.get("eps_yoy_basis"),
                        "ttm_complete_4q": bool(snap.ttm.complete_4q),
                        "latest_fiscal_period": latest_period_label,
                        "latest_period_end": latest_period_end,
                        "omdo_status": ProviderStatus.OK.value,
                        "omdo_error": None,
                    }
                )
            for sym in batch_env.data.unresolved_symbols:
                clean_sym = sym.upper()
                entry = rows.get(clean_sym)
                if entry and entry["omdo_status"] == "NOT_QUERIED":
                    chunk_status = batch_env.data.failed_symbols.get(clean_sym)
                    entry["omdo_status"] = (
                        chunk_status
                        if chunk_status
                        else (batch_env.status.value if not batch_env.ok else ProviderStatus.MISSING.value)
                    )
                    entry["omdo_error"] = batch_env.error or "Symbol unresolved in OMDO"
        else:
            for sym in target_symbols:
                rows[sym]["omdo_status"] = batch_env.status.value
                rows[sym]["omdo_error"] = batch_env.error
    elif target_symbols:
        for sym in target_symbols:
            fund_env = active_provider.get_fundamentals(sym)
            if fund_env.ok and fund_env.data is not None:
                snap_f = fund_env.data
                rows[sym].update(
                    {
                        "market_cap_usd": _finite_float(snap_f.market_cap),
                        "enterprise_value_usd": _finite_float(snap_f.enterprise_value),
                        "pe_ttm": _finite_float(snap_f.pe_ttm),
                        "ps_ttm": _finite_float(snap_f.ps_ttm),
                        "p_fcf_ttm": _finite_float(snap_f.p_fcf_ttm),
                        "fcf_yield_pct": _ratio_to_pct(snap_f.fcf_yield),
                        "omdo_status": ProviderStatus.OK.value,
                    }
                )
            else:
                rows[sym]["omdo_status"] = fund_env.status.value
                rows[sym]["omdo_error"] = fund_env.error

    price_error_summary: str | None = None
    if failed_price_count > 0:
        detail_suffix = f": {first_price_error}" if first_price_error else ""
        price_error_summary = (
            f"{failed_price_count}/{len(target_symbols)} symbols failed price fetch{detail_suffix}"
        )

    output_path = resolved_dir / "screener" / "snapshot.json"
    if symbols is not None:
        existing_items = _load_existing_snapshot_items(output_path)
        merged_items = {**existing_items, **rows}
    else:
        merged_items = rows

    final_priced_count = sum(
        1 for item in merged_items.values() if isinstance(item, dict) and item.get("price") is not None
    )
    final_latest_price_date = latest_price_date
    for item in merged_items.values():
        p_date = item.get("price_date") if isinstance(item, dict) else None
        if isinstance(p_date, str) and p_date:
            if final_latest_price_date is None or p_date > final_latest_price_date:
                final_latest_price_date = p_date

    requested_priced_count = sum(
        1 for item in rows.values() if isinstance(item, dict) and item.get("price") is not None
    )
    requested_price_statuses = {
        sym: rows[sym]["price_status"] for sym in target_symbols if sym in rows
    }

    payload: dict[str, Any] = {
        "schema_version": "screener-snapshot/v1",
        "latest_price_date": final_latest_price_date,
        "generated_at": datetime.now(NY_TZ).isoformat(timespec="seconds"),
        "symbol_count": len(merged_items),
        "priced_count": final_priced_count,
        "requested_symbol_count": len(target_symbols),
        "requested_priced_count": requested_priced_count,
        "requested_latest_price_date": latest_price_date,
        "bars_persisted_count": bars_persisted_count,
        "requested_price_statuses": requested_price_statuses,
        "price_error": price_error_summary,
        "omdo_error": omdo_batch_error,
        "items": merged_items,
    }
    _atomic_write_json(output_path, payload)
    return {"output_path": str(output_path), **payload}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Refresh Inversion Screener snapshot JSON")
    parser.add_argument("--symbols", default="", help="Comma-separated ticker list (defaults to starred + watchlist)")
    parser.add_argument("--data-dir", default=None, help="Override INVERSION_DATA_DIR")
    parser.add_argument("--fixture-dir", default=None, help="Optional offline FixtureProvider directory")
    args = parser.parse_args(argv)

    target_dir = Path(args.data_dir).expanduser().resolve() if args.data_dir else DATA_DIR
    symbols = [s.strip().upper() for s in args.symbols.split(",") if s.strip()] if args.symbols.strip() else None
    fixture = Path(args.fixture_dir).expanduser().resolve() if args.fixture_dir else None

    result = build_screener_snapshot(symbols, data_dir=target_dir, fixture_dir=fixture)
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
