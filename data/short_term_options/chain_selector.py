"""Option chain expiry filtering and two-tier/adaptive strike sampling."""

from __future__ import annotations

from datetime import date
from typing import Any

from .moomoo_client import _parse_date_prefix, _to_float


def _is_clean_step(val: float, step: float) -> bool:
    return abs(val - round(val / step) * step) < 1e-6


def _sample_outer_strikes(candidates_outward: list[float], count: int) -> list[float]:
    """Sample `count` outer strikes spanning full width, preferring $5/$2 clean increments."""
    if count <= 0 or not candidates_outward:
        return []
    if len(candidates_outward) <= count:
        return list(candidates_outward)
    if count == 1:
        return [candidates_outward[len(candidates_outward) // 2]]

    n = len(candidates_outward)
    chosen: list[float] = []
    seen: set[float] = set()
    for i in range(count):
        idx = round(i * (n - 1) / float(count - 1))
        # Prefer adjacent clean integer/$2/$5 increment when spacing is dense ($1)
        best_idx = idx
        best_clean = -1
        for probe in (idx, max(0, idx - 1), min(n - 1, idx + 1)):
            val = candidates_outward[probe]
            if val in seen:
                continue
            clean_score = 2 if _is_clean_step(val, 5.0) else (1 if _is_clean_step(val, 2.0) else 0)
            if clean_score > best_clean:
                best_clean = clean_score
                best_idx = probe
        pick = candidates_outward[best_idx]
        if pick not in seen:
            chosen.append(pick)
            seen.add(pick)

    if len(chosen) < count:
        for val in candidates_outward:
            if val not in seen:
                chosen.append(val)
                seen.add(val)
                if len(chosen) == count:
                    break
    return chosen


def _sample_balanced_wings(puts: list[float], calls: list[float], budget: int) -> list[float]:
    """Split budget evenly across put/call wings while reallocating any unused wing quota."""
    if budget <= 0:
        return []
    p_bud = min(len(puts), budget // 2)
    c_bud = min(len(calls), budget - p_bud)
    rem = budget - p_bud - c_bud
    if rem > 0 and len(puts) > p_bud:
        add_p = min(rem, len(puts) - p_bud)
        p_bud += add_p
        rem -= add_p
    if rem > 0 and len(calls) > c_bud:
        c_bud += min(rem, len(calls) - c_bud)
    return _sample_outer_strikes(puts, p_bud) + _sample_outer_strikes(calls, c_bud)


def _sample_income_side_strikes(
    near_strikes: list[float],
    far_strikes: list[float],
    budget: int,
) -> list[float]:
    """Allocate ~70% of side budget to near-OTM (1%-7%) and ~30% to far-OTM (7%-12%)."""
    near_budget = max(1, round(budget * 0.70)) if near_strikes else 0
    far_budget = budget - near_budget
    if len(near_strikes) < near_budget:
        far_budget += near_budget - len(near_strikes)
        near_budget = len(near_strikes)
    if len(far_strikes) < far_budget:
        extra_near = min(len(near_strikes) - near_budget, far_budget - len(far_strikes))
        near_budget += max(0, extra_near)
        far_budget = len(far_strikes)
    return _sample_outer_strikes(near_strikes, near_budget) + _sample_outer_strikes(
        far_strikes, far_budget
    )


def select_target_option_contracts(
    chain_items: list[dict[str, Any]],
    spot: float | None,
    as_of_date: date,
    min_dte: int,
    max_dte: int,
    max_expiries: int,
    max_strikes_per_expiry: int = 24,
    *,
    profile: str = "tactical",
    prefer_friday: bool | None = None,
) -> dict[str, Any]:
    """Filter STANDARD contracts by DTE window (preferring Friday in income mode) and strike sampling."""
    if profile not in {"tactical", "income"}:
        raise ValueError(f"Invalid profile: {profile!r} (expected 'tactical' or 'income')")
    use_prefer_friday = (profile == "income") if prefer_friday is None else bool(prefer_friday)
    warnings: list[str] = []
    by_expiry: dict[str, list[dict[str, Any]]] = {}

    for row in chain_items:
        if not isinstance(row, dict):
            continue
        if str(row.get("option_standard_type") or "").strip().upper() != "STANDARD":
            continue
        strike_time = str(row.get("strike_time") or "").strip()
        exp_date = _parse_date_prefix(strike_time)
        if exp_date is None:
            continue
        dte = (exp_date - as_of_date).days
        strike = _to_float(row.get("strike_price"))
        code = str(row.get("code") or "").strip()
        if not code or strike is None or strike <= 0.0:
            continue
        by_expiry.setdefault(exp_date.isoformat(), []).append(
            {
                "code": code,
                "strike_price": strike,
                "strike_time": exp_date.isoformat(),
                "dte": dte,
                "option_type": str(row.get("option_type") or "").strip().upper(),
                "expiration_cycle": row.get("expiration_cycle"),
            }
        )

    in_window = [
        (exp, rows[0]["dte"])
        for exp, rows in by_expiry.items()
        if min_dte <= rows[0]["dte"] <= max_dte
    ]
    in_window.sort(key=lambda pair: (pair[1], pair[0]))

    fallback_used = False
    if in_window:
        if use_prefer_friday:
            fridays = [pair for pair in in_window if date.fromisoformat(pair[0]).weekday() == 4]
            non_fridays = [pair for pair in in_window if date.fromisoformat(pair[0]).weekday() != 4]
            chosen_expiries = (fridays + non_fridays)[:max_expiries]
        else:
            chosen_expiries = in_window[:max_expiries]
    else:
        positive_dte = [(exp, rows[0]["dte"]) for exp, rows in by_expiry.items() if rows[0]["dte"] >= 1]
        positive_dte.sort(key=lambda pair: (pair[1], pair[0]))
        chosen_expiries = positive_dte[:max_expiries]
        if chosen_expiries:
            fallback_used = True
            warnings.append(
                f"No STANDARD expiries in [{min_dte}, {max_dte}] DTE; fell back to nearest >= 1 DTE expiry: "
                + ", ".join(f"{exp} ({dte}d)" for exp, dte in chosen_expiries)
            )
        else:
            warnings.append(f"No STANDARD expiries found in [{min_dte}, {max_dte}] DTE or >= 1 DTE")

    spot_val = _to_float(spot)
    selected_by_expiry: dict[str, dict[str, Any]] = {}
    all_codes: list[str] = []

    for exp, dte in chosen_expiries:
        rows = by_expiry[exp]
        unique_strikes = sorted({r["strike_price"] for r in rows})
        if spot_val is not None and spot_val > 0.0:
            ranked_strikes = sorted(unique_strikes, key=lambda k: (abs(k - spot_val), k))
            nearest = ranked_strikes[:max_strikes_per_expiry]
            half_span_pct = (max(nearest) - min(nearest)) / (2.0 * spot_val) if len(nearest) >= 2 else 1.0
            if len(unique_strikes) <= max_strikes_per_expiry:
                keep_strikes = set(nearest)
            elif profile == "income" and spot_val >= 300.0:
                core_n = min(4, max(2, max_strikes_per_expiry // 6))
                core = ranked_strikes[:core_n]
                keep_set = set(core)
                rem = max_strikes_per_expiry - len(keep_set)

                near_five = sorted(
                    [
                        k
                        for k in unique_strikes
                        if (spot_val * 0.93) <= k <= (spot_val * 1.07)
                        and _is_clean_step(k, 5.0)
                        and k not in keep_set
                    ]
                )
                if near_five:
                    if len(near_five) <= rem:
                        keep_set.update(near_five)
                    else:
                        near_five_puts = sorted([k for k in near_five if k < spot_val], reverse=True)
                        near_five_calls = sorted([k for k in near_five if k >= spot_val])
                        keep_set.update(_sample_balanced_wings(near_five_puts, near_five_calls, rem))

                if len(keep_set) < max_strikes_per_expiry:
                    rem_far = max_strikes_per_expiry - len(keep_set)
                    far_five_puts = sorted(
                        [
                            k
                            for k in unique_strikes
                            if (spot_val * 0.88) <= k < (spot_val * 0.93)
                            and _is_clean_step(k, 5.0)
                            and k not in keep_set
                        ],
                        reverse=True,
                    )
                    far_five_calls = sorted(
                        [
                            k
                            for k in unique_strikes
                            if (spot_val * 1.07) < k <= (spot_val * 1.12)
                            and _is_clean_step(k, 5.0)
                            and k not in keep_set
                        ]
                    )
                    keep_set.update(_sample_balanced_wings(far_five_puts, far_five_calls, rem_far))

                if len(keep_set) < max_strikes_per_expiry:
                    for k in ranked_strikes:
                        if k not in keep_set:
                            keep_set.add(k)
                            if len(keep_set) == max_strikes_per_expiry:
                                break
                keep_strikes = keep_set
            elif profile == "income":
                core_n = min(6, max(2, max_strikes_per_expiry // 4))
                core = ranked_strikes[:core_n]
                keep_set = set(core)
                rem = max_strikes_per_expiry - len(keep_set)
                min_core = min(core)
                max_core = max(core)

                put_budget = rem // 2
                call_budget = rem - put_budget

                near_puts = sorted([k for k in unique_strikes if (spot_val * 0.93) <= k < min_core], reverse=True)
                far_puts = sorted([k for k in unique_strikes if (spot_val * 0.88) <= k < (spot_val * 0.93)], reverse=True)
                keep_set.update(_sample_income_side_strikes(near_puts, far_puts, put_budget))

                near_calls = sorted([k for k in unique_strikes if max_core < k <= (spot_val * 1.07)])
                far_calls = sorted([k for k in unique_strikes if (spot_val * 1.07) < k <= (spot_val * 1.12)])
                keep_set.update(_sample_income_side_strikes(near_calls, far_calls, call_budget))

                if len(keep_set) < max_strikes_per_expiry:
                    for k in ranked_strikes:
                        if k not in keep_set:
                            keep_set.add(k)
                            if len(keep_set) == max_strikes_per_expiry:
                                break
                keep_strikes = keep_set
            elif half_span_pct >= 0.035:
                keep_strikes = set(nearest)
            else:
                core_n = min(10, max(2, max_strikes_per_expiry // 2))
                core = ranked_strikes[:core_n]
                keep_set = set(core)
                rem = max_strikes_per_expiry - len(keep_set)
                min_core = min(core)
                max_core = max(core)
                put_band = sorted([k for k in unique_strikes if (spot_val * 0.90) <= k < min_core], reverse=True)
                if len(put_band) < (rem // 2):
                    put_band = sorted([k for k in unique_strikes if k < min_core], reverse=True)
                call_band = sorted([k for k in unique_strikes if max_core < k <= (spot_val * 1.10)])
                if len(call_band) < (rem - rem // 2):
                    call_band = sorted([k for k in unique_strikes if k > max_core])

                put_budget = rem // 2
                call_budget = rem - put_budget
                keep_set.update(_sample_outer_strikes(put_band, put_budget))
                keep_set.update(_sample_outer_strikes(call_band, call_budget))
                if len(keep_set) < max_strikes_per_expiry:
                    for k in ranked_strikes:
                        if k not in keep_set:
                            keep_set.add(k)
                            if len(keep_set) == max_strikes_per_expiry:
                                break
                keep_strikes = keep_set
        else:
            mid_idx = max(0, (len(unique_strikes) - max_strikes_per_expiry) // 2)
            keep_strikes = set(unique_strikes[mid_idx : mid_idx + max_strikes_per_expiry])
        kept_contracts = [r for r in rows if r["strike_price"] in keep_strikes]
        kept_contracts.sort(key=lambda r: (r["strike_price"], r["option_type"]))
        codes = [r["code"] for r in kept_contracts]
        all_codes.extend(codes)
        selected_by_expiry[exp] = {
            "expiry_date": exp,
            "dte": dte,
            "strike_count": len(keep_strikes),
            "contract_count": len(kept_contracts),
            "codes": codes,
            "contracts": kept_contracts,
        }

    return {
        "selected_expiries": [exp for exp, _ in chosen_expiries],
        "expiries_detail": selected_by_expiry,
        "all_codes": all_codes,
        "fallback_used": fallback_used,
        "warnings": warnings,
    }
