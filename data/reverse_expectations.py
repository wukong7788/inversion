#!/usr/bin/env python3
"""Stage 0 Deterministic Reverse-DCF / Implied Expectations Engine.

Computes the operating growth and margin hurdles ("Implied Bar") baked into a
company's current Enterprise Value, strictly using structured financial inputs
and finite-checked deterministic math (no LLM math, no narrative contamination).
"""

from __future__ import annotations

import argparse
from datetime import date, datetime, timedelta
import json
import math
from pathlib import Path
import sys
from typing import Any
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from src.data_provider import DataProvider, ProviderStatus, create_data_provider
from src.data_provider.omdo import OmdoProvider


def _finite_float(value: Any, label: str, *, positive: bool = False) -> float:
    if value is None or isinstance(value, bool):
        raise ValueError(f"{label} is missing")
    num = float(value)
    if not math.isfinite(num):
        raise ValueError(f"{label} must be finite")
    if positive and num <= 0:
        raise ValueError(f"{label} must be positive")
    return num


def _parse_optional_finite(raw: Any) -> float | None:
    """Safely parse optional numeric values while preserving explicit zeros."""
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, str) and not raw.strip():
        return None
    try:
        num = float(raw)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _extract_da_ttm(ttm_vals: dict[str, Any]) -> float | None:
    """Extract non-negative TTM D&A across OMDO / internal key aliases."""
    for key in ("depreciation_and_amortization_usd", "depreciation_amortization_usd", "da_usd"):
        if ttm_vals.get(key) is not None:
            parsed = _parse_optional_finite(ttm_vals.get(key))
            if parsed is not None:
                return abs(parsed)
    return None


NY_TZ = ZoneInfo("America/New_York")


def _extract_quarter_rev(quarter: Any) -> float | None:
    vals = getattr(quarter, "values", None)
    if isinstance(vals, dict) and vals.get("revenue_usd") is not None:
        parsed = _parse_optional_finite(vals.get("revenue_usd"))
        if parsed is not None:
            return parsed
    metrics = getattr(quarter, "metrics", None)
    if isinstance(metrics, dict):
        cell = metrics.get("revenue_usd")
        raw = cell.get("value") if isinstance(cell, dict) else getattr(cell, "value", None)
        return _parse_optional_finite(raw)
    return None


def _extract_snapshot_rev_yoy_pct(snapshot: Any) -> float | None:
    """Extract single-quarter revenue YoY% from OMDO ratios or comparative quarters."""
    ratios = getattr(snapshot, "ratios", None)
    if isinstance(ratios, dict):
        raw_ratio = ratios.get("revenue_yoy")
        if raw_ratio is None:
            raw_ratio = ratios.get("revenue_growth_yoy")
        parsed_ratio = _parse_optional_finite(raw_ratio)
        if parsed_ratio is not None:
            return parsed_ratio * 100.0

    quarters = getattr(snapshot, "latest_quarters", None)
    if not isinstance(quarters, list) or len(quarters) < 2:
        return None

    ordered = sorted(quarters, key=lambda q: getattr(q, "period_end", ""), reverse=True)
    cur = ordered[0]
    try:
        cur_date = date.fromisoformat(str(getattr(cur, "period_end", ""))[:10])
    except ValueError:
        return None
    cur_rev = _extract_quarter_rev(cur)
    if cur_rev is None or cur_rev <= 0:
        return None

    for cand in ordered[1:]:
        try:
            cand_date = date.fromisoformat(str(getattr(cand, "period_end", ""))[:10])
        except ValueError:
            continue
        if 330 <= (cur_date - cand_date).days <= 400:
            prev_rev = _extract_quarter_rev(cand)
            if prev_rev is not None and prev_rev > 0:
                return (cur_rev / prev_rev - 1.0) * 100.0
    return None


def solve_from_company_snapshot(
    symbol: str,
    *,
    snapshot: Any,
    price_usd: float | None,
    as_of_quote_time: str | None,
    wacc_pct: float = 9.5,
    terminal_growth_pct: float = 3.0,
    tax_rate_pct: float = 18.0,
    terminal_roic_pct: float = 22.0,
) -> ReverseExpectationsResult:
    """Solve Stage 0 Implied Bar directly from an already-fetched OMDO company snapshot."""
    sym = symbol.strip().upper()
    if snapshot is None:
        return ReverseExpectationsResult(
            symbol=sym,
            status=ProviderStatus.MISSING.value,
            error="OMDO company snapshot is missing",
        )
    ttm = getattr(snapshot, "ttm", None)
    if ttm is None or not bool(getattr(ttm, "complete_4q", False)):
        return ReverseExpectationsResult(
            symbol=sym,
            status=ProviderStatus.MISSING.value,
            error="OMDO snapshot TTM 4Q window is incomplete",
        )
    ttm_vals = getattr(ttm, "values", None)
    if not isinstance(ttm_vals, dict):
        return ReverseExpectationsResult(
            symbol=sym,
            status=ProviderStatus.MISSING.value,
            error="OMDO snapshot TTM values missing",
        )

    rev_ttm = _parse_optional_finite(ttm_vals.get("revenue_usd"))
    if rev_ttm is None or rev_ttm <= 0:
        return ReverseExpectationsResult(
            symbol=sym,
            status=ProviderStatus.MISSING.value,
            error="revenue_usd missing or non-positive in OMDO TTM snapshot",
        )
    ebit_ttm = _parse_optional_finite(ttm_vals.get("operating_income_usd"))
    if ebit_ttm is None:
        return ReverseExpectationsResult(
            symbol=sym,
            status=ProviderStatus.MISSING.value,
            error="operating_income_usd missing from OMDO TTM snapshot",
        )

    val = getattr(snapshot, "valuation", None)
    mcap = _parse_optional_finite(getattr(val, "market_cap_usd", None) if val else None)
    ev = _parse_optional_finite(getattr(val, "enterprise_value_usd", None) if val else None)
    if mcap is None or mcap <= 0:
        return ReverseExpectationsResult(
            symbol=sym,
            status=ProviderStatus.MISSING.value,
            error="market_cap missing or non-positive",
        )
    if ev is None or ev <= 0:
        return ReverseExpectationsResult(
            symbol=sym,
            status=ProviderStatus.MISSING.value,
            error="enterprise_value missing or non-positive (refusing silent market_cap proxy)",
        )
    px = _parse_optional_finite(price_usd)
    if px is None or px <= 0:
        return ReverseExpectationsResult(
            symbol=sym,
            status=ProviderStatus.MISSING.value,
            error="spot/latest close price_usd missing for quote anchoring",
        )
    if not isinstance(as_of_quote_time, str) or not as_of_quote_time.strip():
        return ReverseExpectationsResult(
            symbol=sym,
            status=ProviderStatus.MISSING.value,
            error="source observation quote_time missing",
        )

    raw_capex = _parse_optional_finite(ttm_vals.get("capex_usd"))
    capex_ttm_usd = abs(raw_capex) if raw_capex is not None else None
    da_ttm_usd = _extract_da_ttm(ttm_vals)
    hist_yoy = _extract_snapshot_rev_yoy_pct(snapshot)

    return compute_implied_expectations(
        symbol=sym,
        price_usd=float(px),
        market_cap_usd=float(mcap),
        enterprise_value_usd=float(ev),
        revenue_ttm_usd=float(rev_ttm),
        operating_income_ttm_usd=float(ebit_ttm),
        capex_ttm_usd=capex_ttm_usd,
        da_ttm_usd=da_ttm_usd,
        historical_rev_yoy_pct=hist_yoy,
        as_of_quote_time=as_of_quote_time.strip(),
        wacc_pct=wacc_pct,
        terminal_growth_pct=terminal_growth_pct,
        tax_rate_pct=tax_rate_pct,
        terminal_roic_pct=terminal_roic_pct,
    )


def _discount_ev(
    *,
    revenue_ttm_usd: float,
    rev_cagr: float,
    steady_opm: float,
    capex_to_rev: float,
    da_to_rev: float,
    tax_rate: float,
    wacc: float,
    terminal_growth: float,
    horizon_years: int,
    terminal_roic: float = 0.22,
) -> float:
    """Compute implied Enterprise Value from operating parameters via 2-stage FCFF DCF.

    Linearly fades net reinvestment intensity from the current (CapEx - D&A) / Rev
    level toward steady-state (g / ROIC_terminal) * NOPAT_margin so heavy buildout
    waves converge cleanly into perpetuity instead of destroying terminal ROIC.
    """
    if wacc <= terminal_growth:
        raise ValueError("wacc must exceed terminal_growth")
    if terminal_roic <= terminal_growth:
        raise ValueError("terminal_roic must exceed terminal_growth")
    pv_fcf = 0.0
    rev = revenue_ttm_usd
    nr_start = capex_to_rev - da_to_rev
    nopat_margin = steady_opm * (1.0 - tax_rate)
    nr_terminal = max(0.0, (terminal_growth / terminal_roic) * max(0.0, nopat_margin))
    for yr in range(1, horizon_years + 1):
        rev *= 1.0 + rev_cagr
        nopat = rev * nopat_margin
        fade = yr / horizon_years
        nr_yr = nr_start * (1.0 - fade) + nr_terminal * fade
        fcf = nopat - rev * nr_yr
        pv_fcf += fcf / ((1.0 + wacc) ** yr)

    terminal_rev = rev * (1.0 + terminal_growth)
    terminal_nopat = terminal_rev * nopat_margin
    terminal_fcf = terminal_nopat - terminal_rev * nr_terminal
    terminal_value = terminal_fcf / (wacc - terminal_growth)
    pv_terminal = terminal_value / ((1.0 + wacc) ** horizon_years)
    return pv_fcf + pv_terminal


def _classify_valuation_verdict(
    price_usd: float,
    fair_price_band: tuple[float, float] | None,
    implied_cagr_pct: float | None,
    cagr_band: tuple[float, float] | None,
) -> str | None:
    """Classify current price relative to Stage 1 intrinsic valuation bounds."""
    if fair_price_band is not None:
        p_lo, p_hi = min(fair_price_band[0], fair_price_band[1]), max(fair_price_band[0], fair_price_band[1])
        if p_hi > 0:
            span = max(0.0, p_hi - p_lo)
            if price_usd < p_lo * 0.95:
                return "undervalued"
            if price_usd > p_hi * 1.10:
                return "overvalued"
            if price_usd > p_lo + span * 0.72:
                return "stretched"
            if price_usd < p_lo + span * 0.28:
                return "attractive"
            return "fair"
    if implied_cagr_pct is not None and math.isfinite(implied_cagr_pct) and cagr_band is not None:
        c_lo, c_hi = min(cagr_band[0], cagr_band[1]), max(cagr_band[0], cagr_band[1])
        if implied_cagr_pct < c_lo - 1.5:
            return "undervalued"
        if implied_cagr_pct <= c_lo:
            return "attractive"
        if implied_cagr_pct > c_hi + 4.0:
            return "overvalued"
        if implied_cagr_pct > c_hi:
            return "stretched"
        return "fair"
    return None


def _bisect_target(
    fn,
    target: float,
    lo: float,
    hi: float,
    *,
    tol: float = 1e-5,
    max_iter: int = 80,
) -> tuple[float, bool]:
    f_lo = fn(lo) - target
    f_hi = fn(hi) - target
    if not (math.isfinite(f_lo) and math.isfinite(f_hi)):
        return float("nan"), False
    if f_lo >= 0:
        return lo, False
    if f_hi <= 0:
        return hi, False
    for _ in range(max_iter):
        mid = 0.5 * (lo + hi)
        f_mid = fn(mid) - target
        if abs(f_mid) <= tol * max(1.0, abs(target)):
            return mid, True
        if f_mid < 0:
            lo = mid
        else:
            hi = mid
    return 0.5 * (lo + hi), True


class SensitivityCell(BaseModel):
    wacc_pct: float
    terminal_growth_pct: float
    implied_5y_rev_cagr_pct: float | None = None
    converged: bool = True


class ReverseExpectationsResult(BaseModel):
    schema_version: str = "reverse-dcf/v1"
    symbol: str
    status: str = ProviderStatus.OK.value
    error: str | None = None
    as_of_quote_time: str | None = None
    price_usd: float | None = None
    market_cap_usd_b: float | None = None
    enterprise_value_usd_b: float | None = None
    revenue_ttm_usd_b: float | None = None
    operating_income_ttm_usd_b: float | None = None
    historical_opm_pct: float | None = None
    historical_rev_yoy_pct: float | None = None
    ev_to_ebit_ttm: float | None = None
    ev_to_fcf_ttm: float | None = None
    fcf_yield_pct: float | None = None
    implied_5y_rev_cagr_pct: float | None = None
    implied_steady_opm_pct: float | None = None
    implied_fcf_margin_pct: float | None = None
    fair_ev_band_usd_b: tuple[float, float] | None = None
    fair_price_band_usd: tuple[float, float] | None = None
    valuation_verdict: str | None = None
    cagr_converged: bool = True
    opm_converged: bool = True
    assumptions: dict[str, Any] = Field(default_factory=dict)
    sensitivity_grid: list[SensitivityCell] = Field(default_factory=list)


def compute_implied_expectations(
    *,
    symbol: str,
    price_usd: float,
    market_cap_usd: float,
    enterprise_value_usd: float,
    revenue_ttm_usd: float,
    operating_income_ttm_usd: float,
    capex_ttm_usd: float | None = None,
    da_ttm_usd: float | None = None,
    historical_rev_yoy_pct: float | None = None,
    as_of_quote_time: str | None = None,
    wacc_pct: float = 9.5,
    terminal_growth_pct: float = 3.0,
    tax_rate_pct: float = 18.0,
    horizon_years: int = 5,
    terminal_roic_pct: float = 22.0,
    baseline_cagr_pct_for_opm_solve: float | None = None,
    first_principles_cagr_band: tuple[float, float] | None = None,
    first_principles_opm_band: tuple[float, float] | None = None,
) -> ReverseExpectationsResult:
    """Solve deterministically for market-implied 5Y revenue CAGR and steady-state OPM."""
    sym = symbol.strip().upper()
    px = _finite_float(price_usd, "price_usd", positive=True)
    mcap = _finite_float(market_cap_usd, "market_cap_usd", positive=True)
    ev = _finite_float(enterprise_value_usd, "enterprise_value_usd", positive=True)
    rev_ttm = _finite_float(revenue_ttm_usd, "revenue_ttm_usd", positive=True)
    ebit_ttm = _finite_float(operating_income_ttm_usd, "operating_income_ttm_usd", positive=False)
    wacc = _finite_float(wacc_pct, "wacc_pct", positive=True) / 100.0
    tg = _finite_float(terminal_growth_pct, "terminal_growth_pct") / 100.0
    tax = _finite_float(tax_rate_pct, "tax_rate_pct") / 100.0
    terminal_roic = _finite_float(terminal_roic_pct, "terminal_roic_pct", positive=True) / 100.0
    if wacc <= tg:
        raise ValueError("wacc_pct must be strictly greater than terminal_growth_pct")
    if terminal_roic <= tg:
        raise ValueError("terminal_roic_pct must be strictly greater than terminal_growth_pct")
    if tax < 0.0 or tax >= 1.0:
        raise ValueError("tax_rate_pct must be in [0, 100)")
    if horizon_years < 3 or horizon_years > 10:
        raise ValueError("horizon_years must be between 3 and 10")

    hist_opm = ebit_ttm / rev_ttm
    capex_assumed = capex_ttm_usd is None
    da_assumed = da_ttm_usd is None
    if capex_ttm_usd is not None:
        capex_val = _finite_float(capex_ttm_usd, "capex_ttm_usd")
        if capex_val < 0.0:
            raise ValueError("capex_ttm_usd must be non-negative")
        capex_ratio = capex_val / rev_ttm
    else:
        capex_ratio = 0.14
    if da_ttm_usd is not None:
        da_val = _finite_float(da_ttm_usd, "da_ttm_usd")
        if da_val < 0.0:
            raise ValueError("da_ttm_usd must be non-negative")
        da_ratio = da_val / rev_ttm
    else:
        da_ratio = round(capex_ratio * 0.45, 4)
    net_reinvest = capex_ratio - da_ratio
    baseline_opm = max(0.05, min(0.65, hist_opm))

    implied_cagr, cagr_ok = _bisect_target(
        lambda g: _discount_ev(
            revenue_ttm_usd=rev_ttm,
            rev_cagr=g,
            steady_opm=baseline_opm,
            capex_to_rev=capex_ratio,
            da_to_rev=da_ratio,
            tax_rate=tax,
            wacc=wacc,
            terminal_growth=tg,
            horizon_years=horizon_years,
            terminal_roic=terminal_roic,
        ),
        ev,
        -0.20,
        0.60,
    )

    anchor_growth = (
        _finite_float(baseline_cagr_pct_for_opm_solve, "baseline_cagr_pct_for_opm_solve") / 100.0
        if baseline_cagr_pct_for_opm_solve is not None
        else (
            max(0.04, min(0.30, _finite_float(historical_rev_yoy_pct, "historical_rev_yoy_pct") / 100.0))
            if historical_rev_yoy_pct is not None
            else 0.10
        )
    )
    implied_opm, opm_ok = _bisect_target(
        lambda m: _discount_ev(
            revenue_ttm_usd=rev_ttm,
            rev_cagr=anchor_growth,
            steady_opm=m,
            capex_to_rev=capex_ratio,
            da_to_rev=da_ratio,
            tax_rate=tax,
            wacc=wacc,
            terminal_growth=tg,
            horizon_years=horizon_years,
            terminal_roic=terminal_roic,
        ),
        ev,
        0.02,
        0.75,
    )

    fair_ev_band_usd_b: tuple[float, float] | None = None
    fair_price_band_usd: tuple[float, float] | None = None
    ordered_cagr_band: tuple[float, float] | None = None
    if first_principles_cagr_band is not None:
        c0 = _finite_float(first_principles_cagr_band[0], "first_principles_cagr_band[0]")
        c1 = _finite_float(first_principles_cagr_band[1], "first_principles_cagr_band[1]")
        ordered_cagr_band = (min(c0, c1), max(c0, c1))
        if ordered_cagr_band[0] <= -100.0:
            raise ValueError("first_principles_cagr_band lower bound must exceed -100%")

    if ordered_cagr_band is not None and first_principles_opm_band is not None:
        m0 = _finite_float(first_principles_opm_band[0], "first_principles_opm_band[0]")
        m1 = _finite_float(first_principles_opm_band[1], "first_principles_opm_band[1]")
        m_lo, m_hi = min(m0, m1), max(m0, m1)
        c_lo, c_hi = ordered_cagr_band
        # Evaluate all 4 corners because _discount_ev is not strictly monotonic in CAGR when OPM is low/negative.
        corner_evs = [
            _discount_ev(
                revenue_ttm_usd=rev_ttm,
                rev_cagr=c_val / 100.0,
                steady_opm=m_val / 100.0,
                capex_to_rev=capex_ratio,
                da_to_rev=da_ratio,
                tax_rate=tax,
                wacc=wacc,
                terminal_growth=tg,
                horizon_years=horizon_years,
                terminal_roic=terminal_roic,
            )
            for c_val in (c_lo, c_hi)
            for m_val in (m_lo, m_hi)
        ]
        ev_lo, ev_hi = min(corner_evs), max(corner_evs)
        if ev_hi > 0.0:
            net_cash = mcap - ev
            shares = mcap / px
            px_lo = max(0.0, (ev_lo + net_cash) / shares)
            px_hi = max(0.0, (ev_hi + net_cash) / shares)
            fair_ev_band_usd_b = (round(ev_lo / 1e9, 2), round(ev_hi / 1e9, 2))
            if px_hi > 0.0:
                fair_price_band_usd = (round(min(px_lo, px_hi), 2), round(max(px_lo, px_hi), 2))

    fcf_ttm_est = ebit_ttm * (1.0 - tax) - rev_ttm * net_reinvest
    ev_to_ebit = ev / ebit_ttm if ebit_ttm > 0 else None
    ev_to_fcf = ev / fcf_ttm_est if fcf_ttm_est > 0 else None
    fcf_yield = (fcf_ttm_est / mcap * 100.0) if mcap > 0 else None
    nr_terminal_pct = max(0.0, (tg / terminal_roic) * max(0.0, implied_opm * (1.0 - tax)))
    implied_fcf_margin = (implied_opm * (1.0 - tax) - nr_terminal_pct) * 100.0 if opm_ok else None
    implied_cagr_pct_rounded = round(implied_cagr * 100.0, 2) if math.isfinite(implied_cagr) else None
    valuation_verdict = _classify_valuation_verdict(
        px,
        fair_price_band_usd,
        implied_cagr_pct_rounded,
        ordered_cagr_band,
    )

    grid: list[SensitivityCell] = []
    for dw in (-1.0, 0.0, 1.0):
        for dt in (-0.5, 0.0, 0.5):
            w_val = wacc_pct + dw
            t_val = terminal_growth_pct + dt
            if w_val <= 0.0 or w_val <= t_val or terminal_roic_pct <= t_val:
                grid.append(
                    SensitivityCell(
                        wacc_pct=w_val,
                        terminal_growth_pct=t_val,
                        implied_5y_rev_cagr_pct=None,
                        converged=False,
                    )
                )
                continue
            cell_g, cell_ok = _bisect_target(
                lambda g, wv=w_val / 100.0, tv=t_val / 100.0: _discount_ev(
                    revenue_ttm_usd=rev_ttm,
                    rev_cagr=g,
                    steady_opm=baseline_opm,
                    capex_to_rev=capex_ratio,
                    da_to_rev=da_ratio,
                    tax_rate=tax,
                    wacc=wv,
                    terminal_growth=tv,
                    horizon_years=horizon_years,
                    terminal_roic=terminal_roic,
                ),
                ev,
                -0.20,
                0.60,
            )
            grid.append(
                SensitivityCell(
                    wacc_pct=w_val,
                    terminal_growth_pct=t_val,
                    implied_5y_rev_cagr_pct=round(cell_g * 100.0, 2) if math.isfinite(cell_g) else None,
                    converged=cell_ok,
                )
            )

    return ReverseExpectationsResult(
        symbol=sym,
        status=ProviderStatus.OK.value,
        as_of_quote_time=as_of_quote_time,
        price_usd=round(px, 2),
        market_cap_usd_b=round(mcap / 1e9, 2),
        enterprise_value_usd_b=round(ev / 1e9, 2),
        revenue_ttm_usd_b=round(rev_ttm / 1e9, 2),
        operating_income_ttm_usd_b=round(ebit_ttm / 1e9, 2),
        historical_opm_pct=round(hist_opm * 100.0, 2),
        historical_rev_yoy_pct=round(historical_rev_yoy_pct, 2)
        if historical_rev_yoy_pct is not None and math.isfinite(historical_rev_yoy_pct)
        else None,
        ev_to_ebit_ttm=round(ev_to_ebit, 2) if ev_to_ebit is not None and math.isfinite(ev_to_ebit) else None,
        ev_to_fcf_ttm=round(ev_to_fcf, 2) if ev_to_fcf is not None and math.isfinite(ev_to_fcf) else None,
        fcf_yield_pct=round(fcf_yield, 2) if fcf_yield is not None and math.isfinite(fcf_yield) else None,
        implied_5y_rev_cagr_pct=implied_cagr_pct_rounded,
        implied_steady_opm_pct=round(implied_opm * 100.0, 2)
        if math.isfinite(implied_opm)
        else None,
        implied_fcf_margin_pct=round(implied_fcf_margin, 2)
        if implied_fcf_margin is not None and math.isfinite(implied_fcf_margin)
        else None,
        fair_ev_band_usd_b=fair_ev_band_usd_b,
        fair_price_band_usd=fair_price_band_usd,
        valuation_verdict=valuation_verdict,
        cagr_converged=cagr_ok,
        opm_converged=opm_ok,
        assumptions={
            "wacc_pct": wacc_pct,
            "terminal_growth_pct": terminal_growth_pct,
            "tax_rate_pct": tax_rate_pct,
            "horizon_years": horizon_years,
            "terminal_roic_pct": terminal_roic_pct,
            "reinvestment_model": "linear_fade_to_roic_steady_state",
            "baseline_opm_pct_for_cagr_solve": round(baseline_opm * 100.0, 2),
            "baseline_cagr_pct_for_opm_solve": round(anchor_growth * 100.0, 2),
            "capex_to_rev_pct": round(capex_ratio * 100.0, 2),
            "capex_assumed_proxy": capex_assumed,
            "da_to_rev_pct": round(da_ratio * 100.0, 2),
            "da_assumed_proxy": da_assumed,
        },
        sensitivity_grid=grid,
    )


def solve_from_provider(
    symbol: str,
    *,
    provider: DataProvider | None = None,
    fixture_dir: Path | None = None,
    wacc_pct: float = 9.5,
    terminal_growth_pct: float = 3.0,
    tax_rate_pct: float = 18.0,
    terminal_roic_pct: float = 22.0,
) -> ReverseExpectationsResult:
    """Fetch structured fundamentals + SEC TTM via DataProvider and solve Implied Bar."""
    sym = symbol.strip().upper()
    active_provider = provider or create_data_provider(fixture_dir=fixture_dir)

    price_usd: float | None = None
    bar_quote_time: str | None = None
    capex_ttm_usd: float | None = None
    da_ttm_usd: float | None = None
    operating_income_ttm_usd: float | None = None
    snapshot_rev_ttm_usd: float | None = None

    if isinstance(active_provider, OmdoProvider):
        ny_today = datetime.now(NY_TZ).date()
        bars_env = active_provider.get_daily_bars(
            sym,
            (ny_today - timedelta(days=90)).isoformat(),
            ny_today.isoformat(),
        )
        if bars_env.ok and bars_env.data:
            for bar in sorted(bars_env.data, key=lambda b: b.date, reverse=True):
                if bar.close is not None and math.isfinite(bar.close) and bar.close > 0:
                    price_usd = float(bar.close)
                    bar_quote_time = bar.source_timestamp or bar.date
                    break

        snap_env = active_provider.get_company_snapshot(sym, share_price=price_usd)
        if snap_env.ok and snap_env.data and bool(snap_env.data.ttm.complete_4q):
            snap = snap_env.data
            if snap.valuation is not None and price_usd is not None and bar_quote_time:
                return solve_from_company_snapshot(
                    sym,
                    snapshot=snap,
                    price_usd=price_usd,
                    as_of_quote_time=bar_quote_time,
                    wacc_pct=wacc_pct,
                    terminal_growth_pct=terminal_growth_pct,
                    tax_rate_pct=tax_rate_pct,
                    terminal_roic_pct=terminal_roic_pct,
                )
            ttm_vals = snap.ttm.values
            parsed_rev = _parse_optional_finite(ttm_vals.get("revenue_usd"))
            if parsed_rev is not None and parsed_rev > 0:
                snapshot_rev_ttm_usd = parsed_rev
            parsed_op = _parse_optional_finite(ttm_vals.get("operating_income_usd"))
            if parsed_op is not None:
                operating_income_ttm_usd = parsed_op
            parsed_capex = _parse_optional_finite(ttm_vals.get("capex_usd"))
            if parsed_capex is not None:
                capex_ttm_usd = abs(parsed_capex)
            da_ttm_usd = _extract_da_ttm(ttm_vals)

    fund_env = active_provider.get_fundamentals(sym)
    if not fund_env.ok or fund_env.data is None:
        return ReverseExpectationsResult(
            symbol=sym,
            status=fund_env.status.value,
            error=fund_env.error or f"fundamentals unavailable ({fund_env.status.value})",
        )

    sec_env = active_provider.get_sec_canonical_quarter(sym)
    if not sec_env.ok or sec_env.data is None:
        return ReverseExpectationsResult(
            symbol=sym,
            status=sec_env.status.value,
            error=sec_env.error or f"SEC canonical quarter unavailable ({sec_env.status.value})",
        )

    fund = fund_env.data
    sec = sec_env.data

    if price_usd is None:
        as_of_end = str(fund.quote_time or sec.report_date or "2099-12-31")[:10]
        bars_env = active_provider.get_daily_bars(sym, "2000-01-01", as_of_end)
        if bars_env.ok and bars_env.data:
            for bar in sorted(bars_env.data, key=lambda b: b.date, reverse=True):
                if bar.close is not None and math.isfinite(bar.close) and bar.close > 0:
                    price_usd = float(bar.close)
                    bar_quote_time = bar.source_timestamp or bar.date
                    break

    try:
        rev_ttm = _finite_float(sec.revenue_ttm, "sec.revenue_ttm", positive=True)
    except ValueError as exc:
        if snapshot_rev_ttm_usd is not None:
            rev_ttm = snapshot_rev_ttm_usd
        else:
            return ReverseExpectationsResult(
                symbol=sym,
                status=ProviderStatus.MISSING.value,
                error=str(exc),
            )

    if operating_income_ttm_usd is None:
        try:
            q_rev = _finite_float(sec.total_revenue_latest, "sec.total_revenue_latest", positive=True)
            q_op = _finite_float(sec.operating_income_latest, "sec.operating_income_latest")
            operating_income_ttm_usd = rev_ttm * (q_op / q_rev)
        except ValueError:
            return ReverseExpectationsResult(
                symbol=sym,
                status=ProviderStatus.MISSING.value,
                error="operating_income_ttm_usd missing from SEC records",
            )

    hist_yoy: float | None = None
    if sec.total_revenue_latest is not None and sec.total_revenue_prev_year is not None:
        try:
            cur_rev = _finite_float(sec.total_revenue_latest, "sec.total_revenue_latest")
            prev = _finite_float(sec.total_revenue_prev_year, "sec.total_revenue_prev_year", positive=True)
            hist_yoy = (cur_rev / prev - 1.0) * 100.0
        except ValueError:
            hist_yoy = None

    mcap = fund.market_cap
    ev = fund.enterprise_value
    if mcap is None or not math.isfinite(mcap) or mcap <= 0:
        return ReverseExpectationsResult(
            symbol=sym,
            status=ProviderStatus.MISSING.value,
            error="market_cap missing or non-positive",
        )
    if ev is None or not math.isfinite(ev) or ev <= 0:
        return ReverseExpectationsResult(
            symbol=sym,
            status=ProviderStatus.MISSING.value,
            error="enterprise_value missing or non-positive (refusing silent market_cap proxy)",
        )

    if price_usd is None:
        return ReverseExpectationsResult(
            symbol=sym,
            status=ProviderStatus.MISSING.value,
            error="spot/latest close price_usd missing for quote anchoring",
        )

    obs_quote_time = fund.quote_time or bar_quote_time
    if not obs_quote_time:
        return ReverseExpectationsResult(
            symbol=sym,
            status=ProviderStatus.MISSING.value,
            error="source observation quote_time missing",
        )

    return compute_implied_expectations(
        symbol=sym,
        price_usd=price_usd,
        market_cap_usd=float(mcap),
        enterprise_value_usd=float(ev),
        revenue_ttm_usd=rev_ttm,
        operating_income_ttm_usd=float(operating_income_ttm_usd),
        capex_ttm_usd=capex_ttm_usd,
        da_ttm_usd=da_ttm_usd,
        historical_rev_yoy_pct=hist_yoy,
        as_of_quote_time=obs_quote_time,
        wacc_pct=wacc_pct,
        terminal_growth_pct=terminal_growth_pct,
        tax_rate_pct=tax_rate_pct,
        terminal_roic_pct=terminal_roic_pct,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("symbol", help="Ticker symbol (e.g. GOOGL)")
    parser.add_argument("--fixture-dir", type=Path, default=None, help="Offline FixtureProvider directory")
    parser.add_argument("--wacc", type=float, default=9.5, help="WACC in percent")
    parser.add_argument("--terminal-growth", type=float, default=3.0, help="Terminal growth in percent")
    parser.add_argument("--tax-rate", type=float, default=18.0, help="Effective tax rate in percent")
    parser.add_argument("--terminal-roic", type=float, default=22.0, help="Terminal ROIC in percent")
    parser.add_argument("--json", action="store_true", help="Print JSON output")
    args = parser.parse_args(argv)

    result = solve_from_provider(
        args.symbol,
        fixture_dir=args.fixture_dir,
        wacc_pct=args.wacc,
        terminal_growth_pct=args.terminal_growth,
        tax_rate_pct=args.tax_rate,
        terminal_roic_pct=args.terminal_roic,
    )
    if args.json:
        print(json.dumps(result.model_dump(), ensure_ascii=False, indent=2, allow_nan=False))
    else:
        ev_b = result.enterprise_value_usd_b
        ev_display = (
            f"${ev_b / 1000:.2f}T"
            if ev_b is not None and abs(ev_b) >= 1000
            else f"${ev_b}B"
        )
        print(
            f"{result.symbol} [{result.status}] | EV={ev_display} | "
            f"Implied 5Y Rev CAGR={result.implied_5y_rev_cagr_pct}% | "
            f"Implied Steady OPM={result.implied_steady_opm_pct}%"
        )
    return 0 if result.status == ProviderStatus.OK.value else 2


if __name__ == "__main__":
    raise SystemExit(main())
