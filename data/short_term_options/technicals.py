"""Pure OHLCV technical indicators for short-term options evaluation."""

from __future__ import annotations

import math
from datetime import date
from typing import Any

from .moomoo_client import _parse_date_prefix, _round_opt, _to_float


def _compute_ema_series(values: list[float], period: int) -> float | None:
    if period <= 0 or len(values) < period:
        return None
    seed = sum(values[:period]) / float(period)
    alpha = 2.0 / float(period + 1)
    ema = seed
    for price in values[period:]:
        ema = alpha * price + (1.0 - alpha) * ema
    return ema if math.isfinite(ema) else None


def _compute_wilder_rsi(closes: list[float], period: int = 14) -> float | None:
    if period <= 0 or len(closes) < period + 1:
        return None
    deltas = [closes[i] - closes[i - 1] for i in range(1, len(closes))]
    avg_gain = sum(max(d, 0.0) for d in deltas[:period]) / float(period)
    avg_loss = sum(max(-d, 0.0) for d in deltas[:period]) / float(period)
    for d in deltas[period:]:
        gain = max(d, 0.0)
        loss = max(-d, 0.0)
        avg_gain = (avg_gain * float(period - 1) + gain) / float(period)
        avg_loss = (avg_loss * float(period - 1) + loss) / float(period)
    if avg_loss == 0.0:
        return 50.0 if avg_gain == 0.0 else 100.0
    rs = avg_gain / avg_loss
    rsi = 100.0 - (100.0 / (1.0 + rs))
    return rsi if math.isfinite(rsi) else None


def _compute_wilder_atr(bars: list[dict[str, float | None]], period: int = 14) -> float | None:
    if period <= 0 or len(bars) < period:
        return None
    trs: list[float] = []
    for i, bar in enumerate(bars):
        high = bar["high"]
        low = bar["low"]
        if high is None or low is None:
            return None
        if i == 0:
            prev_close = bar["last_close"]
        else:
            prev_close = bars[i - 1]["close"]
        if prev_close is not None and prev_close > 0.0:
            tr = max(high - low, abs(high - prev_close), abs(low - prev_close))
        else:
            tr = high - low
        if not math.isfinite(tr) or tr < 0.0:
            return None
        trs.append(tr)
    atr = sum(trs[:period]) / float(period)
    for tr in trs[period:]:
        atr = (atr * float(period - 1) + tr) / float(period)
    return atr if math.isfinite(atr) else None


def _compute_realized_vol_pct(closes: list[float], window: int) -> float | None:
    """Compute annualized close-to-close log-return volatility (%) over trailing `window` returns."""
    if window < 2 or len(closes) < window + 1:
        return None
    tail = closes[-(window + 1) :]
    if any((not math.isfinite(c) or c <= 0.0) for c in tail):
        return None
    rets = [math.log(tail[i] / tail[i - 1]) for i in range(1, len(tail))]
    n = len(rets)
    if n < 2:
        return None
    mean = sum(rets) / float(n)
    var = sum((r - mean) ** 2 for r in rets) / float(n - 1)
    rv_pct = math.sqrt(max(0.0, var)) * math.sqrt(252.0) * 100.0
    return rv_pct if math.isfinite(rv_pct) else None


def _bar_sort_key(bar: dict[str, Any]) -> str:
    return str(bar.get("time_key") or bar.get("date") or "")


def _is_on_or_before_as_of(bar: dict[str, Any], as_of_date: date | None) -> bool:
    if as_of_date is None:
        return True
    bar_date = _parse_date_prefix(bar.get("time_key") or bar.get("date"))
    return bar_date is not None and bar_date <= as_of_date


def compute_technicals(
    daily_bars: list[dict[str, Any]],
    intraday_60m_bars: list[dict[str, Any]],
    *,
    as_of_date: date | None = None,
) -> dict[str, Any]:
    """Compute daily & 60m technical indicators from bar sequences (no look-ahead)."""
    clean_daily: list[dict[str, float | None]] = []
    for bar in sorted(daily_bars, key=_bar_sort_key):
        if not _is_on_or_before_as_of(bar, as_of_date):
            continue
        close = _to_float(bar.get("close_price"))
        high = _to_float(bar.get("high_price"))
        low = _to_float(bar.get("low_price"))
        if close is None or close <= 0.0 or high is None or low is None or high < low:
            continue
        last_close = _to_float(bar.get("last_close_price"))
        volume = _to_float(bar.get("volume"))
        clean_daily.append(
            {
                "close": close,
                "high": high,
                "low": low,
                "last_close": last_close if (last_close is not None and last_close > 0.0) else None,
                "volume": volume if (volume is not None and volume >= 0.0) else None,
            }
        )

    clean_60m: list[dict[str, float]] = []
    for bar in sorted(intraday_60m_bars, key=_bar_sort_key):
        if not _is_on_or_before_as_of(bar, as_of_date):
            continue
        high = _to_float(bar.get("high_price"))
        low = _to_float(bar.get("low_price"))
        close = _to_float(bar.get("close_price"))
        if high is None or low is None or close is None or close <= 0.0 or high < low:
            continue
        clean_60m.append({"high": high, "low": low, "close": close})

    intraday_60m_high = max((b["high"] for b in clean_60m), default=None)
    intraday_60m_low = min((b["low"] for b in clean_60m), default=None)

    if not clean_daily:
        return {
            "bar_count": 0,
            "last_close": None,
            "ema9": None,
            "ema20": None,
            "ema50": None,
            "ema200": None,
            "rsi14": None,
            "atr14": None,
            "atr14_pct": None,
            "atr5d_est": None,
            "atr10d_est": None,
            "rv14_pct": None,
            "rv20_pct": None,
            "rv30_pct": None,
            "bollinger": {
                "upper": None,
                "mid": None,
                "lower": None,
                "bandwidth_pct": None,
                "pct_b": None,
            },
            "rvol": None,
            "ret_1d_pct": None,
            "ret_5d_pct": None,
            "ret_20d_pct": None,
            "trend_alignment": "mixed",
            "dist_ema20_pct": None,
            "dist_ema50_pct": None,
            "levels": {
                "high_5d": None,
                "low_5d": None,
                "high_20d": None,
                "low_20d": None,
                "high_60d": None,
                "low_60d": None,
                "intraday_60m_high": _round_opt(intraday_60m_high, 4),
                "intraday_60m_low": _round_opt(intraday_60m_low, 4),
            },
        }

    closes = [float(b["close"]) for b in clean_daily if b["close"] is not None]
    highs = [float(b["high"]) for b in clean_daily if b["high"] is not None]
    lows = [float(b["low"]) for b in clean_daily if b["low"] is not None]
    last_close = closes[-1]

    ema9 = _compute_ema_series(closes, 9)
    ema20 = _compute_ema_series(closes, 20)
    ema50 = _compute_ema_series(closes, 50)
    ema200 = _compute_ema_series(closes, 200)
    rsi14 = _compute_wilder_rsi(closes, 14)

    atr14 = _compute_wilder_atr(clean_daily, 14)
    atr14_pct = (atr14 / last_close) * 100.0 if (atr14 is not None and last_close > 0.0) else None
    atr5d_est = atr14 * math.sqrt(5.0) if atr14 is not None else None
    atr10d_est = atr14 * math.sqrt(10.0) if atr14 is not None else None
    rv14_pct = _compute_realized_vol_pct(closes, 14)
    rv20_pct = _compute_realized_vol_pct(closes, 20)
    rv30_pct = _compute_realized_vol_pct(closes, 30)

    if len(closes) >= 20:
        win = closes[-20:]
        bb_mid = sum(win) / 20.0
        bb_var = sum((x - bb_mid) ** 2 for x in win) / 20.0
        bb_std = math.sqrt(bb_var)
        bb_upper = bb_mid + 2.0 * bb_std
        bb_lower = bb_mid - 2.0 * bb_std
        bb_bw = ((bb_upper - bb_lower) / bb_mid) * 100.0 if bb_mid > 0.0 else None
        bb_pct_b = (last_close - bb_lower) / (bb_upper - bb_lower) if (bb_upper - bb_lower) > 0.0 else None
    else:
        bb_upper = bb_mid = bb_lower = bb_bw = bb_pct_b = None

    rvol: float | None = None
    if len(clean_daily) >= 21:
        latest_vol = clean_daily[-1]["volume"]
        prev_vols = [b["volume"] for b in clean_daily[-21:-1]]
        if latest_vol is not None and all(v is not None for v in prev_vols):
            mean_prev_vol = sum(float(v) for v in prev_vols if v is not None) / 20.0
            if mean_prev_vol > 0.0:
                rvol = latest_vol / mean_prev_vol

    ret_1d_pct = ((closes[-1] / closes[-2]) - 1.0) * 100.0 if len(closes) >= 2 else None
    ret_5d_pct = ((closes[-1] / closes[-6]) - 1.0) * 100.0 if len(closes) >= 6 else None
    ret_20d_pct = ((closes[-1] / closes[-21]) - 1.0) * 100.0 if len(closes) >= 21 else None

    if ema9 is not None and ema20 is not None and ema50 is not None:
        if ema9 > ema20 > ema50:
            trend_alignment = "bullish"
        elif ema9 < ema20 < ema50:
            trend_alignment = "bearish"
        else:
            trend_alignment = "mixed"
    else:
        trend_alignment = "mixed"

    dist_ema20_pct = ((last_close - ema20) / ema20) * 100.0 if (ema20 is not None and ema20 > 0.0) else None
    dist_ema50_pct = ((last_close - ema50) / ema50) * 100.0 if (ema50 is not None and ema50 > 0.0) else None

    return {
        "bar_count": len(clean_daily),
        "last_close": _round_opt(last_close, 4),
        "ema9": _round_opt(ema9, 4),
        "ema20": _round_opt(ema20, 4),
        "ema50": _round_opt(ema50, 4),
        "ema200": _round_opt(ema200, 4),
        "rsi14": _round_opt(rsi14, 2),
        "atr14": _round_opt(atr14, 4),
        "atr14_pct": _round_opt(atr14_pct, 2),
        "atr5d_est": _round_opt(atr5d_est, 4),
        "atr10d_est": _round_opt(atr10d_est, 4),
        "rv14_pct": _round_opt(rv14_pct, 2),
        "rv20_pct": _round_opt(rv20_pct, 2),
        "rv30_pct": _round_opt(rv30_pct, 2),
        "bollinger": {
            "upper": _round_opt(bb_upper, 4),
            "mid": _round_opt(bb_mid, 4),
            "lower": _round_opt(bb_lower, 4),
            "bandwidth_pct": _round_opt(bb_bw, 2),
            "pct_b": _round_opt(bb_pct_b, 4),
        },
        "rvol": _round_opt(rvol, 3),
        "ret_1d_pct": _round_opt(ret_1d_pct, 2),
        "ret_5d_pct": _round_opt(ret_5d_pct, 2),
        "ret_20d_pct": _round_opt(ret_20d_pct, 2),
        "trend_alignment": trend_alignment,
        "dist_ema20_pct": _round_opt(dist_ema20_pct, 2),
        "dist_ema50_pct": _round_opt(dist_ema50_pct, 2),
        "levels": {
            "high_5d": _round_opt(max(highs[-5:]), 4),
            "low_5d": _round_opt(min(lows[-5:]), 4),
            "high_20d": _round_opt(max(highs[-20:]), 4),
            "low_20d": _round_opt(min(lows[-20:]), 4),
            "high_60d": _round_opt(max(highs[-60:]), 4),
            "low_60d": _round_opt(min(lows[-60:]), 4),
            "intraday_60m_high": _round_opt(intraday_60m_high, 4),
            "intraday_60m_low": _round_opt(intraday_60m_low, 4),
        },
    }
