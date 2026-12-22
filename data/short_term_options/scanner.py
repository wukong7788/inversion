"""End-to-end scan orchestrator, text formatter, and CLI entrypoint."""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import math
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
from datetime import date, datetime, timedelta
from typing import Any, Callable

from .chain_selector import select_target_option_contracts
from .events import (
    build_earnings_date_chunks,
    compute_underlying_oi_delta,
    filter_event_risk_radar,
    filter_unusual_option_events,
    summarize_trade_interest_distribution,
    summarize_us_market_holidays,
)
from .moomoo_client import (
    NY_TZ,
    MoomooRunner,
    _chunked,
    _extract_list,
    _round_opt,
    _safe_run,
    _to_float,
    _to_int,
    make_subprocess_runner,
    normalize_symbol,
    parse_as_of_date,
    parse_symbols_arg,
    to_us_code,
)
from .report import build_income_candidates, format_scan_text
from .spreads import compute_expected_move_and_spreads
from .technicals import compute_technicals


def _extract_spot_and_volatility(
    code: str,
    snap_row: dict[str, Any],
    ov_row: dict[str, Any],
    sym_warnings: list[str],
) -> tuple[float | None, dict[str, Any], dict[str, Any]]:
    last_px = _to_float(snap_row.get("last_price"))
    prev_close = _to_float(snap_row.get("prev_close_price"))
    spot_price = last_px if (last_px is not None and last_px > 0.0) else None
    if spot_price is None and prev_close is not None and prev_close > 0.0:
        spot_price = prev_close
        sym_warnings.append(f"{code}: last_price unavailable; fell back to prev_close_price for spot")
    elif spot_price is None:
        sym_warnings.append(f"{code}: spot price unavailable from snapshot")

    after_px = _to_float(snap_row.get("after_price"))
    ext_gap_pct: float | None = None
    if after_px is not None and after_px > 0.0 and spot_price is not None and spot_price > 0.0:
        ext_gap_pct = ((after_px - spot_price) / spot_price) * 100.0

    spot_summary = {
        "code": code,
        "spot_price": _round_opt(spot_price, 4),
        "last_price": _round_opt(last_px, 4),
        "prev_close_price": _round_opt(prev_close, 4),
        "open_price": _round_opt(_to_float(snap_row.get("open_price")), 4),
        "high_price": _round_opt(_to_float(snap_row.get("high_price")), 4),
        "low_price": _round_opt(_to_float(snap_row.get("low_price")), 4),
        "bid_price": _round_opt(_to_float(snap_row.get("bid_price")), 4),
        "ask_price": _round_opt(_to_float(snap_row.get("ask_price")), 4),
        "volume": _to_int(snap_row.get("volume")),
        "after_price": _round_opt(after_px, 4),
        "after_change_rate": _round_opt(_to_float(snap_row.get("after_change_rate")), 4),
        "extended_gap_pct": _round_opt(ext_gap_pct, 2),
        "data_date": snap_row.get("data_date"),
        "update_time": snap_row.get("update_time"),
    }

    hvs: dict[str, float | None] = {}
    raw_hvs = ov_row.get("historical_volatilities")
    if isinstance(raw_hvs, list):
        for hv_entry in raw_hvs:
            if isinstance(hv_entry, dict):
                tr = str(hv_entry.get("time_range") or "").strip()
                if tr:
                    hvs[tr] = _round_opt(_to_float(hv_entry.get("hv")), 4)
    volatility_overview = {
        "iv": _round_opt(_to_float(ov_row.get("iv")), 4),
        "iv_rank": _round_opt(_to_float(ov_row.get("iv_rank")), 2),
        "iv_percentile": _round_opt(_to_float(ov_row.get("iv_percentile")), 2),
        "pre_iv": _round_opt(_to_float(ov_row.get("pre_iv")), 4),
        "call_open_interest": _to_int(ov_row.get("call_open_interest")),
        "put_open_interest": _to_int(ov_row.get("put_open_interest")),
        "call_volume": _to_int(ov_row.get("call_volume")),
        "put_volume": _to_int(ov_row.get("put_volume")),
        "historical_volatilities": hvs,
    }
    return spot_price, spot_summary, volatility_overview


def _safe_run_isolated(
    exec_runner: MoomooRunner,
    args: list[str],
    label: str,
) -> tuple[Any, list[str]]:
    """Run a single Moomoo CLI call collecting warnings in a thread-local list."""
    local_warnings: list[str] = []
    payload = _safe_run(exec_runner, args, local_warnings, label)
    return payload, local_warnings


def _run_tasks_concurrent(tasks: list[Callable[[], Any]], workers: int) -> list[Any]:
    """Execute independent I/O tasks concurrently while preserving submission order."""
    if not tasks:
        return []
    if workers <= 1 or len(tasks) <= 1:
        return [task() for task in tasks]
    max_workers = min(workers, len(tasks))
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futures = [pool.submit(task) for task in tasks]
        return [fut.result() for fut in futures]


def _make_throttled_runner(exec_runner: MoomooRunner, *, workers: int) -> MoomooRunner:
    """Bound simultaneous Moomoo CLI calls, snapshots, and option-chain queries across nested pools."""
    if workers <= 1:
        return exec_runner
    io_sem = threading.Semaphore(max(workers, 4))
    snapshot_sem = threading.Semaphore(3)
    chain_sem = threading.Semaphore(1)

    def _throttled(args: list[str]) -> Any:
        is_snapshot = bool(args) and args[0] == "snapshot"
        is_chain = len(args) >= 2 and args[0] == "option" and args[1] == "chain"
        with io_sem:
            if is_snapshot:
                with snapshot_sem:
                    return exec_runner(args)
            if is_chain:
                with chain_sem:
                    return exec_runner(args)
            return exec_runner(args)

    return _throttled


def _run_option_chain_with_retry(
    exec_runner: MoomooRunner,
    chain_args: list[str],
    label: str,
) -> tuple[Any, list[str]]:
    """Run option chain query and retry once on transient HTTP/subprocess timeouts."""
    payload, warnings = _safe_run_isolated(exec_runner, chain_args, label)
    if payload is None and any(
        any(tok in w.lower() for tok in ("deadline exceeded", "timed out", "timeout"))
        for w in warnings
    ):
        time.sleep(0.5)
        return _safe_run_isolated(exec_runner, chain_args, label)
    return payload, warnings


def _write_json_atomic(path_str: str, payload: dict[str, Any]) -> Path:
    """Write JSON atomically via temp file + os.replace so output files are never truncated."""
    target = Path(path_str).expanduser()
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


def _scan_single_symbol(
    sym: str,
    *,
    as_of: date,
    min_dte: int,
    max_dte: int,
    max_expiries: int,
    max_strikes_per_expiry: int = 24,
    mode: str = "full",
    profile: str = "tactical",
    prefer_friday: bool | None = None,
    max_loss_per_spread: float | None = None,
    inner_workers: int = 1,
    hist_begin: str,
    hist_end: str,
    snap_row: dict[str, Any],
    ov_row: dict[str, Any],
    earnings_for_sym: list[dict[str, Any]],
    exec_runner: MoomooRunner,
) -> dict[str, Any]:
    code = to_us_code(sym)
    sym_warnings: list[str] = []
    spot_price, spot_summary, volatility_overview = _extract_spot_and_volatility(
        code, snap_row, ov_row, sym_warnings
    )

    if mode == "quick":
        daily_payload, daily_warnings = _safe_run_isolated(
            exec_runner,
            ["kline", code, "--ktype", "2", "--num", "120", "--autype", "1", "--format", "json"],
            f"{code} daily kline",
        )
        sym_warnings.extend(daily_warnings)
        technicals = compute_technicals(
            _extract_list(daily_payload, ("kline_list", "items", "list")),
            [],
            as_of_date=as_of,
        )
        return {
            "symbol": sym,
            "code": code,
            "spot": spot_summary,
            "volatility_overview": volatility_overview,
            "technicals": technicals,
            "gex": {},
            "max_pain": [],
            "oi_distribution_top": {"top_call_oi_strikes": [], "top_put_oi_strikes": []},
            "oi_delta": {},
            "unusual_option_events": [],
            "technical_signals": {},
            "earnings_in_window": earnings_for_sym,
            "selected_expiries": [],
            "expiry_analyses": [],
            "warnings": sym_warnings,
        }

    chain_start = (as_of + timedelta(days=min_dte)).isoformat()
    chain_end = (as_of + timedelta(days=max_dte)).isoformat()
    chain_args = [
        "option",
        "chain",
        code,
        "--start",
        chain_start,
        "--end",
        chain_end,
        "--filter-standard",
        "STANDARD",
        "--format",
        "json",
    ]

    if profile == "income":
        stage2a_tasks: list[Callable[[], tuple[Any, list[str]]]] = [
            lambda: _safe_run_isolated(
                exec_runner,
                ["kline", code, "--ktype", "2", "--num", "120", "--autype", "1", "--format", "json"],
                f"{code} daily kline",
            ),
            lambda: _run_option_chain_with_retry(
                exec_runner,
                chain_args,
                f"{code} option chain",
            ),
            lambda: _safe_run_isolated(
                exec_runner,
                ["option-gamma-exposure", code, "--format", "json"],
                f"{code} option-gamma-exposure",
            ),
            lambda: _safe_run_isolated(
                exec_runner,
                ["option-max-pain", code, "--only-max-pain", "--format", "json"],
                f"{code} option-max-pain",
            ),
            lambda: _safe_run_isolated(
                exec_runner,
                [
                    "option-underlying-his-statistic",
                    code,
                    "--begin-time",
                    hist_begin,
                    "--end-time",
                    hist_end,
                    "--format",
                    "json",
                ],
                f"{code} option-underlying-his-statistic",
            ),
        ]
        (
            (daily_payload, daily_warn),
            (chain_payload, chain_warn),
            (gex_payload, gex_warn),
            (mp_payload, mp_warn),
            (his_stat_payload, his_warn),
        ) = _run_tasks_concurrent(stage2a_tasks, inner_workers)
        intraday_payload, intraday_warn = {}, []
        ev_payload, ev_warn = {}, []
        tech_sig_payload, tech_sig_warn = {}, []
    else:
        stage2a_results = _run_tasks_concurrent(
            [
                lambda: _safe_run_isolated(
                    exec_runner,
                    ["kline", code, "--ktype", "2", "--num", "120", "--autype", "1", "--format", "json"],
                    f"{code} daily kline",
                ),
                lambda: _safe_run_isolated(
                    exec_runner,
                    [
                        "kline",
                        code,
                        "--ktype",
                        "9",
                        "--num",
                        "120",
                        "--autype",
                        "1",
                        "--extended-time",
                        "1",
                        "--format",
                        "json",
                    ],
                    f"{code} 60m kline",
                ),
                lambda: _run_option_chain_with_retry(
                    exec_runner,
                    chain_args,
                    f"{code} option chain",
                ),
                lambda: _safe_run_isolated(
                    exec_runner,
                    ["option-gamma-exposure", code, "--format", "json"],
                    f"{code} option-gamma-exposure",
                ),
                lambda: _safe_run_isolated(
                    exec_runner,
                    ["option-max-pain", code, "--only-max-pain", "--format", "json"],
                    f"{code} option-max-pain",
                ),
                lambda: _safe_run_isolated(
                    exec_runner,
                    [
                        "option-underlying-his-statistic",
                        code,
                        "--begin-time",
                        hist_begin,
                        "--end-time",
                        hist_end,
                        "--format",
                        "json",
                    ],
                    f"{code} option-underlying-his-statistic",
                ),
                lambda: _safe_run_isolated(
                    exec_runner,
                    [
                        "option-event",
                        "--option-market",
                        "US_SECURITY",
                        "--symbol",
                        code,
                        "--page-size",
                        "50",
                        "--format",
                        "json",
                    ],
                    f"{code} option-event",
                ),
                lambda: _safe_run_isolated(
                    exec_runner,
                    ["unusual", "technical-signals", code, "--format", "json"],
                    f"{code} unusual technical-signals",
                ),
            ],
            inner_workers,
        )
        (
            (daily_payload, daily_warn),
            (intraday_payload, intraday_warn),
            (chain_payload, chain_warn),
            (gex_payload, gex_warn),
            (mp_payload, mp_warn),
            (his_stat_payload, his_warn),
            (ev_payload, ev_warn),
            (tech_sig_payload, tech_sig_warn),
        ) = stage2a_results

    sym_warnings.extend(daily_warn)
    sym_warnings.extend(intraday_warn)
    technicals = compute_technicals(
        _extract_list(daily_payload, ("kline_list", "items", "list")),
        _extract_list(intraday_payload, ("kline_list", "items", "list")),
        as_of_date=as_of,
    )

    sym_warnings.extend(chain_warn)
    chain_items = _extract_list(chain_payload, ("option_chain", "items", "list"))
    if not chain_items and not chain_warn:
        fallback_payload, fallback_warn = _safe_run_isolated(
            exec_runner,
            ["option", "chain", code, "--filter-standard", "STANDARD", "--format", "json"],
            f"{code} option chain fallback",
        )
        sym_warnings.extend(fallback_warn)
        chain_items = _extract_list(fallback_payload, ("option_chain", "items", "list"))
    selection = select_target_option_contracts(
        chain_items,
        spot=spot_price,
        as_of_date=as_of,
        min_dte=min_dte,
        max_dte=max_dte,
        max_expiries=max_expiries,
        max_strikes_per_expiry=max_strikes_per_expiry,
        profile=profile,
        prefer_friday=prefer_friday,
    )
    sym_warnings.extend(selection["warnings"])

    opt_chunks = _chunked(selection["all_codes"], 60)
    stage2b_tasks: list[Callable[[], tuple[Any, list[str]]]] = [
        (
            lambda c=chunk: _safe_run_isolated(
                exec_runner,
                ["snapshot", *c, "--format", "json"],
                f"{code} option snapshot batch ({len(c)} codes)",
            )
        )
        for chunk in opt_chunks
    ]
    first_exp = selection["selected_expiries"][0] if selection["selected_expiries"] else None
    fetch_oi_dist = first_exp is not None and profile != "income"
    if fetch_oi_dist:
        stage2b_tasks.append(
            lambda exp=first_exp: _safe_run_isolated(
                exec_runner,
                [
                    "option-trade-interest-distribution",
                    code,
                    "--data-type",
                    "OPEN_INTEREST",
                    "--expire-time",
                    exp,
                    "--format",
                    "json",
                ],
                f"{code} option-trade-interest-distribution ({exp})",
            )
        )
    stage2b_results = _run_tasks_concurrent(stage2b_tasks, inner_workers)

    option_snap_by_code: dict[str, dict[str, Any]] = {}
    for snap_payload, snap_warn in stage2b_results[: len(opt_chunks)]:
        sym_warnings.extend(snap_warn)
        for row in _extract_list(snap_payload, ("snapshot_list", "items", "list")):
            opt_code = str(row.get("code") or "").strip()
            if opt_code:
                option_snap_by_code[opt_code] = row

    sym_warnings.extend(gex_warn)
    gex_summary: dict[str, Any] = {}
    if isinstance(gex_payload, dict):
        gex_summary = {
            "call_wall_strike": _round_opt(_to_float(gex_payload.get("call_wall_strike")), 4),
            "put_wall_strike": _round_opt(_to_float(gex_payload.get("put_wall_strike")), 4),
            "underlying_price": _round_opt(_to_float(gex_payload.get("underlying_price")), 4),
            "update_time": gex_payload.get("update_time"),
            "zero_gamma_points": gex_payload.get("zero_gamma_points"),
        }

    expiry_analyses: list[dict[str, Any]] = []
    for exp in selection["selected_expiries"]:
        exp_info = selection["expiries_detail"][exp]
        exp_snaps = [
            option_snap_by_code[c]
            for c in exp_info["codes"]
            if c in option_snap_by_code
        ]
        em_spreads = compute_expected_move_and_spreads(
            spot=spot_price,
            expiry_date=exp,
            dte=exp_info["dte"],
            option_snapshots=exp_snaps,
            atr14=technicals["atr14"],
            rv20_pct=technicals.get("rv20_pct"),
            iv_percentile=volatility_overview.get("iv_percentile"),
            call_wall=gex_summary.get("call_wall_strike"),
            put_wall=gex_summary.get("put_wall_strike"),
            profile=profile,
            max_loss_per_spread=max_loss_per_spread,
        )
        holiday_meta = summarize_us_market_holidays(
            as_of,
            date.fromisoformat(exp),
            include_start=False,
        )
        em_spreads["holidays_in_expiry"] = holiday_meta["holidays"]
        em_spreads["holiday_closed_days"] = holiday_meta["holiday_closed_days"]
        em_spreads["early_close_days"] = holiday_meta["early_close_days"]
        em_spreads["holiday_theta_bonus_days"] = holiday_meta["holiday_theta_bonus_days"]
        em_spreads["effective_trading_days"] = holiday_meta["effective_trading_days"]
        em_spreads["holiday_theta_tailwind"] = holiday_meta["holiday_theta_tailwind"]
        sym_warnings.extend(em_spreads["warnings"])
        expiry_analyses.append(em_spreads)

    sym_warnings.extend(mp_warn)
    mp_chains = _extract_list(mp_payload, ("chains", "items", "list"))
    target_exp_set = set(selection["selected_expiries"])
    matched_max_pain = [
        {
            "strike_date": row.get("strike_date"),
            "left_day": _to_int(row.get("left_day")),
            "max_pain_strike": _round_opt(_to_float(row.get("max_pain_strike")), 4),
        }
        for row in mp_chains
        if not target_exp_set or str(row.get("strike_date") or "").strip() in target_exp_set
    ]

    oi_distribution: dict[str, Any] = {"top_call_oi_strikes": [], "top_put_oi_strikes": []}
    if fetch_oi_dist and first_exp is not None:
        dist_payload, dist_warn = stage2b_results[-1]
        sym_warnings.extend(dist_warn)
        oi_distribution = summarize_trade_interest_distribution(
            _extract_list(dist_payload, ("items", "list")),
            spot=spot_price,
            top_n=3,
        )
        oi_distribution["expiry_date"] = first_exp

    sym_warnings.extend(his_warn)
    oi_delta = compute_underlying_oi_delta(
        _extract_list(his_stat_payload, ("statistics", "items", "list"))
    )

    sym_warnings.extend(ev_warn)
    unusual_events = filter_unusual_option_events(
        _extract_list(ev_payload, ("events", "items", "list")),
        max_dte=30,
        limit=10,
    )

    sym_warnings.extend(tech_sig_warn)
    technical_signals: dict[str, Any] = {}
    if isinstance(tech_sig_payload, dict):
        technical_signals = {
            "content": tech_sig_payload.get("content"),
            "time_range": tech_sig_payload.get("time_range"),
        }

    return {
        "symbol": sym,
        "code": code,
        "spot": spot_summary,
        "volatility_overview": volatility_overview,
        "technicals": technicals,
        "gex": gex_summary,
        "max_pain": matched_max_pain,
        "oi_distribution_top": oi_distribution,
        "oi_delta": oi_delta,
        "unusual_option_events": unusual_events,
        "technical_signals": technical_signals,
        "earnings_in_window": earnings_for_sym,
        "selected_expiries": selection["selected_expiries"],
        "expiry_analyses": expiry_analyses,
        "warnings": sym_warnings,
    }


def scan_short_term_options(
    symbols: list[str],
    *,
    min_dte: int | None = None,
    max_dte: int = 14,
    max_expiries: int = 2,
    max_strikes_per_expiry: int | None = None,
    mode: str = "full",
    profile: str = "tactical",
    prefer_friday: bool | None = None,
    max_loss_per_spread: float | None = None,
    workers: int = 4,
    as_of_date: date | None = None,
    runner: MoomooRunner | None = None,
    moomoo_bin: str | None = None,
) -> dict[str, Any]:
    """Execute the read-only short-term or weekly-income options scan across symbols."""
    if profile not in {"tactical", "income"}:
        raise ValueError(f"Invalid profile: {profile!r} (expected 'tactical' or 'income')")
    eff_min_dte = min_dte if min_dte is not None else (7 if profile == "income" else 5)
    eff_max_strikes = (
        max_strikes_per_expiry
        if max_strikes_per_expiry is not None
        else (30 if profile == "income" else 24)
    )
    eff_max_loss = (
        max_loss_per_spread
        if max_loss_per_spread is not None
        else (600.0 if profile == "income" else None)
    )
    if eff_max_loss is not None and (not math.isfinite(eff_max_loss) or eff_max_loss <= 0.0):
        raise ValueError(f"max_loss_per_spread must be > 0, got {eff_max_loss}")

    norm_symbols = [normalize_symbol(s) for s in symbols]
    if not norm_symbols:
        raise ValueError("At least one symbol is required")
    if eff_min_dte < 0 or max_dte < eff_min_dte:
        raise ValueError(f"Invalid DTE window: min_dte={eff_min_dte}, max_dte={max_dte}")
    if max_expiries < 1:
        raise ValueError(f"max_expiries must be >= 1, got {max_expiries}")
    if eff_max_strikes < 4:
        raise ValueError(f"max_strikes_per_expiry must be >= 4, got {eff_max_strikes}")
    if mode not in {"full", "quick"}:
        raise ValueError(f"Invalid mode: {mode!r} (expected 'full' or 'quick')")
    if workers < 1:
        raise ValueError(f"workers must be >= 1, got {workers}")

    eff_workers = min(workers, 16)
    as_of = as_of_date or datetime.now(NY_TZ).date()
    raw_runner = runner or make_subprocess_runner(moomoo_bin=moomoo_bin)
    exec_runner = _make_throttled_runner(raw_runner, workers=eff_workers)
    top_warnings: list[str] = []
    us_codes = [to_us_code(s) for s in norm_symbols]

    # Phase 1: batch equity snapshot, volatility overview, earnings calendar, and US macro radar
    snap_chunks = _chunked(us_codes, 60)
    ov_chunks = _chunked(us_codes, 60)
    radar_end = as_of + timedelta(days=max_dte + 3)
    earnings_chunks = build_earnings_date_chunks(as_of, radar_end, max_inclusive_days=7)

    phase1_tasks: list[Callable[[], tuple[Any, list[str]]]] = []
    for chunk in snap_chunks:
        phase1_tasks.append(
            lambda c=chunk: _safe_run_isolated(
                exec_runner,
                ["snapshot", *c, "--format", "json"],
                f"batch equity snapshot ({','.join(c)})",
            )
        )
    for chunk in ov_chunks:
        phase1_tasks.append(
            lambda c=chunk: _safe_run_isolated(
                exec_runner,
                ["option-underlying-overview", "--codes", ",".join(c), "--format", "json"],
                f"batch option-underlying-overview ({','.join(c)})",
            )
        )
    for chunk_start, chunk_end in earnings_chunks:
        phase1_tasks.append(
            lambda cs=chunk_start, ce=chunk_end: _safe_run_isolated(
                exec_runner,
                [
                    "earnings-calendar",
                    "--market",
                    "US",
                    "--begin-date",
                    cs.isoformat(),
                    "--end-date",
                    ce.isoformat(),
                    "--count",
                    "100",
                    "--format",
                    "json",
                ],
                f"earnings-calendar {cs.isoformat()}..{ce.isoformat()}",
            )
        )
    phase1_tasks.append(
        lambda: _safe_run_isolated(
            exec_runner,
            [
                "economic-calendar-list",
                "--market",
                "US",
                "--begin-date",
                as_of.isoformat(),
                "--end-date",
                radar_end.isoformat(),
                "--only-focus",
                "--page-size",
                "100",
                "--format",
                "json",
            ],
            "economic-calendar-list",
        )
    )
    phase1_results = _run_tasks_concurrent(phase1_tasks, eff_workers)

    n_snap = len(snap_chunks)
    n_ov = len(ov_chunks)
    n_earn = len(earnings_chunks)

    spot_by_code: dict[str, dict[str, Any]] = {}
    for payload, warn in phase1_results[:n_snap]:
        top_warnings.extend(warn)
        for row in _extract_list(payload, ("snapshot_list", "items", "list")):
            code = str(row.get("code") or "").strip().upper()
            if code:
                spot_by_code[code] = row

    overview_by_code: dict[str, dict[str, Any]] = {}
    for payload, warn in phase1_results[n_snap : n_snap + n_ov]:
        top_warnings.extend(warn)
        for row in _extract_list(payload, ("items", "list")):
            code = str(row.get("code") or "").strip().upper()
            if code:
                overview_by_code[code] = row

    earnings_items: list[dict[str, Any]] = []
    for payload, warn in phase1_results[n_snap + n_ov : n_snap + n_ov + n_earn]:
        top_warnings.extend(warn)
        earnings_items.extend(_extract_list(payload, ("items", "list", "earnings", "calendar")))

    macro_payload, macro_warn = phase1_results[-1]
    top_warnings.extend(macro_warn)
    macro_items = _extract_list(macro_payload, ("items", "list", "events"))
    event_risk_radar = filter_event_risk_radar(
        norm_symbols,
        earnings_items,
        macro_items,
        as_of_date=as_of,
        max_dte=max_dte,
    )

    # Phase 2: per-symbol scan (concurrent across symbols + intra-symbol in full mode)
    hist_begin = (as_of - timedelta(days=14)).isoformat()
    hist_end = as_of.isoformat()
    outer_workers = min(eff_workers, len(norm_symbols))
    if mode == "quick":
        inner_workers = 1
    elif len(norm_symbols) == 1:
        inner_workers = min(eff_workers, 6)
    else:
        inner_workers = max(1, min(4, eff_workers))

    symbol_tasks = [
        (
            lambda s=sym: _scan_single_symbol(
                s,
                as_of=as_of,
                min_dte=eff_min_dte,
                max_dte=max_dte,
                max_expiries=max_expiries,
                max_strikes_per_expiry=eff_max_strikes,
                mode=mode,
                profile=profile,
                prefer_friday=prefer_friday,
                max_loss_per_spread=eff_max_loss,
                inner_workers=inner_workers,
                hist_begin=hist_begin,
                hist_end=hist_end,
                snap_row=spot_by_code.get(to_us_code(s), {}),
                ov_row=overview_by_code.get(to_us_code(s), {}),
                earnings_for_sym=event_risk_radar["earnings_by_symbol"].get(s, []),
                exec_runner=exec_runner,
            )
        )
        for sym in norm_symbols
    ]
    symbol_outputs = _run_tasks_concurrent(symbol_tasks, outer_workers)
    symbol_results = {sym: res for sym, res in zip(norm_symbols, symbol_outputs, strict=True)}
    income_candidates = (
        build_income_candidates(symbol_results, max_loss_per_spread=float(eff_max_loss))
        if (profile == "income" and mode == "full" and eff_max_loss is not None)
        else []
    )

    return {
        "mode": mode,
        "profile": profile,
        "max_loss_per_spread_usd": eff_max_loss,
        "as_of_date": as_of.isoformat(),
        "timezone": "America/New_York",
        "min_dte": eff_min_dte,
        "max_dte": max_dte,
        "max_expiries": max_expiries,
        "symbols": norm_symbols,
        "event_risk_radar": {
            "window_start": event_risk_radar["window_start"],
            "window_end": event_risk_radar["window_end"],
            "earnings": event_risk_radar["earnings"],
            "macro_events": event_risk_radar["macro_events"],
            "us_holidays": event_risk_radar["us_holidays"],
        },
        "income_candidates": income_candidates,
        "results": symbol_results,
        "warnings": top_warnings,
    }


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m data.short_term_options",
        description="Read-only short-term and weekly-income options scanner via Moomoo CLI",
    )
    sub = parser.add_subparsers(dest="command", required=True)
    scan_p = sub.add_parser("scan", help="Scan symbols for short-term or weekly-income options setups")
    scan_p.add_argument("--symbols", required=True, help="Comma-separated tickers, e.g. NVDA,QQQ")
    scan_p.add_argument(
        "--profile",
        choices=("tactical", "income"),
        default="tactical",
        help="Scan profile: 'tactical' (5-14 DTE dual buyer/seller) or 'income' (7-14 DTE defined-risk weekly credit income)",
    )
    scan_p.add_argument(
        "--max-loss",
        type=float,
        default=None,
        help="Max loss budget per spread in USD (default: 600 in income profile)",
    )
    scan_p.add_argument(
        "--min-dte",
        type=int,
        default=None,
        help="Minimum DTE (default: 5 for tactical, 7 for income)",
    )
    scan_p.add_argument("--max-dte", type=int, default=14, help="Maximum DTE (default: 14)")
    scan_p.add_argument("--max-expiries", type=int, default=2, help="Maximum expiries per symbol (default: 2)")
    scan_p.add_argument(
        "--max-strikes",
        type=int,
        default=None,
        help="Maximum strikes per expiry (default: 24 for tactical, 30 for income)",
    )
    scan_p.add_argument(
        "--prefer-friday",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="Prefer Friday expiries inside the DTE window (default: True for income profile, False for tactical)",
    )
    scan_p.add_argument(
        "--mode",
        choices=("full", "quick"),
        default="full",
        help="Scan depth: 'full' (options chains/GEX/spreads) or 'quick' (fast pre-screen)",
    )
    scan_p.add_argument(
        "--workers",
        type=int,
        default=4,
        help="Max concurrent Moomoo CLI worker threads (default: 4; 1 = serial)",
    )
    scan_p.add_argument(
        "--out",
        default=None,
        help="Write full JSON atomically to file and print concise text summary to stdout (avoids stdout truncation or redirection corruption)",
    )
    scan_p.add_argument(
        "--format",
        choices=("json", "text"),
        default="json",
        help="Stdout format when --out is omitted (default: json)",
    )
    scan_p.add_argument("--moomoo-bin", default=None, help="Explicit path to moomoo CLI binary")
    scan_p.add_argument(
        "--as-of",
        default=None,
        help="Calendar/DTE/kline cutoff date YYYY-MM-DD (default: today in America/New_York; snapshot/chain/GEX remain live)",
    )
    return parser


def main(
    argv: list[str] | None = None,
    *,
    runner: MoomooRunner | None = None,
) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    if args.command == "scan":
        try:
            symbols = parse_symbols_arg(args.symbols)
            as_of = parse_as_of_date(args.as_of)
            output = scan_short_term_options(
                symbols,
                min_dte=args.min_dte,
                max_dte=args.max_dte,
                max_expiries=args.max_expiries,
                max_strikes_per_expiry=args.max_strikes,
                mode=args.mode,
                profile=args.profile,
                prefer_friday=args.prefer_friday,
                max_loss_per_spread=args.max_loss,
                workers=args.workers,
                as_of_date=as_of,
                runner=runner,
                moomoo_bin=args.moomoo_bin,
            )
        except ValueError as exc:
            print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
            return 2

        if args.out:
            saved_path = _write_json_atomic(args.out, output)
            print(
                f"Saved full JSON ({len(output['symbols'])} symbols, mode={output['mode']}) -> {saved_path}"
            )
            print(format_scan_text(output))
        elif args.format == "json":
            print(json.dumps(output, ensure_ascii=False, indent=2, allow_nan=False))
        else:
            print(format_scan_text(output))
        return 0
    return 2
