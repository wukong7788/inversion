"""Weekly-income candidate timing/holiday S-A-B grading, ranking, and compact text summary formatter."""

from __future__ import annotations

import math
from typing import Any


def format_strikes_summary(sp: dict[str, Any]) -> str:
    """Format short/long leg strike labels compactly across spread types."""
    if sp.get("strategy") == "iron_condor":
        ps = sp["put_short_leg"]["strike"]
        pl = sp["put_long_leg"]["strike"]
        cs = sp["call_short_leg"]["strike"]
        cl = sp["call_long_leg"]["strike"]
        return f"{ps}/{pl}P + {cs}/{cl}C"
    short_k = sp["short_leg"]["strike"]
    long_k = sp["long_leg"]["strike"]
    if sp.get("strategy") == "bull_put_credit_spread":
        return f"{short_k}/{long_k}P"
    if sp.get("strategy") == "bear_call_credit_spread":
        return f"{short_k}/{long_k}C"
    return f"L={long_k}/S={short_k}"


def _compact_leg_summary(leg: dict[str, Any], role: str) -> dict[str, Any]:
    return {
        "role": role,
        "code": leg.get("code"),
        "strike": leg.get("strike"),
        "delta": leg.get("delta"),
        "bid": leg.get("bid"),
        "ask": leg.get("ask"),
        "oi": leg.get("oi"),
        "iv": leg.get("iv"),
    }


def _extract_legs_detail(sp: dict[str, Any]) -> list[dict[str, Any]]:
    if sp.get("strategy") == "iron_condor":
        return [
            _compact_leg_summary(sp["put_long_leg"], "put_long"),
            _compact_leg_summary(sp["put_short_leg"], "put_short"),
            _compact_leg_summary(sp["call_short_leg"], "call_short"),
            _compact_leg_summary(sp["call_long_leg"], "call_long"),
        ]
    return [
        _compact_leg_summary(sp["short_leg"], "short"),
        _compact_leg_summary(sp["long_leg"], "long"),
    ]


def _finite_float(val: Any) -> float | None:
    if isinstance(val, bool) or not isinstance(val, (int, float)):
        return None
    f = float(val)
    return f if math.isfinite(f) else None


def evaluate_income_timing(
    strategy: str,
    technicals: dict[str, Any],
    holiday_tailwind: bool,
) -> tuple[list[str], list[str]]:
    """Classify mean-reversion/holiday tailwinds vs chasing/falling-knife headwinds for weekly income."""
    tailwinds: list[str] = []
    headwinds: list[str] = []
    if holiday_tailwind:
        tailwinds.append("holiday_short_week_theta_tailwind")

    ret1d = _finite_float(technicals.get("ret_1d_pct"))
    ret5d = _finite_float(technicals.get("ret_5d_pct"))
    rsi14 = _finite_float(technicals.get("rsi14"))
    atr14_pct = _finite_float(technicals.get("atr14_pct"))
    trend = technicals.get("trend_alignment")

    if strategy == "bear_call_credit_spread":
        rallied_1d = ret1d is not None and (
            ret1d >= 1.2 or (atr14_pct is not None and atr14_pct > 0.0 and ret1d >= 0.7 * atr14_pct)
        )
        rallied_trend = (ret5d is not None and ret5d >= 2.5) or (rsi14 is not None and rsi14 >= 60.0)
        if rallied_1d or rallied_trend:
            tailwinds.append("bear_call_post_rally_tailwind")
        oversold_dump = (ret1d is not None and ret1d <= -1.5) or (
            rsi14 is not None and rsi14 <= 40.0 and (ret1d is None or ret1d <= -0.5)
        )
        if oversold_dump:
            headwinds.append("bear_call_oversold_bounce_risk")
    elif strategy == "bull_put_credit_spread":
        pulled_back = ret1d is not None and (
            ret1d <= -1.2 or (atr14_pct is not None and atr14_pct > 0.0 and ret1d <= -0.7 * atr14_pct)
        )
        if pulled_back and trend != "bearish" and (rsi14 is None or rsi14 >= 32.0):
            tailwinds.append("bull_put_pullback_support_tailwind")
        knife = (ret1d is not None and ret1d <= -3.0) or (
            trend == "bearish" and ret1d is not None and ret1d <= -1.5
        )
        if knife:
            headwinds.append("bull_put_falling_knife_risk")
    elif strategy == "iron_condor":
        if trend == "mixed" and (ret1d is None or abs(ret1d) <= 1.0):
            tailwinds.append("iron_condor_rangebound_tailwind")
        if ret1d is not None and abs(ret1d) >= 2.5:
            headwinds.append("iron_condor_trending_shock_risk")

    return tailwinds, headwinds


def _assign_income_grade(
    sp: dict[str, Any],
    ivp: float | None,
    tailwinds: list[str],
    headwinds: list[str],
) -> str:
    strategy = sp.get("strategy")
    wall = sp.get("wall_alignment")
    pop = float(sp.get("pop_est_pct") or 0.0)
    cw = float(sp.get("credit_to_width_pct") or 0.0)
    mid = float(sp.get("mid_price") or 0.0)
    em_ratio = _finite_float(sp.get("short_distance_em_ratio"))
    ivp_val = _finite_float(ivp)
    ivp_ok = ivp_val is not None and ivp_val >= 55.0

    if strategy == "iron_condor":
        if (
            wall == "outside_both_walls"
            and pop >= 72.0
            and cw >= 20.0
            and mid >= 0.60
            and ivp_ok
            and len(tailwinds) >= 1
            and len(headwinds) == 0
        ):
            return "S"
        if pop >= 68.0 and len(headwinds) == 0:
            return "A"
        return "B"

    outside_wall = wall in {"outside_put_wall", "outside_call_wall"}
    outside_em = em_ratio is not None and float(em_ratio) >= 1.0
    if (
        outside_wall
        and outside_em
        and pop >= 82.0
        and cw >= 14.0
        and mid >= 0.30
        and ivp_ok
        and len(tailwinds) >= 1
        and len(headwinds) == 0
    ):
        return "S"
    if pop >= 80.0 and len(headwinds) == 0:
        return "A"
    return "B"


def build_income_candidates(
    symbol_results: dict[str, dict[str, Any]],
    *,
    max_loss_per_spread: float,
) -> list[dict[str, Any]]:
    """Build S/A/B-graded weekly income candidates with fee, timing, and holiday checks."""
    candidates: list[dict[str, Any]] = []
    grade_rank_map = {"S": 3, "A": 2, "B": 1}

    for sym, sym_data in symbol_results.items():
        if sym_data.get("earnings_in_window"):
            continue
        spot_obj = sym_data.get("spot") or {}
        spot_val = spot_obj.get("spot_price")
        ext_gap_pct = spot_obj.get("extended_gap_pct")
        ivp = (sym_data.get("volatility_overview") or {}).get("iv_percentile")
        technicals = sym_data.get("technicals") or {}

        for exp_an in sym_data.get("expiry_analyses") or []:
            expiry_date = exp_an.get("expiry_date")
            dte = exp_an.get("dte")
            vol_regime = exp_an.get("vol_regime")
            holiday_tailwind = bool(exp_an.get("holiday_theta_tailwind"))
            holiday_bonus_days = exp_an.get("holiday_theta_bonus_days")

            for sp in exp_an.get("spreads") or []:
                if sp.get("type") != "credit" or not sp.get("liquidity_ok"):
                    continue
                if sp.get("within_max_loss_budget") is False:
                    continue
                is_ic = sp.get("strategy") == "iron_condor"
                mid = sp.get("mid_price")
                nat = sp.get("natural_price")
                pop = sp.get("pop_est_pct")
                cw = sp.get("credit_to_width_pct")
                max_loss = sp.get("max_loss_usd")
                max_profit = sp.get("max_profit_usd")
                tp50 = sp.get("take_profit_50_usd")
                net_tp50 = sp.get("net_tp50_after_fee_usd")
                fee_pct = sp.get("fee_to_tp50_pct")
                wk_ror = sp.get("weekly_ror_pct")
                min_mid = 0.50 if is_ic else 0.25
                min_pop = 65.0 if is_ic else 75.0
                if (
                    mid is None
                    or mid < min_mid
                    or nat is None
                    or nat <= 0.0
                    or pop is None
                    or pop < min_pop
                    or cw is None
                    or cw < 10.0
                    or max_loss is None
                    or max_loss > max_loss_per_spread
                    or fee_pct is None
                    or fee_pct > 25.0
                ):
                    continue

                tailwinds, headwinds = evaluate_income_timing(
                    sp["strategy"],
                    technicals,
                    holiday_tailwind,
                )
                grade = _assign_income_grade(sp, ivp, tailwinds, headwinds)
                wall = sp.get("wall_alignment")
                wall_bonus = (
                    2
                    if wall in {"outside_put_wall", "outside_call_wall", "outside_both_walls"}
                    else 0
                )
                vol_bonus = (
                    1
                    if vol_regime in {"rich_vol_seller_favored", "elevated_ivp_defined_risk_seller_viable"}
                    else 0
                )

                candidates.append(
                    {
                        "symbol": sym,
                        "expiry_date": expiry_date,
                        "dte": dte,
                        "spot_price": spot_val,
                        "extended_gap_pct": ext_gap_pct,
                        "iv_percentile": ivp,
                        "vol_regime": vol_regime,
                        "strategy": sp["strategy"],
                        "grade": grade,
                        "strikes_summary": format_strikes_summary(sp),
                        "width": sp.get("width"),
                        "mid_price": mid,
                        "natural_price": nat,
                        "credit_to_width_pct": cw,
                        "max_profit_usd": max_profit,
                        "max_loss_usd": max_loss,
                        "ror_pct": sp.get("ror_pct"),
                        "weekly_ror_pct": wk_ror,
                        "pop_est_pct": pop,
                        "take_profit_50_usd": tp50,
                        "est_roundtrip_fee_usd": sp.get("est_roundtrip_fee_usd"),
                        "net_tp50_after_fee_usd": net_tp50,
                        "fee_to_tp50_pct": fee_pct,
                        "stop_loss_150_usd": sp.get("stop_loss_150_usd"),
                        "wall_alignment": wall,
                        "timing_tailwinds": tailwinds,
                        "timing_headwinds": headwinds,
                        "holiday_theta_tailwind": holiday_tailwind,
                        "holiday_theta_bonus_days": holiday_bonus_days,
                        "legs_detail": _extract_legs_detail(sp),
                        "suggested_contracts": 1,
                        "projected_tp50_total_usd": tp50,
                        "_sort_key": (
                            grade_rank_map[grade],
                            wall_bonus,
                            len(tailwinds) - len(headwinds),
                            vol_bonus,
                            min(float(wk_ror or 0.0), 25.0),
                            float(pop),
                            -float(max_loss),
                        ),
                    }
                )

    candidates.sort(key=lambda item: item["_sort_key"], reverse=True)
    for item in candidates:
        item.pop("_sort_key", None)
    return candidates


def format_scan_text(scan_output: dict[str, Any]) -> str:
    """Format scan output into a concise, decision-oriented text report."""
    mode = str(scan_output.get("mode") or "full")
    profile = str(scan_output.get("profile") or "tactical")
    max_loss_budget = scan_output.get("max_loss_per_spread_usd")
    budget_part = f" | MaxLoss: ${max_loss_budget:g}" if max_loss_budget is not None else ""
    lines: list[str] = [
        f"Short-Term Options Scan | As-Of: {scan_output['as_of_date']} ({scan_output['timezone']}) "
        f"| Mode: {mode} | Profile: {profile}{budget_part} | DTE: [{scan_output['min_dte']}, {scan_output['max_dte']}] | Max Expiries: {scan_output['max_expiries']}"
    ]
    if scan_output.get("warnings"):
        lines.append("Top-level warnings:")
        for w in scan_output["warnings"]:
            lines.append(f"  - {w}")

    radar = scan_output.get("event_risk_radar", {})
    lines.append(
        f"\nEvent Risk Radar ({radar.get('window_start')} .. {radar.get('window_end')}):"
    )
    earnings = radar.get("earnings") or []
    macro = radar.get("macro_events") or []
    us_holidays = radar.get("us_holidays") or []
    lines.append(f"  Earnings ({len(earnings)}):")
    for e in earnings:
        lines.append(f"    - {e['code']} {e['date']} (D+{e['days_away']}) {e.get('session') or ''}")
    if us_holidays:
        lines.append(f"  US Market Holidays ({len(us_holidays)}):")
        for h in us_holidays:
            lines.append(f"    - {h['date']} (D+{h['days_away']}) [{h['type']}] {h['name']}")
    lines.append(f"  US Macro ({len(macro)}):")
    for m in macro[:10]:
        time_part = f" {m['time_et']}" if m.get("time_et") else ""
        lines.append(f"    - {m['date']}{time_part} [star={m.get('star')}] {m['title']}")

    if mode == "quick":
        lines.append(
            "\nQuick Pre-Screen Summary (Spot | 1D/5D% | IV | IVR/IVP | RV20 | HV30 | RSI14 | ATR14% | RVOL | Trend | Earnings):"
        )
        for sym in scan_output.get("symbols", []):
            data = scan_output["results"][sym]
            spot = data["spot"]
            vol = data["volatility_overview"]
            tech = data["technicals"]
            hvs = vol.get("historical_volatilities") or {}
            hv30 = hvs.get("30") or hvs.get("30D") or hvs.get("20")
            earn_days = [f"D+{e['days_away']}" for e in data.get("earnings_in_window", [])]
            earn_str = ",".join(earn_days) if earn_days else "-"
            lines.append(
                f"  - {sym:<5} Spot={spot.get('spot_price')} | "
                f"1D/5D={tech.get('ret_1d_pct')}%/{tech.get('ret_5d_pct')}% | "
                f"IV={vol.get('iv')} IVR={vol.get('iv_rank')} IVP={vol.get('iv_percentile')} RV20={tech.get('rv20_pct')}% HV30={hv30} | "
                f"RSI14={tech.get('rsi14')} ATR={tech.get('atr14_pct')}% RVOL={tech.get('rvol')} "
                f"Trend={tech.get('trend_alignment')} | Earn={earn_str}"
            )
            for w in data.get("warnings") or []:
                lines.append(f"      warn: {w}")
        return "\n".join(lines)

    for sym in scan_output.get("symbols", []):
        data = scan_output["results"][sym]
        spot = data["spot"]
        vol = data["volatility_overview"]
        tech = data["technicals"]
        gex = data["gex"]
        oid = data["oi_delta"]

        ext_part = (
            f", after={spot.get('after_price')} ({spot.get('extended_gap_pct')}%)"
            if spot.get("after_price") is not None
            else ""
        )
        lines.append(f"\n=== {data['code']} ===")
        lines.append(
            f"Spot: {spot.get('spot_price')} (bid={spot.get('bid_price')}, ask={spot.get('ask_price')}"
            f"{ext_part}, update={spot.get('update_time')})"
        )
        lines.append(
            f"Vol: IV={vol.get('iv')}, IVR={vol.get('iv_rank')}, IVP={vol.get('iv_percentile')}, "
            f"HV={vol.get('historical_volatilities')}"
        )
        lines.append(
            f"Tech: trend={tech.get('trend_alignment')}, RSI14={tech.get('rsi14')}, "
            f"ATR14={tech.get('atr14')} ({tech.get('atr14_pct')}%), RVOL={tech.get('rvol')}, "
            f"ret1d={tech.get('ret_1d_pct')}%, ret5d={tech.get('ret_5d_pct')}%"
        )
        lines.append(
            f"Levels: GEX call_wall={gex.get('call_wall_strike')}, put_wall={gex.get('put_wall_strike')} | "
            f"OI delta ({oid.get('latest_date')} vs {oid.get('prev_date')}): "
            f"call={oid.get('call_oi_delta')}, put={oid.get('put_oi_delta')}, pcr={oid.get('pcr_oi')}"
        )
        for exp_an in data.get("expiry_analyses", []):
            hol_part = (
                f" [HolidayTheta:+{exp_an.get('holiday_theta_bonus_days')}d]"
                if exp_an.get("holiday_theta_tailwind")
                else ""
            )
            lines.append(
                f"  Expiry {exp_an['expiry_date']} ({exp_an['dte']} DTE){hol_part}: "
                f"ATM={exp_an['atm_strike']} EM=${exp_an['straddle_em_usd']} ({exp_an['straddle_em_pct']}%) "
                f"[{exp_an['quote_quality']}], RV_EM=${exp_an.get('realized_em_usd')}, "
                f"EM/RV={exp_an.get('em_to_realized_ratio')} ({exp_an['vol_pricing']} | {exp_an.get('vol_regime')}), "
                f"ATR_DTE=${exp_an['atr_dte_est_usd']}"
            )
            for sp in exp_an.get("spreads", []):
                liq = "OK" if sp["liquidity_ok"] else f"REJECT({','.join(sp['liquidity_issues'])})"
                credit_extra = ""
                if sp.get("type") == "credit":
                    credit_extra = f" C/W={sp.get('credit_to_width_pct')}%"
                    if sp.get("pop_est_pct") is not None:
                        credit_extra += f" PoP={sp['pop_est_pct']}%"
                    if sp.get("weekly_ror_pct") is not None:
                        credit_extra += f" WkRoR={sp['weekly_ror_pct']}%"
                    if sp.get("take_profit_50_usd") is not None:
                        credit_extra += f" TP50=${sp['take_profit_50_usd']}"
                    if sp.get("net_tp50_after_fee_usd") is not None:
                        credit_extra += f"(net=${sp['net_tp50_after_fee_usd']})"
                    if sp.get("max_loss_usd") is not None:
                        credit_extra += f" MaxLoss=${sp['max_loss_usd']}"
                    if sp.get("wall_alignment"):
                        credit_extra += f" wall={sp['wall_alignment']}"
                if sp.get("strategy") == "iron_condor":
                    legs_label = format_strikes_summary(sp)
                    be_str = f"{sp.get('breakeven_low')}..{sp.get('breakeven_high')}"
                else:
                    legs_label = f"L={sp['long_leg']['strike']} / S={sp['short_leg']['strike']}"
                    be_str = f"{sp['breakeven']}"
                lines.append(
                    f"    - {sp['strategy']}: {legs_label} "
                    f"w={sp.get('width')} mid={sp['mid_price']} nat={sp['natural_price']} BE={be_str} "
                    f"RoR={sp['ror_pct']}%{credit_extra} [{liq}]"
                )
        if data.get("warnings"):
            lines.append("  Warnings:")
            for w in data["warnings"]:
                lines.append(f"    - {w}")

    if profile == "income" and mode == "full":
        income_cands = scan_output.get("income_candidates") or []
        lines.append("\nWeekly Income Top Candidates (S/A/B Graded | No Earnings | Liq OK | Fee <= 25% | Budget OK):")
        if not income_cands:
            lines.append("  - (No qualifying weekly income spreads matched all filters — recommend 观望 / $0 this week)")
        else:
            for c in income_cands[:12]:
                tags = c.get("timing_tailwinds") or []
                risks = c.get("timing_headwinds") or []
                timing_str = ",".join(tags) if tags else "neutral"
                if risks:
                    timing_str += f" | risk:{','.join(risks)}"
                legs_brief = " ; ".join(
                    f"{l['role']}@{l['strike']}({l.get('bid')}/{l.get('ask')},d={l.get('delta')},oi={l.get('oi')})"
                    for l in c.get("legs_detail") or []
                )
                lines.append(
                    f"  - [{c['grade']}] {c['symbol']} {c['expiry_date']} ({c['dte']}d) | {c['strategy']} {c['strikes_summary']} | "
                    f"Mid={c['mid_price']} Nat={c['natural_price']} C/W={c['credit_to_width_pct']}% "
                    f"PoP={c['pop_est_pct']}% WkRoR={c['weekly_ror_pct']}% "
                    f"NetTP50=${c.get('net_tp50_after_fee_usd')} (fee {c.get('fee_to_tp50_pct')}%) "
                    f"MaxLoss=${c['max_loss_usd']} wall={c.get('wall_alignment')} timing=[{timing_str}]"
                )
                if legs_brief:
                    lines.append(f"      legs: {legs_brief}")

    return "\n".join(lines)
