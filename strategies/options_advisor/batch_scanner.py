"""Single-symbol context preparation, evaluation, failure isolation, and persistence for Options Advisor batch scans."""

from __future__ import annotations

import json
import time
import uuid
from datetime import datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any, Callable
from zoneinfo import ZoneInfo

from data.ib_snapshot import fetch_account_snapshot, mask_account_id, merge_ib_context
from .data import live_snapshot, load_fixture, local_daily
from .engine import RULES_VERSION, _bars, _completed_date, analyze_snapshot
from .report import _json, _text, markdown

ROUND_TRIP_FEE_FORMULA = "fee_per_contract_per_side_usd × legs × 2 × quantity"


def filter_enabled_symbols(
    symbols_config: list[dict[str, Any]],
    symbols_filter: list[str] | None = None,
    limit: int | None = None,
) -> list[dict[str, Any]]:
    """Filter configured symbols by enabled flag, optional symbol whitelist, and limit."""
    enabled_items = [item for item in symbols_config if item.get("enabled", True)]
    if symbols_filter:
        filter_set = {s.strip().upper() for s in symbols_filter if s.strip()}
        enabled_items = [item for item in enabled_items if item["symbol"].upper() in filter_set]
    if limit is not None and limit > 0:
        enabled_items = enabled_items[:limit]
    return enabled_items


def acquire_ib_snapshot_and_summary(
    *,
    offline: bool,
    no_ib: bool,
    account_env: str,
    selected_account: str | None,
    fetched_at: str,
    stats: dict[str, int],
    fetch_account_snapshot_fn: Callable[..., dict[str, Any]] = fetch_account_snapshot,
    mask_account_id_fn: Callable[[str | None], str] = mask_account_id,
) -> tuple[dict[str, Any] | None, dict[str, Any], list[dict[str, Any]]]:
    """Fetch shared IBKR account snapshot once (when enabled) and build account_summary."""
    ib_timings: list[dict[str, Any]] = []
    ib_snapshot: dict[str, Any] | None = None

    if not offline and not no_ib:
        ib_start = time.monotonic()
        stats["ib_connections"] += 1
        ib_snapshot = fetch_account_snapshot_fn(
            env=account_env,
            account=selected_account,
            timeout=10.0,
        )
        ib_elapsed = round(time.monotonic() - ib_start, 6)
        ib_timings.append({
            "step": "ib_account_snapshot",
            "source": f"IBKR {account_env} ({ib_snapshot.get('connection', {}).get('host', '127.0.0.1')})",
            "elapsed_seconds": ib_elapsed,
            "status": "success" if ib_snapshot.get("ok") else "failed",
        })

    if ib_snapshot:
        acc_data = ib_snapshot.get("account", {})
        account_summary: dict[str, Any] = {
            "account_id_masked": ib_snapshot.get("connection", {}).get("maskedAccountId", "UNKNOWN"),
            "account_status": ib_snapshot.get("account_status", "ok" if ib_snapshot.get("ok") else "failed"),
            "positions_status": ib_snapshot.get("positions_status", "ok" if ib_snapshot.get("ok") else "failed"),
            "source_asof": ib_snapshot.get("source_asof"),
            "fetched_at": ib_snapshot.get("fetched_at", fetched_at),
            "net_liquidation": acc_data.get("net_liquidation"),
            "total_cash_value": acc_data.get("total_cash_value"),
            "available_funds": acc_data.get("available_funds"),
            "excess_liquidity": acc_data.get("excess_liquidity"),
            "init_margin_req": acc_data.get("init_margin_req"),
            "maint_margin_req": acc_data.get("maint_margin_req"),
            "buying_power": acc_data.get("buying_power"),
            "currency": acc_data.get("currency", "USD"),
            "by_currency": acc_data.get("by_currency", {}),
            "warnings": ib_snapshot.get("warnings", []),
        }
    else:
        status_desc = "offline" if offline else "skipped"
        account_summary = {
            "account_id_masked": mask_account_id_fn(selected_account) if selected_account else "NOT_CONNECTED",
            "account_status": status_desc,
            "positions_status": status_desc,
            "source_asof": None,
            "fetched_at": fetched_at,
            "net_liquidation": None,
            "total_cash_value": None,
            "available_funds": None,
            "excess_liquidity": None,
            "init_margin_req": None,
            "maint_margin_req": None,
            "buying_power": None,
            "currency": "USD",
            "by_currency": {},
            "warnings": ["Offline fixture mode" if offline else "IB connection skipped (--no-ib)"],
        }

    return ib_snapshot, account_summary, ib_timings


def create_batch_run_dir(root_data_dir: Path) -> tuple[Path, str]:
    """Create a unique New York date-stamped run directory and return (run_dir, run_id)."""
    ny_now = datetime.now(ZoneInfo("America/New_York"))
    run_date_str = ny_now.date().isoformat()
    run_id = f"batch-{ny_now.strftime('%H%M%S')}-{uuid.uuid4().hex[:8]}"
    run_dir = root_data_dir / "options_advisor" / run_date_str / run_id
    run_dir.mkdir(parents=True, exist_ok=False)
    return run_dir, run_id


def _resolve_stock_price_for_concentration(
    sym: str,
    ib_snapshot: dict[str, Any] | None,
    root_data_dir: Path,
    analysis_dt: datetime,
    local_daily_fn: Callable[..., list[dict[str, Any]]],
) -> Decimal | None:
    """Resolve current stock price from IB position market_price or local completed daily bars."""
    if ib_snapshot:
        for p in ib_snapshot.get("positions", []):
            if p.get("sec_type") == "STK" and str(p.get("symbol", "")).upper() == sym:
                mp = p.get("market_price")
                if mp is not None and not isinstance(mp, bool):
                    try:
                        d_mp = Decimal(str(mp))
                        if d_mp.is_finite() and d_mp > 0:
                            return d_mp
                    except Exception:
                        pass

    try:
        daily_bars_loc = local_daily_fn(root_data_dir, sym)
        usable_loc = _bars(daily_bars_loc, _completed_date(analysis_dt))
        if usable_loc:
            d_close = Decimal(str(usable_loc[-1]["close"]))
            if d_close.is_finite() and d_close > 0:
                return d_close
    except Exception:
        pass

    return None


def prepare_symbol_context(
    sym_item: dict[str, Any],
    user_risk_policy: dict[str, Any],
    account_summary: dict[str, Any],
    ib_snapshot: dict[str, Any] | None,
    historical_clues: list[dict[str, Any]],
    root_data_dir: Path,
    analysis_dt: datetime,
    analysis_at: str,
    *,
    merge_ib_context_fn: Callable[..., tuple[dict[str, Any], list[str]]] = merge_ib_context,
    local_daily_fn: Callable[..., list[dict[str, Any]]] = local_daily,
) -> tuple[dict[str, Any], list[str]]:
    """Merge symbol config, risk budget, IBKR holdings, concentration, and auto-heavy defaults."""
    sym = sym_item["symbol"]
    sym_ctx = dict(sym_item.get("context") or {})
    sym_ctx["symbol"] = sym

    # Context inheritance & merge: absent shares/options remain None, never defaulted before merge
    conviction = sym_ctx.get("conviction_approved", True)
    allow_risk = sym_ctx.get("allow_add_risk", user_risk_policy.get("allow_add_risk", False))
    pos_state = sym_ctx.get("position_state", user_risk_policy.get("position_state_default", "normal"))
    shares = sym_ctx.get("shares")
    has_open_opts = sym_ctx.get("has_open_options")

    # Budget resolution: explicit symbol context > user_risk_policy fixed > user_risk_policy fraction of verified NAV
    max_loss = sym_ctx.get("max_new_loss_usd")
    if max_loss is None and user_risk_policy.get("max_new_loss_usd") is not None:
        max_loss = user_risk_policy["max_new_loss_usd"]
    elif max_loss is None and user_risk_policy.get("risk_budget_nav_fraction") is not None and account_summary.get("net_liquidation"):
        try:
            nav = Decimal(str(account_summary["net_liquidation"]))
            frac = Decimal(str(user_risk_policy["risk_budget_nav_fraction"]))
            if nav.is_finite() and frac.is_finite() and nav > 0 and frac > 0:
                max_loss = str((nav * frac).quantize(Decimal("0.01")))
        except Exception:
            max_loss = None

    merged_context = {
        "symbol": sym,
        "intent": sym_ctx.get("intent", "auto"),
        "conviction_approved": conviction,
        "allow_add_risk": allow_risk,
        "position_state": pos_state,
        "shares": shares,
        "has_open_options": has_open_opts,
        "max_new_loss_usd": max_loss,
        "costs": (
            sym_ctx.get("costs")
            if (sym_ctx.get("costs") or {}).get("fee_per_contract_per_side_usd") is not None
            else (user_risk_policy.get("costs") or sym_ctx.get("costs") or {})
        ),
        "hedge": sym_ctx.get("hedge", {}),
        "leap": sym_ctx.get("leap", {}),
        "events": sym_ctx.get("events", {}),
        "analysis_at": analysis_at,
    }

    merged_context, ib_warnings = merge_ib_context_fn(
        symbol=sym,
        user_context=merged_context,
        ib_snapshot=ib_snapshot,
        historical_clues=historical_clues,
    )

    # Auto concentration & heavy position detection
    nav_val = account_summary.get("net_liquidation")
    nav_dec: Decimal | None = None
    if nav_val is not None and not isinstance(nav_val, bool):
        try:
            d = Decimal(str(nav_val))
            if d.is_finite() and d > 0:
                nav_dec = d
        except (ValueError, TypeError, InvalidOperation):
            nav_dec = None

    shares_cur = merged_context.get("shares")
    shares_cur_dec = Decimal(0)
    if shares_cur is not None and not isinstance(shares_cur, bool):
        try:
            parsed_shares = Decimal(str(shares_cur))
            if parsed_shares.is_finite():
                shares_cur_dec = parsed_shares
        except (ValueError, TypeError, InvalidOperation):
            shares_cur_dec = Decimal(0)

    if nav_dec is not None and shares_cur_dec > 0:
        stock_price = _resolve_stock_price_for_concentration(
            sym, ib_snapshot, root_data_dir, analysis_dt, local_daily_fn
        )
        if stock_price is not None and stock_price > 0:
            market_val = (shares_cur_dec * stock_price).quantize(Decimal("0.01"))
            concentration = (market_val / nav_dec).quantize(Decimal("0.0001"))
            merged_context["market_value_usd"] = str(market_val)
            merged_context["concentration"] = str(concentration)

            heavy_threshold = Decimal("0.15")
            custom_conc = user_risk_policy.get("target_concentration")
            if custom_conc is not None and not isinstance(custom_conc, bool):
                try:
                    parsed_conc = Decimal(str(custom_conc))
                    if parsed_conc.is_finite() and parsed_conc > 0:
                        heavy_threshold = parsed_conc
                except Exception:
                    heavy_threshold = Decimal("0.15")

            if (sym_item.get("context") or {}).get("position_state") is None:
                if concentration >= heavy_threshold:
                    merged_context["position_state"] = "heavy"
                    ib_warnings.append(
                        f"AUTO_HEAVY_POSITION: {sym} 持仓市值 ${market_val} 占账户净资产 ${nav_dec} 的 "
                        f"{concentration * 100:.1f}%（>= {heavy_threshold * 100:.0f}% 阈值），自动标记为 heavy 重仓持仓。"
                    )
                else:
                    merged_context["position_state"] = "normal"

    if merged_context.get("position_state") == "heavy":
        hedge_cfg = merged_context.get("hedge")
        if not hedge_cfg or not isinstance(hedge_cfg, dict) or hedge_cfg.get("max_premium_usd") is None:
            auto_budget = merged_context.get("max_new_loss_usd") or user_risk_policy.get("max_new_loss_usd") or "2000"
            merged_context["hedge"] = {
                "coverage_fraction": "1.0",
                "deductible_fraction": "0.10",
                "horizon_days": 60,
                "max_premium_usd": str(auto_budget),
            }
            merged_context["hedge_source"] = "AUTO_DEFAULT_POLICY"
            ib_warnings.append(
                f"AUTO_HEDGE_CONFIG: 为重仓标的 {sym} 自动启用默认对冲参数（覆盖 100% 整手，10% 虚值缓冲，60 天期限，预算 ${auto_budget} USD）。"
            )

    return merged_context, ib_warnings


def _build_degraded_snapshot_result(
    *,
    sym: str,
    status: str = "WATCH",
    strategy: str = "NONE",
    matched_rules: list[str] | None = None,
    failed_rules: list[str],
    why_not: list[str],
    warnings: list[str],
    next_checks: list[str],
    fee_val: Any,
    analysis_at: str,
    fetched_at: str,
    merged_context: dict[str, Any] | None = None,
    include_position_summary: bool = True,
) -> dict[str, Any]:
    """Construct a structured degraded SNAPSHOT result without invoking live quote providers."""
    result: dict[str, Any] = {
        "symbol": sym,
        "rules_version": RULES_VERSION,
        "data_mode": "SNAPSHOT",
        "status": status,
        "strategy": strategy,
    }
    if include_position_summary and merged_context is not None:
        result["position_summary"] = {
            "shares": merged_context.get("shares"),
            "actual_shares": merged_context.get("actual_shares"),
            "hedging_shares": merged_context.get("hedging_shares"),
            "excess_shares": merged_context.get("excess_shares"),
            "standard_contracts": merged_context.get("standard_contracts"),
            "position_state": merged_context.get("position_state"),
            "has_open_options": merged_context.get("has_open_options"),
        }
    result.update({
        "matched_rules": list(matched_rules) if matched_rules is not None else [],
        "failed_rules": failed_rules,
        "primary_candidate": None,
        "alternative_candidate": None,
        "cost_assumptions": {
            "fee_per_contract_per_side_usd": str(fee_val) if fee_val is not None else None,
            "round_trip_fee_formula": ROUND_TRIP_FEE_FORMULA,
        },
        "scenario_table": [],
        "why_not_other_structures": why_not,
        "warnings": warnings,
        "next_checks": next_checks,
        "analysis_at": analysis_at,
        "fetched_at": fetched_at,
        "input_snapshot_id": f"snapshot-{sym}-{uuid.uuid4().hex[:6]}",
    })
    return result


def evaluate_offline_symbol(
    *,
    sym: str,
    merged_context: dict[str, Any],
    ib_warnings: list[str],
    fixture_path: str | Path | None,
    analysis_at: str,
    load_fixture_fn: Callable[[Path], dict[str, Any]] = load_fixture,
    analyze_snapshot_fn: Callable[[dict[str, Any]], dict[str, Any]] = analyze_snapshot,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Evaluate a single symbol in pure offline DEMO fixture mode."""
    if fixture_path:
        fix_p = Path(fixture_path)
        if fix_p.is_dir():
            specific = fix_p / f"{sym.lower()}_case.json"
            chosen = specific if specific.is_file() else fix_p / "income_case.json"
        else:
            chosen = fix_p
        snapshot_input = load_fixture_fn(chosen)
    else:
        fixtures_dir = Path(__file__).parent.parent.parent / "tests" / "fixtures" / "options_advisor"
        intent = merged_context.get("intent", "auto")
        if intent == "protect" or merged_context.get("position_state") == "heavy":
            chosen = fixtures_dir / "protect_case.json"
        elif intent == "leap":
            chosen = fixtures_dir / "leap_case.json"
        else:
            chosen = fixtures_dir / "income_case.json"
        snapshot_input = load_fixture_fn(chosen)

    fixture_analysis_at = snapshot_input.get("analysis_at") or analysis_at
    actual_shares = merged_context.get("shares")
    snapshot_input.update({
        "symbol": sym,
        "analysis_at": fixture_analysis_at,
        "data_mode": "DEMO",
        "shares": actual_shares if actual_shares is not None else 0,
        "position_state": merged_context.get("position_state", "normal"),
        "allow_add_risk": merged_context.get("allow_add_risk", False),
        "conviction_approved": merged_context.get("conviction_approved", True),
    })
    if merged_context.get("max_new_loss_usd"):
        snapshot_input["max_new_loss_usd"] = merged_context["max_new_loss_usd"]
    if merged_context.get("has_open_options") is not None:
        snapshot_input["has_open_options"] = merged_context["has_open_options"]
    if merged_context.get("hedge"):
        snapshot_input["hedge"] = merged_context["hedge"]
    if merged_context.get("leap"):
        snapshot_input["leap"] = merged_context["leap"]
    if "contracts" in snapshot_input:
        for c in snapshot_input["contracts"]:
            if isinstance(c, dict):
                c["symbol"] = sym
                c["underlying"] = sym

    result = analyze_snapshot_fn(snapshot_input)
    result["warnings"] = list(dict.fromkeys(result.get("warnings", []) + ib_warnings))
    return result, snapshot_input


def _evaluate_protective_put(
    *,
    sym: str,
    merged_context: dict[str, Any],
    ib_warnings: list[str],
    shares: Any,
    shares_dec: Decimal,
    pos_state: Any,
    root_data_dir: Path,
    resolved_props_path: str | None,
    tiger_client: Any,
    tiger_market: str,
    stats: dict[str, int],
    analysis_at: str,
    fetched_at: str,
    live_snapshot_fn: Callable[..., dict[str, Any]],
    analyze_snapshot_fn: Callable[[dict[str, Any]], dict[str, Any]],
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Evaluate a protective put candidate or degrade safely when required inputs are missing."""
    hedge_dict = merged_context.get("hedge") or {}
    costs_dict = merged_context.get("costs") or {}
    fee_val = costs_dict.get("fee_per_contract_per_side_usd")
    has_open_opts = merged_context.get("has_open_options")

    has_required_position = shares_dec > 0 and pos_state in ("normal", "heavy")
    has_required_option_state = has_open_opts is False
    has_required_hedge = bool(hedge_dict) and hedge_dict.get("max_premium_usd") is not None
    has_required_fee = fee_val is not None

    if has_required_position and has_required_option_state and has_required_hedge and has_required_fee:
        exec_context = dict(merged_context)
        snapshot_input = live_snapshot_fn(
            exec_context,
            root_data_dir,
            resolved_props_path,
            quote_client=tiger_client,
            quote_market=tiger_market,
            telemetry=stats,
        )
        result = analyze_snapshot_fn(snapshot_input)
        result["warnings"] = list(dict.fromkeys(result.get("warnings", []) + ib_warnings))
        return result, snapshot_input

    matched_rules: list[str] = []
    failed_rules: list[str] = []
    status = "WATCH"
    strategy = "NONE"
    why_not: list[str] = []
    next_checks: list[str] = []
    protect_warnings = list(ib_warnings)

    if has_open_opts is not False:
        fail = "OPEN_OPTIONS_STATUS_UNKNOWN" if has_open_opts is None else "OPEN_OPTIONS_REQUIRE_MANUAL_REVIEW"
        failed_rules.append(fail)
        protect_warnings.append("V1 does not inspect existing options; no newly sized structure is produced.")
        why_not.append("Open options state is unknown or requires manual review; no newly sized structure is produced.")
        next_checks.append("Verify open options state on IBKR.")
    elif pos_state == "unknown":
        failed_rules.append("POSITION_STATE_UNKNOWN")
        why_not.append("Position state is unknown; protective put requires a verified stock holding.")
        next_checks.append("Confirm position state (normal or heavy).")
    elif shares is None:
        failed_rules.append("POSITION_SHARES_UNKNOWN")
        why_not.append("Position shares are unknown; protective put coverage cannot be sized safely.")
        next_checks.append("Verify account stock positions on IBKR or provide explicit shares.")
    elif not isinstance(shares, (int, float, Decimal)) or shares_dec <= 0:
        if shares_dec <= 0 and isinstance(shares, (int, float, Decimal)):
            status = "BLOCKED"
            failed_rules.append("NO_SHARES_TO_HEDGE")
            why_not.append("Protection requested but account has no verified shares to hedge.")
            next_checks.append("Acquire underlying shares or check account holdings before configuring protection.")
        else:
            failed_rules.append("POSITION_SHARES_INVALID")
            why_not.append("Position shares are not a verified numeric quantity; protective put coverage cannot be sized safely.")
            next_checks.append("Verify a non-negative share quantity before configuring protection.")
    else:
        strategy = "PROTECTIVE_PUT"
        matched_rules.append("HEAVY_OR_PROTECT_POSITION_PRIORITY")
        why_not.append("Existing heavy/protection-requested shares take priority over new Bull Put Spread or LEAP directional risk.")
        if not has_required_hedge:
            failed_rules.append("HEDGE_REQUIREMENTS_MISSING")
            next_checks.append("Provide hedge requirements (coverage_fraction, deductible_fraction, max_premium_usd, horizon_days).")
        if not has_required_fee:
            failed_rules.append("FEE_ESTIMATE_REQUIRED")
            next_checks.append("Provide fee estimate in costs.")

    if not has_required_fee and "FEE_ESTIMATE_REQUIRED" not in failed_rules:
        failed_rules.append("FEE_ESTIMATE_REQUIRED")

    result = _build_degraded_snapshot_result(
        sym=sym,
        status=status,
        strategy=strategy,
        matched_rules=matched_rules,
        failed_rules=failed_rules,
        why_not=why_not,
        warnings=protect_warnings + (["FEE_ESTIMATE_REQUIRED"] if not has_required_fee else []),
        next_checks=next_checks,
        fee_val=fee_val,
        analysis_at=analysis_at,
        fetched_at=fetched_at,
        merged_context=merged_context,
        include_position_summary=True,
    )
    return result, merged_context


def _evaluate_directional_symbol(
    *,
    sym: str,
    merged_context: dict[str, Any],
    ib_warnings: list[str],
    root_data_dir: Path,
    resolved_props_path: str | None,
    tiger_client: Any,
    tiger_market: str,
    stats: dict[str, int],
    analysis_at: str,
    fetched_at: str,
    live_snapshot_fn: Callable[..., dict[str, Any]],
    analyze_snapshot_fn: Callable[[dict[str, Any]], dict[str, Any]],
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Evaluate a directional income/LEAP symbol or degrade safely on missing authorization/inputs."""
    costs_dict = merged_context.get("costs") or {}
    fee_val = costs_dict.get("fee_per_contract_per_side_usd")
    shares_val = merged_context.get("shares")

    if shares_val is None:
        failed_rules = ["POSITION_SHARES_UNKNOWN"]
        if fee_val is None:
            failed_rules.append("FEE_ESTIMATE_REQUIRED")
        if not merged_context.get("allow_add_risk"):
            failed_rules.append("NEW_DIRECTIONAL_RISK_NOT_AUTHORIZED")
        elif merged_context.get("max_new_loss_usd") is None:
            failed_rules.append("RISK_BUDGET_MISSING")

        result = _build_degraded_snapshot_result(
            sym=sym,
            failed_rules=failed_rules,
            why_not=["Position shares are unknown. Cannot size directional structures without verified share holdings."],
            warnings=ib_warnings + ["POSITION_SHARES_UNKNOWN"] + (["FEE_ESTIMATE_REQUIRED"] if fee_val is None else []),
            next_checks=["Verify account stock positions on IBKR or provide explicit shares."],
            fee_val=fee_val,
            analysis_at=analysis_at,
            fetched_at=fetched_at,
            include_position_summary=False,
        )
        return result, merged_context

    if merged_context.get("position_state") == "unknown":
        failed_rules = ["POSITION_STATE_UNKNOWN"]
        if fee_val is None:
            failed_rules.append("FEE_ESTIMATE_REQUIRED")
        result = _build_degraded_snapshot_result(
            sym=sym,
            failed_rules=failed_rules,
            why_not=["Position state is unknown. Cannot size directional structures."],
            warnings=ib_warnings + ["POSITION_STATE_UNKNOWN"] + (["FEE_ESTIMATE_REQUIRED"] if fee_val is None else []),
            next_checks=["Confirm position state (normal or heavy)."],
            fee_val=fee_val,
            analysis_at=analysis_at,
            fetched_at=fetched_at,
            merged_context=merged_context,
            include_position_summary=True,
        )
        return result, merged_context

    if merged_context.get("max_new_loss_usd") is None or not merged_context.get("allow_add_risk"):
        failed_rules = ["NEW_DIRECTIONAL_RISK_NOT_AUTHORIZED" if not merged_context.get("allow_add_risk") else "RISK_BUDGET_MISSING"]
        if fee_val is None:
            failed_rules.append("FEE_ESTIMATE_REQUIRED")
        result = _build_degraded_snapshot_result(
            sym=sym,
            failed_rules=failed_rules,
            why_not=["Risk authorization or loss budget is not specified. No directional risk sized."],
            warnings=ib_warnings + ["RISK_AUTHORIZATION_OR_BUDGET_MISSING"] + (["FEE_ESTIMATE_REQUIRED"] if fee_val is None else []),
            next_checks=["Authorize new directional risk or provide max_new_loss_usd in option_config.json."],
            fee_val=fee_val,
            analysis_at=analysis_at,
            fetched_at=fetched_at,
            merged_context=merged_context,
            include_position_summary=True,
        )
        return result, merged_context

    if fee_val is None:
        result = _build_degraded_snapshot_result(
            sym=sym,
            failed_rules=["FEE_ESTIMATE_REQUIRED"],
            why_not=["Fee estimate is required for net profit and breakeven calculations."],
            warnings=ib_warnings + ["FEE_ESTIMATE_REQUIRED"],
            next_checks=["Provide fee_per_contract_per_side_usd in costs in option_config.json."],
            fee_val=None,
            analysis_at=analysis_at,
            fetched_at=fetched_at,
            merged_context=merged_context,
            include_position_summary=True,
        )
        return result, merged_context

    # All requirements met: online bounded acquisition
    exec_context = dict(merged_context)
    snapshot_input = live_snapshot_fn(
        exec_context,
        root_data_dir,
        resolved_props_path,
        quote_client=tiger_client,
        quote_market=tiger_market,
        telemetry=stats,
    )
    result = analyze_snapshot_fn(snapshot_input)
    result["warnings"] = list(dict.fromkeys(result.get("warnings", []) + ib_warnings))
    return result, snapshot_input


def evaluate_live_symbol(
    *,
    sym: str,
    merged_context: dict[str, Any],
    ib_warnings: list[str],
    root_data_dir: Path,
    resolved_props_path: str | None,
    tiger_client: Any,
    tiger_market: str,
    stats: dict[str, int],
    analysis_at: str,
    fetched_at: str,
    live_snapshot_fn: Callable[..., dict[str, Any]] = live_snapshot,
    analyze_snapshot_fn: Callable[[dict[str, Any]], dict[str, Any]] = analyze_snapshot,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Evaluate a single symbol in live/snapshot mode, prioritizing protection over directional risk."""
    intent = merged_context.get("intent", "auto")
    shares = merged_context.get("shares")
    pos_state = merged_context.get("position_state")

    shares_dec = Decimal(0)
    if shares is not None:
        try:
            shares_dec = Decimal(str(shares))
        except (ValueError, TypeError, InvalidOperation):
            shares_dec = Decimal(0)

    is_protect = intent == "protect" or (shares_dec >= 100 and pos_state == "heavy")
    if is_protect:
        return _evaluate_protective_put(
            sym=sym,
            merged_context=merged_context,
            ib_warnings=ib_warnings,
            shares=shares,
            shares_dec=shares_dec,
            pos_state=pos_state,
            root_data_dir=root_data_dir,
            resolved_props_path=resolved_props_path,
            tiger_client=tiger_client,
            tiger_market=tiger_market,
            stats=stats,
            analysis_at=analysis_at,
            fetched_at=fetched_at,
            live_snapshot_fn=live_snapshot_fn,
            analyze_snapshot_fn=analyze_snapshot_fn,
        )

    return _evaluate_directional_symbol(
        sym=sym,
        merged_context=merged_context,
        ib_warnings=ib_warnings,
        root_data_dir=root_data_dir,
        resolved_props_path=resolved_props_path,
        tiger_client=tiger_client,
        tiger_market=tiger_market,
        stats=stats,
        analysis_at=analysis_at,
        fetched_at=fetched_at,
        live_snapshot_fn=live_snapshot_fn,
        analyze_snapshot_fn=analyze_snapshot_fn,
    )


def persist_symbol_report_and_build_row(
    *,
    sym: str,
    group: str,
    run_dir: Path,
    sym_start: float,
    merged_context: dict[str, Any],
    snapshot_input: dict[str, Any],
    result: dict[str, Any],
    json_encode_fn: Callable[[Any], Any] = _json,
    markdown_fn: Callable[[dict[str, Any]], str] = markdown,
) -> dict[str, Any]:
    """Persist per-symbol JSON/Markdown reports (when authorized) and return the summary row."""
    sym_elapsed = round(time.monotonic() - sym_start, 6)
    result["analysis_elapsed_seconds"] = sym_elapsed
    result["total_elapsed_seconds"] = sym_elapsed

    # Fail close: if new directional risk is not authorized, do not generate child reports
    is_unauthorized = "NEW_DIRECTIONAL_RISK_NOT_AUTHORIZED" in result.get("failed_rules", [])
    has_report = not is_unauthorized

    report_json_str: str | None = None
    report_md_str: str | None = None

    if has_report:
        sym_dir = run_dir / sym
        sym_dir.mkdir(parents=True, exist_ok=True)
        sym_json_path = sym_dir / "report.json"
        sym_md_path = sym_dir / "report.md"

        sym_payload = {
            "normalized_input": json_encode_fn(snapshot_input),
            "result": json_encode_fn(result),
        }
        sym_json_path.write_text(json.dumps(sym_payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        sym_md_path.write_text(markdown_fn(result), encoding="utf-8")
        report_json_str = str(sym_json_path)
        report_md_str = str(sym_md_path)

    primary_reason = "—"
    if result.get("status") == "CANDIDATE":
        primary_reason = f"匹配 {result.get('strategy')} 候选成功"
    elif result.get("failed_rules"):
        primary_reason = "; ".join(result["failed_rules"][:2])
    elif result.get("warnings"):
        primary_reason = "; ".join(result["warnings"][:2])

    return {
        "symbol": sym,
        "group": group,
        "status": result.get("status", "WATCH"),
        "strategy": result.get("strategy", "NONE"),
        "primary_candidate": result.get("primary_candidate"),
        "primary_reason": primary_reason,
        "warnings": result.get("warnings", []),
        "has_report": has_report,
        "report_json": report_json_str,
        "report_markdown": report_md_str,
        "result_obj": result,
        "shares": merged_context.get("shares"),
        "actual_shares": merged_context.get("actual_shares"),
        "hedging_shares": merged_context.get("hedging_shares"),
        "excess_shares": merged_context.get("excess_shares"),
        "concentration": merged_context.get("concentration"),
        "market_value_usd": merged_context.get("market_value_usd"),
    }


def persist_symbol_failure_and_build_row(
    *,
    sym: str,
    group: str,
    run_dir: Path,
    sym_start: float,
    data_mode: str,
    analysis_at: str,
    fetched_at: str,
    merged_context: dict[str, Any],
    ib_warnings: list[str],
    exc: Exception,
    json_encode_fn: Callable[[Any], Any] = _json,
    text_escape_fn: Callable[[Any], str] = _text,
) -> dict[str, Any]:
    """Persist structured BLOCKED artifacts when a single symbol raises and return its summary row."""
    sym_elapsed = round(time.monotonic() - sym_start, 6)
    err_str = str(exc)

    sym_dir = run_dir / sym
    sym_dir.mkdir(parents=True, exist_ok=True)
    sym_json_path = sym_dir / "report.json"
    sym_md_path = sym_dir / "report.md"

    failure_result = {
        "symbol": sym,
        "rules_version": RULES_VERSION,
        "data_mode": data_mode,
        "status": "BLOCKED",
        "strategy": "NONE",
        "matched_rules": [],
        "failed_rules": [f"ANALYSIS_FAILED: {err_str}"],
        "primary_candidate": None,
        "alternative_candidate": None,
        "scenario_table": [],
        "why_not_other_structures": [f"Analysis failed: {err_str}"],
        "warnings": ib_warnings + [err_str],
        "next_checks": ["Check error details, connectivity, and input data."],
        "analysis_at": analysis_at,
        "fetched_at": fetched_at,
        "analysis_elapsed_seconds": sym_elapsed,
        "total_elapsed_seconds": sym_elapsed,
    }
    sym_payload = {
        "normalized_input": json_encode_fn(merged_context),
        "result": json_encode_fn(failure_result),
        "error": err_str,
    }
    sym_json_path.write_text(json.dumps(sym_payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    sym_md_content = (
        f"# {sym} — 执行受阻 (BLOCKED)\n\n"
        f"**规则版本**：`{RULES_VERSION}` · **运行模式**：`{data_mode}`\n\n"
        f"## 阻塞原因\n\n"
        f"- `ANALYSIS_FAILED`: {text_escape_fn(err_str)}\n\n"
        f"## 建议检查\n\n"
        f"- 核验标的数据与网络连通性。\n"
    )
    sym_md_path.write_text(sym_md_content, encoding="utf-8")

    return {
        "symbol": sym,
        "group": group,
        "status": "BLOCKED",
        "strategy": "NONE",
        "primary_candidate": None,
        "primary_reason": f"ANALYSIS_FAILED: {err_str}",
        "warnings": ib_warnings + [err_str],
        "has_report": True,
        "report_json": str(sym_json_path),
        "report_markdown": str(sym_md_path),
        "result_obj": failure_result,
    }


def process_single_symbol(
    *,
    sym_item: dict[str, Any],
    user_risk_policy: dict[str, Any],
    account_summary: dict[str, Any],
    ib_snapshot: dict[str, Any] | None,
    historical_clues: list[dict[str, Any]],
    root_data_dir: Path,
    run_dir: Path,
    analysis_dt: datetime,
    analysis_at: str,
    fetched_at: str,
    offline: bool,
    data_mode: str,
    fixture_path: str | Path | None,
    resolved_props_path: str | None,
    tiger_client: Any,
    tiger_market: str,
    stats: dict[str, int],
    merge_ib_context_fn: Callable[..., tuple[dict[str, Any], list[str]]] = merge_ib_context,
    local_daily_fn: Callable[..., list[dict[str, Any]]] = local_daily,
    load_fixture_fn: Callable[[Path], dict[str, Any]] = load_fixture,
    live_snapshot_fn: Callable[..., dict[str, Any]] = live_snapshot,
    analyze_snapshot_fn: Callable[[dict[str, Any]], dict[str, Any]] = analyze_snapshot,
    json_encode_fn: Callable[[Any], Any] = _json,
    text_escape_fn: Callable[[Any], str] = _text,
    markdown_fn: Callable[[dict[str, Any]], str] = markdown,
) -> dict[str, Any]:
    """Process one symbol end-to-end with strict per-symbol failure isolation."""
    sym = sym_item["symbol"]
    group = sym_item.get("group", "")
    sym_start = time.monotonic()

    merged_context, ib_warnings = prepare_symbol_context(
        sym_item=sym_item,
        user_risk_policy=user_risk_policy,
        account_summary=account_summary,
        ib_snapshot=ib_snapshot,
        historical_clues=historical_clues,
        root_data_dir=root_data_dir,
        analysis_dt=analysis_dt,
        analysis_at=analysis_at,
        merge_ib_context_fn=merge_ib_context_fn,
        local_daily_fn=local_daily_fn,
    )

    try:
        if offline:
            result, snapshot_input = evaluate_offline_symbol(
                sym=sym,
                merged_context=merged_context,
                ib_warnings=ib_warnings,
                fixture_path=fixture_path,
                analysis_at=analysis_at,
                load_fixture_fn=load_fixture_fn,
                analyze_snapshot_fn=analyze_snapshot_fn,
            )
        else:
            result, snapshot_input = evaluate_live_symbol(
                sym=sym,
                merged_context=merged_context,
                ib_warnings=ib_warnings,
                root_data_dir=root_data_dir,
                resolved_props_path=resolved_props_path,
                tiger_client=tiger_client,
                tiger_market=tiger_market,
                stats=stats,
                analysis_at=analysis_at,
                fetched_at=fetched_at,
                live_snapshot_fn=live_snapshot_fn,
                analyze_snapshot_fn=analyze_snapshot_fn,
            )

        return persist_symbol_report_and_build_row(
            sym=sym,
            group=group,
            run_dir=run_dir,
            sym_start=sym_start,
            merged_context=merged_context,
            snapshot_input=snapshot_input,
            result=result,
            json_encode_fn=json_encode_fn,
            markdown_fn=markdown_fn,
        )
    except Exception as exc:
        return persist_symbol_failure_and_build_row(
            sym=sym,
            group=group,
            run_dir=run_dir,
            sym_start=sym_start,
            data_mode=data_mode,
            analysis_at=analysis_at,
            fetched_at=fetched_at,
            merged_context=merged_context,
            ib_warnings=ib_warnings,
            exc=exc,
            json_encode_fn=json_encode_fn,
            text_escape_fn=text_escape_fn,
        )
