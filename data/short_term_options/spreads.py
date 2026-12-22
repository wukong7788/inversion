"""Option chain selection, ATM straddle expected move, and defined-risk spread builders."""

from __future__ import annotations

import math
from typing import Any

from .moomoo_client import _round_opt, _to_float, _to_int

EST_SPREAD_ROUNDTRIP_FEE_USD = 3.0
EST_IC_ROUNDTRIP_FEE_USD = 6.0


def _normalize_option_snapshot(row: dict[str, Any]) -> dict[str, Any] | None:
    """Normalize and validate an option snapshot row."""
    std_type = row.get("option_standard_type")
    if std_type is not None and str(std_type).strip().upper() != "STANDARD":
        return None
    strike = _to_float(row.get("option_strike_price") or row.get("strike_price"))
    if strike is None or strike <= 0.0:
        return None
    opt_type = str(row.get("option_type") or "").strip().upper()
    if opt_type not in {"CALL", "PUT"}:
        return None
    code = str(row.get("code") or "").strip()
    if not code:
        return None
    bid = _to_float(row.get("bid_price"))
    ask = _to_float(row.get("ask_price"))
    last = _to_float(row.get("last_price"))
    oi = _to_int(row.get("option_open_interest"))
    vol = _to_int(row.get("volume"))
    iv = _to_float(row.get("option_implied_volatility"))
    delta = _to_float(row.get("delta"))
    gamma = _to_float(row.get("gamma"))
    theta = _to_float(row.get("theta"))
    vega = _to_float(row.get("vega"))
    return {
        "code": code,
        "strike": strike,
        "option_type": opt_type,
        "bid": bid,
        "ask": ask,
        "last": last,
        "oi": oi if oi is not None else 0,
        "volume": vol if vol is not None else 0,
        "iv": iv,
        "delta": delta,
        "gamma": gamma,
        "theta": theta,
        "vega": vega,
        "update_time": row.get("update_time"),
    }


def _leg_quote_and_liquidity(leg: dict[str, Any], role: str) -> dict[str, Any]:
    """Evaluate two-sided quote availability and liquidity criteria on one option leg."""
    bid = leg["bid"]
    ask = leg["ask"]
    oi = leg["oi"]
    issues: list[str] = []

    if bid is None or bid <= 0.0:
        issues.append(f"{role}_bid_zero_or_missing")
    if ask is None or ask <= 0.0:
        issues.append(f"{role}_ask_zero_or_missing")

    mid: float | None = None
    spread_pct: float | None = None
    if bid is not None and ask is not None and bid > 0.0 and ask > 0.0:
        if ask < bid:
            issues.append(f"{role}_inverted_quote")
        else:
            mid = (bid + ask) / 2.0
            if mid > 0.0:
                spread_pct = ((ask - bid) / mid) * 100.0
                abs_spread = ask - bid
                if spread_pct > 10.0 and abs_spread > 0.10:
                    issues.append(f"{role}_wide_spread_gt_10pct")
    if oi < 100:
        issues.append(f"{role}_low_oi_lt_100")

    return {
        "code": leg["code"],
        "strike": leg["strike"],
        "option_type": leg["option_type"],
        "bid": bid,
        "ask": ask,
        "mid": _round_opt(mid, 4),
        "spread_pct": _round_opt(spread_pct, 2),
        "oi": oi,
        "volume": leg["volume"],
        "delta": _round_opt(leg["delta"], 4),
        "iv": _round_opt(leg["iv"], 4),
        "issues": issues,
        "two_sided_valid": bid is not None and ask is not None and bid > 0.0 and ask > 0.0 and ask >= bid,
    }


def _pick_closest_by_delta(
    contracts: list[dict[str, Any]],
    target_low: float,
    target_high: float,
    fallback_low: float,
    fallback_high: float,
) -> dict[str, Any] | None:
    target_mid = (target_low + target_high) / 2.0
    with_delta = [c for c in contracts if c["delta"] is not None]
    if not with_delta:
        return None
    in_band = [c for c in with_delta if target_low <= c["delta"] <= target_high]
    pool = in_band
    if not pool:
        pool = [c for c in with_delta if fallback_low <= c["delta"] <= fallback_high]
    if not pool:
        return None
    return min(pool, key=lambda c: (abs(c["delta"] - target_mid), -c["oi"], c["strike"]))


def _pick_income_short_leg(
    contracts: list[dict[str, Any]],
    target_low: float,
    target_high: float,
    fallback_low: float,
    fallback_high: float,
    *,
    is_put: bool,
    wall: float | None,
    spot: float,
    scaled_em_085: float | None,
) -> dict[str, Any] | None:
    target_mid = (target_low + target_high) / 2.0
    with_delta = [c for c in contracts if c["delta"] is not None]
    if not with_delta:
        return None
    pool = [c for c in with_delta if target_low <= c["delta"] <= target_high]
    if not pool:
        pool = [c for c in with_delta if fallback_low <= c["delta"] <= fallback_high]
    if not pool:
        return None

    def _rank(c: dict[str, Any]) -> tuple[Any, ...]:
        liq_rank = 0 if not _leg_quote_and_liquidity(c, "short")["issues"] else 1
        if wall is not None:
            outside_wall = (c["strike"] <= wall) if is_put else (c["strike"] >= wall)
            wall_rank = 0 if outside_wall else 1
        else:
            wall_rank = 1
        em_rank = 0 if (scaled_em_085 is not None and abs(c["strike"] - spot) >= scaled_em_085) else 1
        return (liq_rank, wall_rank, em_rank, abs(c["delta"] - target_mid), -c["oi"], c["strike"])

    return min(pool, key=_rank)


def _pick_adaptive_credit_wing(
    short_leg: dict[str, Any],
    outer_legs: list[dict[str, Any]],
    spot: float,
    *,
    max_loss_usd: float | None = None,
) -> dict[str, Any]:
    """Select an adaptive-width protection wing that balances C/W ratio, natural credit, budget, and liquidity."""
    if not outer_legs:
        raise ValueError("outer_legs must be non-empty")

    base_target = max(2.0, min(max(10.0, spot * 0.03), round(spot * 0.02, 2)))
    if max_loss_usd is not None and max_loss_usd > 0.0:
        max_width = max_loss_usd / 100.0
        target_width = min(base_target, max(2.0, round(max_width * 0.9, 2)))
        in_width_band = [
            leg
            for leg in outer_legs
            if abs(leg["strike"] - short_leg["strike"]) <= (max_width * 1.25)
        ]
    else:
        max_width = None
        target_width = base_target
        in_width_band = [
            leg
            for leg in outer_legs
            if (0.4 * target_width) <= abs(leg["strike"] - short_leg["strike"]) <= (2.2 * target_width)
        ]
    pool = in_width_band if in_width_band else outer_legs
    short_info = _leg_quote_and_liquidity(short_leg, "short")

    def _wing_rank(wing: dict[str, Any]) -> tuple[Any, ...]:
        wing_info = _leg_quote_and_liquidity(wing, "long")
        width = abs(wing["strike"] - short_leg["strike"])
        has_liq = 0 if not wing_info["issues"] else 1
        valid_mid = 1
        pos_nat = 1
        good_cw = 1
        budget_rank = 0
        if short_info["two_sided_valid"] and wing_info["two_sided_valid"] and width > 0.0:
            raw_mid = float(short_info["mid"]) - float(wing_info["mid"])
            if 0.0 < raw_mid < width:
                valid_mid = 0
                cw = raw_mid / width
                if 0.15 <= cw <= 0.45:
                    good_cw = 0
                if max_loss_usd is not None and max_loss_usd > 0.0:
                    est_max_loss = (width - raw_mid) * 100.0
                    budget_rank = 0 if est_max_loss <= max_loss_usd else 1
            elif max_loss_usd is not None and max_loss_usd > 0.0:
                budget_rank = 1
            raw_nat = float(short_leg["bid"]) - float(wing["ask"])
            if raw_nat > 0.0:
                pos_nat = 0
        elif max_loss_usd is not None and max_loss_usd > 0.0:
            budget_rank = 0 if (width * 100.0) <= max_loss_usd else 1

        if max_loss_usd is not None and max_loss_usd > 0.0:
            return (budget_rank, has_liq, valid_mid, pos_nat, good_cw, abs(width - target_width), -wing["oi"], wing["strike"])
        return (has_liq, valid_mid, pos_nat, good_cw, abs(width - target_width), -wing["oi"], wing["strike"])

    return min(pool, key=_wing_rank)


def _build_spread_candidate(
    strategy: str,
    is_credit: bool,
    long_leg: dict[str, Any],
    short_leg: dict[str, Any],
    spot: float,
    straddle_em_usd: float | None,
    *,
    dte: int = 7,
    max_loss_per_spread: float | None = None,
    call_wall: float | None = None,
    put_wall: float | None = None,
) -> dict[str, Any]:
    long_info = _leg_quote_and_liquidity(long_leg, "long")
    short_info = _leg_quote_and_liquidity(short_leg, "short")
    issues = long_info["issues"] + short_info["issues"]
    width = round(abs(long_leg["strike"] - short_leg["strike"]), 4)

    mid_price: float | None = None
    natural_price: float | None = None
    max_profit_usd: float | None = None
    max_loss_usd: float | None = None
    breakeven: float | None = None
    be_distance_pct: float | None = None
    be_to_em_ratio: float | None = None
    ror_pct: float | None = None
    credit_to_width_pct: float | None = None

    if long_info["two_sided_valid"] and short_info["two_sided_valid"] and width > 0.0:
        long_mid = float(long_info["mid"])
        short_mid = float(short_info["mid"])
        long_ask = float(long_leg["ask"])
        short_bid = float(short_leg["bid"])

        if is_credit:
            raw_mid = short_mid - long_mid
            raw_nat = short_bid - long_ask
            if raw_mid > 0.0 and raw_mid < width:
                mid_price = round(raw_mid, 4)
                natural_price = round(raw_nat, 4)
                max_profit_usd = round(raw_mid * 100.0, 2)
                max_loss_usd = round((width - raw_mid) * 100.0, 2)
                ror_pct = round((max_profit_usd / max_loss_usd) * 100.0, 2) if max_loss_usd > 0.0 else None
                credit_to_width_pct = round((raw_mid / width) * 100.0, 2)
                if strategy == "bull_put_credit_spread":
                    breakeven = round(short_leg["strike"] - raw_mid, 4)
                else:
                    breakeven = round(short_leg["strike"] + raw_mid, 4)
                if raw_nat <= 0.0:
                    issues.append("non_positive_natural_credit")
            else:
                issues.append("non_positive_or_excess_credit_quote")
        else:
            raw_mid = long_mid - short_mid
            raw_nat = long_ask - short_bid
            if raw_mid > 0.0 and raw_mid < width:
                mid_price = round(raw_mid, 4)
                natural_price = round(raw_nat, 4)
                max_loss_usd = round(raw_mid * 100.0, 2)
                max_profit_usd = round((width - raw_mid) * 100.0, 2)
                ror_pct = round((max_profit_usd / max_loss_usd) * 100.0, 2) if max_loss_usd > 0.0 else None
                if strategy == "bull_call_debit_spread":
                    breakeven = round(long_leg["strike"] + raw_mid, 4)
                else:
                    breakeven = round(long_leg["strike"] - raw_mid, 4)
            else:
                issues.append("non_positive_or_excess_debit_quote")

        if breakeven is not None and spot > 0.0:
            be_distance_pct = round((abs(breakeven - spot) / spot) * 100.0, 2)
            if straddle_em_usd is not None and straddle_em_usd > 0.0:
                be_to_em_ratio = round(abs(breakeven - spot) / straddle_em_usd, 4)

    result: dict[str, Any] = {
        "strategy": strategy,
        "type": "credit" if is_credit else "debit",
        "long_leg": long_info,
        "short_leg": short_info,
        "width": width,
        "mid_price": mid_price,
        "natural_price": natural_price,
        "max_profit_usd": max_profit_usd,
        "max_loss_usd": max_loss_usd,
        "breakeven": breakeven,
        "be_distance_pct": be_distance_pct,
        "be_to_em_ratio": be_to_em_ratio,
        "ror_pct": ror_pct,
        "liquidity_ok": len(issues) == 0,
        "liquidity_issues": issues,
    }
    if is_credit:
        result["credit_to_width_pct"] = credit_to_width_pct
        wall_alignment: str | None = None
        if strategy == "bull_put_credit_spread" and put_wall is not None:
            wall_alignment = "outside_put_wall" if short_leg["strike"] <= put_wall else "inside_put_wall"
        elif strategy == "bear_call_credit_spread" and call_wall is not None:
            wall_alignment = "outside_call_wall" if short_leg["strike"] >= call_wall else "inside_call_wall"
        result["wall_alignment"] = wall_alignment

        short_delta = short_leg.get("delta")
        result["pop_est_pct"] = (
            round(max(0.0, min(99.9, (1.0 - abs(float(short_delta))) * 100.0)), 2)
            if short_delta is not None
            else None
        )
        result["weekly_ror_pct"] = (
            round(ror_pct * (7.0 / max(1, dte)), 2) if ror_pct is not None else None
        )
        result["take_profit_50_usd"] = (
            round(max_profit_usd * 0.50, 2) if max_profit_usd is not None else None
        )
        result["stop_loss_150_usd"] = (
            round(max_profit_usd * 1.50, 2) if max_profit_usd is not None else None
        )
        tp50 = result["take_profit_50_usd"]
        result["est_roundtrip_fee_usd"] = EST_SPREAD_ROUNDTRIP_FEE_USD
        result["net_tp50_after_fee_usd"] = (
            round(max(0.0, tp50 - EST_SPREAD_ROUNDTRIP_FEE_USD), 2) if tp50 is not None else None
        )
        result["fee_to_tp50_pct"] = (
            round((EST_SPREAD_ROUNDTRIP_FEE_USD / tp50) * 100.0, 2) if (tp50 is not None and tp50 > 0.0) else None
        )
        result["short_distance_pct"] = (
            round((abs(short_leg["strike"] - spot) / spot) * 100.0, 2) if spot > 0.0 else None
        )
        result["short_distance_em_ratio"] = (
            round(abs(short_leg["strike"] - spot) / straddle_em_usd, 4)
            if (straddle_em_usd is not None and straddle_em_usd > 0.0)
            else None
        )
        result["within_max_loss_budget"] = (
            (max_loss_usd is not None and max_loss_usd <= max_loss_per_spread)
            if max_loss_per_spread is not None
            else None
        )
    return result


def _build_iron_condor_candidate(
    put_sp: dict[str, Any],
    call_sp: dict[str, Any],
    spot: float,
    dte: int,
    straddle_em_usd: float | None,
    max_loss_per_spread: float | None,
) -> dict[str, Any]:
    issues: list[str] = []
    seen_issues: set[str] = set()
    for prefix, src in (("put:", put_sp), ("call:", call_sp)):
        for issue in src.get("liquidity_issues") or []:
            tag = f"{prefix}{issue}"
            if tag not in seen_issues:
                issues.append(tag)
                seen_issues.add(tag)

    put_width = float(put_sp["width"])
    call_width = float(call_sp["width"])
    width = round(max(put_width, call_width), 4)

    mid_price: float | None = None
    natural_price: float | None = None
    max_profit_usd: float | None = None
    max_loss_usd: float | None = None
    ror_pct: float | None = None
    weekly_ror_pct: float | None = None
    credit_to_width_pct: float | None = None
    breakeven_low: float | None = None
    breakeven_high: float | None = None
    take_profit_50_usd: float | None = None
    stop_loss_150_usd: float | None = None

    put_mid = put_sp.get("mid_price")
    call_mid = call_sp.get("mid_price")
    if put_mid is not None and call_mid is not None and float(put_mid) > 0.0 and float(call_mid) > 0.0 and width > 0.0:
        raw_mid = float(put_mid) + float(call_mid)
        if 0.0 < raw_mid < width:
            mid_price = round(raw_mid, 4)
            put_nat = put_sp.get("natural_price")
            call_nat = call_sp.get("natural_price")
            if put_nat is not None and call_nat is not None:
                natural_price = round(float(put_nat) + float(call_nat), 4)
                if natural_price <= 0.0 and "non_positive_natural_credit" not in seen_issues:
                    issues.append("non_positive_natural_credit")
                    seen_issues.add("non_positive_natural_credit")
            max_profit_usd = round(raw_mid * 100.0, 2)
            max_loss_usd = round((width - raw_mid) * 100.0, 2)
            ror_pct = round((max_profit_usd / max_loss_usd) * 100.0, 2) if max_loss_usd > 0.0 else None
            weekly_ror_pct = round(ror_pct * (7.0 / max(1, dte)), 2) if ror_pct is not None else None
            credit_to_width_pct = round((raw_mid / width) * 100.0, 2)
            breakeven_low = round(float(put_sp["short_leg"]["strike"]) - raw_mid, 4)
            breakeven_high = round(float(call_sp["short_leg"]["strike"]) + raw_mid, 4)
            take_profit_50_usd = round(max_profit_usd * 0.50, 2)
            stop_loss_150_usd = round(max_profit_usd * 1.50, 2)
        else:
            if "non_positive_or_excess_credit_quote" not in seen_issues:
                issues.append("non_positive_or_excess_credit_quote")
                seen_issues.add("non_positive_or_excess_credit_quote")
    else:
        if "non_positive_or_excess_credit_quote" not in seen_issues:
            issues.append("non_positive_or_excess_credit_quote")
            seen_issues.add("non_positive_or_excess_credit_quote")

    put_short_delta = put_sp["short_leg"].get("delta")
    call_short_delta = call_sp["short_leg"].get("delta")
    pop_est_pct: float | None = None
    if put_short_delta is not None and call_short_delta is not None:
        pop_est_pct = round(
            max(0.0, (1.0 - abs(float(put_short_delta)) - abs(float(call_short_delta))) * 100.0),
            2,
        )

    pw = put_sp.get("wall_alignment")
    cw = call_sp.get("wall_alignment")
    if pw == "outside_put_wall" and cw == "outside_call_wall":
        wall_alignment: str | None = "outside_both_walls"
    elif pw and cw:
        wall_alignment = f"put:{pw},call:{cw}"
    elif pw:
        wall_alignment = f"put:{pw}"
    elif cw:
        wall_alignment = f"call:{cw}"
    else:
        wall_alignment = None

    within_max_loss_budget = (
        (max_loss_usd is not None and max_loss_usd <= max_loss_per_spread)
        if max_loss_per_spread is not None
        else None
    )

    return {
        "strategy": "iron_condor",
        "type": "credit",
        "put_long_leg": put_sp["long_leg"],
        "put_short_leg": put_sp["short_leg"],
        "call_short_leg": call_sp["short_leg"],
        "call_long_leg": call_sp["long_leg"],
        "width": width,
        "put_width": put_width,
        "call_width": call_width,
        "mid_price": mid_price,
        "natural_price": natural_price,
        "max_profit_usd": max_profit_usd,
        "max_loss_usd": max_loss_usd,
        "breakeven_low": breakeven_low,
        "breakeven_high": breakeven_high,
        "ror_pct": ror_pct,
        "weekly_ror_pct": weekly_ror_pct,
        "credit_to_width_pct": credit_to_width_pct,
        "pop_est_pct": pop_est_pct,
        "take_profit_50_usd": take_profit_50_usd,
        "stop_loss_150_usd": stop_loss_150_usd,
        "est_roundtrip_fee_usd": EST_IC_ROUNDTRIP_FEE_USD,
        "net_tp50_after_fee_usd": (
            round(max(0.0, take_profit_50_usd - EST_IC_ROUNDTRIP_FEE_USD), 2)
            if take_profit_50_usd is not None
            else None
        ),
        "fee_to_tp50_pct": (
            round((EST_IC_ROUNDTRIP_FEE_USD / take_profit_50_usd) * 100.0, 2)
            if (take_profit_50_usd is not None and take_profit_50_usd > 0.0)
            else None
        ),
        "wall_alignment": wall_alignment,
        "within_max_loss_budget": within_max_loss_budget,
        "liquidity_ok": len(issues) == 0,
        "liquidity_issues": issues,
    }


def compute_expected_move_and_spreads(
    spot: float | None,
    expiry_date: str,
    dte: int,
    option_snapshots: list[dict[str, Any]],
    atr14: float | None,
    *,
    rv20_pct: float | None = None,
    iv_percentile: float | None = None,
    call_wall: float | None = None,
    put_wall: float | None = None,
    profile: str = "tactical",
    max_loss_per_spread: float | None = None,
) -> dict[str, Any]:
    """Compute ATM straddle expected move vs realized move and defined-risk spread candidates."""
    if profile not in {"tactical", "income"}:
        raise ValueError(f"Invalid profile: {profile!r} (expected 'tactical' or 'income')")
    warnings: list[str] = []
    spot_val = _to_float(spot)
    rv20_val = _to_float(rv20_pct)
    ivp_val = _to_float(iv_percentile)
    call_wall_val = _to_float(call_wall)
    put_wall_val = _to_float(put_wall)
    if spot_val is None or spot_val <= 0.0:
        return {
            "expiry_date": expiry_date,
            "dte": dte,
            "atm_strike": None,
            "quote_quality": "missing",
            "straddle_em_usd": None,
            "straddle_em_pct": None,
            "scaled_em_085_usd": None,
            "atr_dte_est_usd": None,
            "em_to_atr_ratio": None,
            "realized_em_usd": None,
            "realized_em_source": "unavailable",
            "em_to_realized_ratio": None,
            "implied_vol_from_straddle_pct": None,
            "rv20_pct": _round_opt(rv20_val, 2),
            "iv_percentile": _round_opt(ivp_val, 2),
            "vol_pricing": "unavailable",
            "vol_regime": "unavailable",
            "spreads": [],
            "warnings": ["Valid positive spot price is required for expected move and spreads"],
        }

    normalized: list[dict[str, Any]] = []
    for row in option_snapshots:
        if not isinstance(row, dict):
            continue
        norm = _normalize_option_snapshot(row)
        if norm is not None:
            normalized.append(norm)

    by_strike: dict[float, dict[str, dict[str, Any]]] = {}
    calls: list[dict[str, Any]] = []
    puts: list[dict[str, Any]] = []
    for leg in normalized:
        by_strike.setdefault(leg["strike"], {})[leg["option_type"]] = leg
        if leg["option_type"] == "CALL":
            calls.append(leg)
        else:
            puts.append(leg)

    calls.sort(key=lambda c: c["strike"])
    puts.sort(key=lambda p: p["strike"])

    paired_strikes = [k for k, legs in by_strike.items() if "CALL" in legs and "PUT" in legs]
    atm_strike: float | None = None
    quote_quality = "missing"
    straddle_em_usd: float | None = None
    straddle_em_pct: float | None = None
    scaled_em_085_usd: float | None = None

    if paired_strikes:
        atm_strike = min(paired_strikes, key=lambda k: (abs(k - spot_val), k))
        atm_call = by_strike[atm_strike]["CALL"]
        atm_put = by_strike[atm_strike]["PUT"]

        leg_prices: list[float] = []
        used_fallback = False
        missing_leg = False
        for label, leg in (("CALL", atm_call), ("PUT", atm_put)):
            bid, ask, last = leg["bid"], leg["ask"], leg["last"]
            if bid is not None and ask is not None and bid > 0.0 and ask > 0.0 and ask >= bid:
                leg_prices.append((bid + ask) / 2.0)
            elif last is not None and last > 0.0:
                leg_prices.append(last)
                used_fallback = True
                warnings.append(
                    f"ATM {label} ({leg['code']}) missing live two-sided quote; fell back to last_price"
                )
            else:
                missing_leg = True
                warnings.append(f"ATM {label} ({leg['code']}) missing both bid/ask and last_price")

        if not missing_leg and len(leg_prices) == 2:
            straddle_em_usd = sum(leg_prices)
            straddle_em_pct = (straddle_em_usd / spot_val) * 100.0
            scaled_em_085_usd = straddle_em_usd * 0.85
            quote_quality = "last_trade_fallback" if used_fallback else "live_two_sided"
    else:
        warnings.append(f"No paired CALL+PUT strikes available for ATM straddle on {expiry_date}")

    atr_val = _to_float(atr14)
    if atr_val is not None and atr_val > 0.0:
        atr_dte_est_usd: float | None = atr_val * math.sqrt(max(1.0, float(dte) * 5.0 / 7.0))
    else:
        atr_dte_est_usd = None

    em_to_atr_ratio: float | None = None
    if straddle_em_usd is not None and atr_dte_est_usd is not None and atr_dte_est_usd > 0.0:
        em_to_atr_ratio = straddle_em_usd / atr_dte_est_usd

    # Apples-to-apples straddle-equivalent expected move from close-to-close realized vol (or calibrated 0.5x ATR)
    straddle_factor = math.sqrt(2.0 / math.pi)
    t_years = max(1.0, float(dte)) / 365.0
    realized_em_usd: float | None = None
    realized_em_source = "unavailable"
    if rv20_val is not None and rv20_val > 0.0:
        realized_em_usd = straddle_factor * spot_val * (rv20_val / 100.0) * math.sqrt(t_years)
        realized_em_source = "rv20_close_to_close"
    elif atr_dte_est_usd is not None and atr_dte_est_usd > 0.0:
        realized_em_usd = 0.50 * atr_dte_est_usd
        realized_em_source = "atr14_calibrated_050"

    implied_vol_from_straddle_pct: float | None = None
    if straddle_em_usd is not None and spot_val > 0.0:
        implied_vol_from_straddle_pct = (
            straddle_em_usd / (straddle_factor * spot_val * math.sqrt(t_years))
        ) * 100.0

    em_to_realized_ratio: float | None = None
    vol_pricing = "unavailable"
    if straddle_em_usd is not None and realized_em_usd is not None and realized_em_usd > 0.0:
        em_to_realized_ratio = straddle_em_usd / realized_em_usd
        if em_to_realized_ratio < 0.90:
            vol_pricing = "cheap"
        elif em_to_realized_ratio > 1.15:
            vol_pricing = "rich"
        else:
            vol_pricing = "fair"

    if vol_pricing == "unavailable":
        vol_regime = "unavailable"
    elif vol_pricing == "rich":
        vol_regime = "rich_vol_seller_favored"
    elif ivp_val is not None and ivp_val >= 70.0:
        vol_regime = "elevated_ivp_defined_risk_seller_viable"
    elif vol_pricing == "cheap":
        vol_regime = "cheap_vol_buyer_favored"
    else:
        vol_regime = "fair_vol_balanced"

    spreads: list[dict[str, Any]] = []

    if profile == "tactical":
        bull_call_long = _pick_closest_by_delta(calls, 0.50, 0.60, 0.42, 0.68)
        if bull_call_long is not None:
            higher_calls = [c for c in calls if c["strike"] > bull_call_long["strike"]]
            bull_call_short = _pick_closest_by_delta(higher_calls, 0.25, 0.35, 0.15, 0.45)
            if bull_call_short is not None:
                spreads.append(
                    _build_spread_candidate(
                        "bull_call_debit_spread",
                        False,
                        bull_call_long,
                        bull_call_short,
                        spot_val,
                        straddle_em_usd,
                        dte=dte,
                        max_loss_per_spread=max_loss_per_spread,
                    )
                )

        bear_put_long = _pick_closest_by_delta(puts, -0.60, -0.50, -0.68, -0.42)
        if bear_put_long is not None:
            lower_puts = [p for p in puts if p["strike"] < bear_put_long["strike"]]
            bear_put_short = _pick_closest_by_delta(lower_puts, -0.35, -0.25, -0.45, -0.15)
            if bear_put_short is not None:
                spreads.append(
                    _build_spread_candidate(
                        "bear_put_debit_spread",
                        False,
                        bear_put_long,
                        bear_put_short,
                        spot_val,
                        straddle_em_usd,
                        dte=dte,
                        max_loss_per_spread=max_loss_per_spread,
                    )
                )

        bull_put_short = _pick_closest_by_delta(puts, -0.25, -0.15, -0.32, -0.10)
        if bull_put_short is not None:
            lower_puts = sorted(
                [p for p in puts if p["strike"] < bull_put_short["strike"]],
                key=lambda p: p["strike"],
                reverse=True,
            )
            if lower_puts:
                spreads.append(
                    _build_spread_candidate(
                        "bull_put_credit_spread",
                        True,
                        _pick_adaptive_credit_wing(
                            bull_put_short,
                            lower_puts,
                            spot_val,
                            max_loss_usd=max_loss_per_spread,
                        ),
                        bull_put_short,
                        spot_val,
                        straddle_em_usd,
                        dte=dte,
                        max_loss_per_spread=max_loss_per_spread,
                        call_wall=call_wall_val,
                        put_wall=put_wall_val,
                    )
                )

        bear_call_short = _pick_closest_by_delta(calls, 0.15, 0.25, 0.10, 0.32)
        if bear_call_short is not None:
            higher_calls = sorted(
                [c for c in calls if c["strike"] > bear_call_short["strike"]],
                key=lambda c: c["strike"],
            )
            if higher_calls:
                spreads.append(
                    _build_spread_candidate(
                        "bear_call_credit_spread",
                        True,
                        _pick_adaptive_credit_wing(
                            bear_call_short,
                            higher_calls,
                            spot_val,
                            max_loss_usd=max_loss_per_spread,
                        ),
                        bear_call_short,
                        spot_val,
                        straddle_em_usd,
                        dte=dte,
                        max_loss_per_spread=max_loss_per_spread,
                        call_wall=call_wall_val,
                        put_wall=put_wall_val,
                    )
                )
    else:
        bull_put_sp: dict[str, Any] | None = None
        bear_call_sp: dict[str, Any] | None = None

        bull_put_short = _pick_income_short_leg(
            puts,
            -0.20,
            -0.10,
            -0.25,
            -0.08,
            is_put=True,
            wall=put_wall_val,
            spot=spot_val,
            scaled_em_085=scaled_em_085_usd,
        )
        if bull_put_short is not None:
            lower_puts = sorted(
                [p for p in puts if p["strike"] < bull_put_short["strike"]],
                key=lambda p: p["strike"],
                reverse=True,
            )
            if lower_puts:
                bull_put_sp = _build_spread_candidate(
                    "bull_put_credit_spread",
                    True,
                    _pick_adaptive_credit_wing(
                        bull_put_short,
                        lower_puts,
                        spot_val,
                        max_loss_usd=max_loss_per_spread,
                    ),
                    bull_put_short,
                    spot_val,
                    straddle_em_usd,
                    dte=dte,
                    max_loss_per_spread=max_loss_per_spread,
                    call_wall=call_wall_val,
                    put_wall=put_wall_val,
                )
                spreads.append(bull_put_sp)

        bear_call_short = _pick_income_short_leg(
            calls,
            0.10,
            0.20,
            0.08,
            0.25,
            is_put=False,
            wall=call_wall_val,
            spot=spot_val,
            scaled_em_085=scaled_em_085_usd,
        )
        if bear_call_short is not None:
            higher_calls = sorted(
                [c for c in calls if c["strike"] > bear_call_short["strike"]],
                key=lambda c: c["strike"],
            )
            if higher_calls:
                bear_call_sp = _build_spread_candidate(
                    "bear_call_credit_spread",
                    True,
                    _pick_adaptive_credit_wing(
                        bear_call_short,
                        higher_calls,
                        spot_val,
                        max_loss_usd=max_loss_per_spread,
                    ),
                    bear_call_short,
                    spot_val,
                    straddle_em_usd,
                    dte=dte,
                    max_loss_per_spread=max_loss_per_spread,
                    call_wall=call_wall_val,
                    put_wall=put_wall_val,
                )
                spreads.append(bear_call_sp)

        if (
            bull_put_sp is not None
            and bear_call_sp is not None
            and float(bull_put_sp["short_leg"]["strike"]) < float(bear_call_sp["short_leg"]["strike"])
        ):
            spreads.append(
                _build_iron_condor_candidate(
                    bull_put_sp,
                    bear_call_sp,
                    spot_val,
                    dte,
                    straddle_em_usd,
                    max_loss_per_spread,
                )
            )

    return {
        "expiry_date": expiry_date,
        "dte": dte,
        "atm_strike": atm_strike,
        "quote_quality": quote_quality,
        "straddle_em_usd": _round_opt(straddle_em_usd, 4),
        "straddle_em_pct": _round_opt(straddle_em_pct, 2),
        "scaled_em_085_usd": _round_opt(scaled_em_085_usd, 4),
        "atr_dte_est_usd": _round_opt(atr_dte_est_usd, 4),
        "em_to_atr_ratio": _round_opt(em_to_atr_ratio, 4),
        "realized_em_usd": _round_opt(realized_em_usd, 4),
        "realized_em_source": realized_em_source,
        "em_to_realized_ratio": _round_opt(em_to_realized_ratio, 4),
        "implied_vol_from_straddle_pct": _round_opt(implied_vol_from_straddle_pct, 2),
        "rv20_pct": _round_opt(rv20_val, 2),
        "iv_percentile": _round_opt(ivp_val, 2),
        "vol_pricing": vol_pricing,
        "vol_regime": vol_regime,
        "spreads": spreads,
        "warnings": warnings,
    }
