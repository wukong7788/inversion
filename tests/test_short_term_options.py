"""Offline unit tests for data/short_term_options package."""

from __future__ import annotations

import json
import math
from datetime import date, timedelta
from pathlib import Path

import pytest

from data.short_term_options import (
    build_earnings_date_chunks,
    compute_expected_move_and_spreads,
    compute_technicals,
    compute_underlying_oi_delta,
    filter_event_risk_radar,
    filter_unusual_option_events,
    format_scan_text,
    get_us_market_holidays,
    main,
    resolve_moomoo_bin,
    scan_short_term_options,
    select_target_option_contracts,
    summarize_trade_interest_distribution,
    summarize_us_market_holidays,
    validate_read_only_moomoo_args,
)
from data.short_term_options.report import build_income_candidates


def _make_daily_bars(count: int, start_price: float = 100.0, step: float = 0.5) -> list[dict]:
    base = date(2026, 6, 1)
    bars: list[dict] = []
    for i in range(count):
        d = base + timedelta(days=i)
        close = start_price + i * step
        prev_close = start_price + (i - 1) * step if i > 0 else start_price - step
        bars.append(
            {
                "date": d.isoformat(),
                "time_key": f"{d.isoformat()} 00:00:00",
                "open_price": f"{close - 0.3:.2f}",
                "high_price": f"{close + 1.0:.2f}",
                "low_price": f"{close - 1.0:.2f}",
                "close_price": f"{close:.2f}",
                "last_close_price": f"{prev_close:.2f}",
                "volume": str(1_000_000 if i < count - 1 else 2_500_000),
                "turnover": "100000000",
                "change_rate": "0.5",
            }
        )
    return bars


def _make_60m_bars() -> list[dict]:
    return [
        {"time_key": "2026-11-24 10:00:00", "high_price": "152.5", "low_price": "149.0", "close_price": "151.0"},
        {"time_key": "2026-11-24 09:00:00", "high_price": "151.0", "low_price": "147.25", "close_price": "150.2"},
    ]


def _make_chain_and_snapshots(
    symbol: str = "NVDA",
    spot: float = 150.0,
    expiry: str = "2026-12-04",
    dte: int = 10,
    *,
    num_strikes: int = 15,
    strike_step: float = 2.5,
) -> tuple[list[dict], list[dict]]:
    half = num_strikes // 2
    strikes = [spot + (i - half) * strike_step for i in range(num_strikes)]
    chain: list[dict] = []
    snapshots: list[dict] = []

    for k in strikes:
        moneyness = (spot - k) / spot
        # Monotonic synthetic deltas for testing spread construction
        call_delta = max(0.05, min(0.95, 0.50 + moneyness * 3.5))
        put_delta = call_delta - 1.0

        call_mid = max(0.25, max(0.0, spot - k) + 3.0 * (1.0 - abs(moneyness) * 4.0))
        put_mid = max(0.25, max(0.0, k - spot) + 3.0 * (1.0 - abs(moneyness) * 4.0))

        for opt_type, delta, mid in (("CALL", call_delta, call_mid), ("PUT", put_delta, put_mid)):
            code = f"US.{symbol}{expiry.replace('-', '')[2:]}{opt_type[0]}{int(k * 1000):08d}"
            chain.append(
                {
                    "code": code,
                    "strike_price": f"{k:.2f}",
                    "strike_time": expiry,
                    "option_type": opt_type,
                    "option_standard_type": "STANDARD",
                    "expiration_cycle": "WEEKLY",
                }
            )
            spread = max(0.02, mid * 0.04)
            bid = round(max(0.05, mid - spread / 2.0), 2)
            ask = round(bid + spread, 2)
            snapshots.append(
                {
                    "code": code,
                    "bid_price": f"{bid:.2f}",
                    "ask_price": f"{ask:.2f}",
                    "last_price": f"{mid:.2f}",
                    "volume": "500",
                    "option_open_interest": "1500",
                    "option_implied_volatility": "0.42",
                    "option_strike_price": f"{k:.2f}",
                    "option_type": opt_type,
                    "option_expiry_date_distance": dte,
                    "delta": f"{delta:.4f}",
                    "gamma": "0.03",
                    "theta": "-0.12",
                    "vega": "0.18",
                    "rho": "0.02",
                    "update_time": "2026-11-24 15:59:00",
                }
            )
    return chain, snapshots


def test_read_only_moomoo_command_allowlist() -> None:
    allowed = [
        ["kline", "US.NVDA"],
        ["snapshot", "US.NVDA"],
        ["option", "chain", "US.NVDA"],
        ["option-underlying-overview", "--codes", "US.NVDA"],
        ["option-gamma-exposure", "US.NVDA"],
        ["option-max-pain", "US.NVDA"],
        ["option-trade-interest-distribution", "US.NVDA"],
        ["option-underlying-his-statistic", "US.NVDA"],
        ["option-event", "--symbol", "US.NVDA"],
        ["unusual", "technical-signals", "US.NVDA"],
        ["earnings-calendar", "--market", "US"],
        ["economic-calendar-list", "--market", "US"],
    ]
    for cmd in allowed:
        validate_read_only_moomoo_args(cmd)

    for forbidden in (
        ["order", "place"],
        ["sim", "order"],
        ["crypto", "buy"],
        ["auth", "login"],
        ["config", "init"],
        ["option", "place"],
        [],
    ):
        with pytest.raises(ValueError):
            validate_read_only_moomoo_args(forbidden)


def test_resolve_moomoo_bin_precedence(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    cli_bin = tmp_path / "moomoo_cli"
    cli_bin.write_text("#!/bin/sh\n")
    env_bin = tmp_path / "moomoo_env"
    env_bin.write_text("#!/bin/sh\n")

    monkeypatch.setenv("MOOMOO_BIN", str(env_bin))
    assert resolve_moomoo_bin(str(cli_bin)) == str(cli_bin)
    assert resolve_moomoo_bin(None) == str(env_bin)

    monkeypatch.delenv("MOOMOO_BIN", raising=False)
    monkeypatch.setattr("shutil.which", lambda name: "/usr/local/bin/moomoo" if name == "moomoo" else None)
    assert resolve_moomoo_bin(None) == "/usr/local/bin/moomoo"


def test_compute_technicals_sorting_math_and_non_finite() -> None:
    bars = _make_daily_bars(60, start_price=100.0, step=0.5)
    # Reverse input order and inject NaN/inf/invalid rows to test sorting and guards
    shuffled = list(reversed(bars))
    shuffled.append({"time_key": "2026-09-01 00:00:00", "close_price": "NaN", "high_price": "120", "low_price": "110"})
    shuffled.append({"time_key": "2026-09-02 00:00:00", "close_price": float("inf"), "high_price": "120", "low_price": "110"})

    tech = compute_technicals(shuffled, _make_60m_bars())
    assert tech["bar_count"] == 60
    assert tech["last_close"] == pytest.approx(129.5, abs=1e-4)
    assert tech["trend_alignment"] == "bullish"
    assert tech["ema9"] > tech["ema20"] > tech["ema50"]
    assert tech["ema200"] is None  # only 60 bars -> never fabricated
    assert tech["rsi14"] == pytest.approx(100.0, abs=1e-2)  # strictly rising closes
    assert tech["atr14"] == pytest.approx(2.0, abs=1e-4)
    assert tech["atr5d_est"] == pytest.approx(2.0 * math.sqrt(5.0), abs=1e-4)
    assert tech["atr10d_est"] == pytest.approx(2.0 * math.sqrt(10.0), abs=1e-4)
    assert tech["rvol"] == pytest.approx(2.5, abs=1e-3)
    assert tech["ret_1d_pct"] == pytest.approx((129.5 / 129.0 - 1.0) * 100.0, abs=1e-2)
    assert tech["ret_5d_pct"] == pytest.approx((129.5 / 127.0 - 1.0) * 100.0, abs=1e-2)
    assert tech["ret_20d_pct"] == pytest.approx((129.5 / 119.5 - 1.0) * 100.0, abs=1e-2)
    assert tech["bollinger"]["upper"] > tech["bollinger"]["mid"] > tech["bollinger"]["lower"]
    assert tech["levels"]["intraday_60m_high"] == pytest.approx(152.5, abs=1e-4)
    assert tech["levels"]["intraday_60m_low"] == pytest.approx(147.25, abs=1e-4)
    assert tech["levels"]["high_5d"] == pytest.approx(130.5, abs=1e-4)
    assert tech["levels"]["low_5d"] == pytest.approx(126.5, abs=1e-4)

    # Filtering by as_of_date must drop future bars strictly after cutoff (no look-ahead)
    cutoff = date.fromisoformat(bars[29]["date"])
    filtered_tech = compute_technicals(shuffled, _make_60m_bars(), as_of_date=cutoff)
    assert filtered_tech["bar_count"] == 30
    assert filtered_tech["last_close"] == pytest.approx(float(bars[29]["close_price"]), abs=1e-4)
    assert filtered_tech["levels"]["intraday_60m_high"] is None


def test_compute_underlying_oi_delta_skips_zero_rows() -> None:
    stats = [
        {"time": "2026-11-22", "call_open_interest": "1000", "put_open_interest": "800"},
        {"time": "2026-11-24", "call_open_interest": "0", "put_open_interest": "0"},  # pre-settlement zero row
        {"time": "2026-11-23", "call_open_interest": "1250", "put_open_interest": "750"},
    ]
    res = compute_underlying_oi_delta(stats)
    assert res["latest_date"] == "2026-11-23"
    assert res["prev_date"] == "2026-11-22"
    assert res["call_oi"] == 1250
    assert res["put_oi"] == 750
    assert res["call_oi_delta"] == 250
    assert res["put_oi_delta"] == -50
    assert res["net_oi_delta"] == 200
    assert res["pcr_oi"] == pytest.approx(0.6, abs=1e-4)


def test_select_target_option_contracts_fallback_and_strike_cap() -> None:
    as_of = date(2026, 11, 24)
    # 30 strikes on one 20-DTE expiry (outside 5..14 DTE), plus a NON_STANDARD expiry inside 5..14 DTE
    chain: list[dict] = []
    for i in range(30):
        k = 100.0 + i * 2.0
        chain.append(
            {
                "code": f"US.NVDA261214C{int(k)}",
                "strike_price": str(k),
                "strike_time": "2026-12-14",
                "option_type": "CALL",
                "option_standard_type": "STANDARD",
            }
        )
        chain.append(
            {
                "code": f"US.NVDA261214P{int(k)}",
                "strike_price": str(k),
                "strike_time": "2026-12-14",
                "option_type": "PUT",
                "option_standard_type": "STANDARD",
            }
        )
    # Non-standard contract inside [5, 14] must be ignored
    chain.append(
        {
            "code": "US.NVDA261204C130ADJ",
            "strike_price": "130.0",
            "strike_time": "2026-12-04",
            "option_type": "CALL",
            "option_standard_type": "NON_STANDARD",
        }
    )

    sel = select_target_option_contracts(
        chain, spot=130.0, as_of_date=as_of, min_dte=5, max_dte=14, max_expiries=2
    )
    assert sel["fallback_used"] is True
    assert sel["selected_expiries"] == ["2026-12-14"]
    assert sel["expiries_detail"]["2026-12-14"]["strike_count"] == 24
    assert sel["expiries_detail"]["2026-12-14"]["contract_count"] == 48
    assert any("fell back" in w for w in sel["warnings"])


def test_expected_move_spreads_and_liquidity_rejection() -> None:
    _, snaps = _make_chain_and_snapshots("NVDA", spot=150.0, expiry="2026-12-04", dte=10)
    res = compute_expected_move_and_spreads(
        spot=150.0, expiry_date="2026-12-04", dte=10, option_snapshots=snaps, atr14=3.0
    )
    assert res["atm_strike"] == 150.0
    assert res["quote_quality"] == "live_two_sided"
    assert res["straddle_em_usd"] == pytest.approx(6.0, abs=0.1)
    assert res["scaled_em_085_usd"] == pytest.approx(res["straddle_em_usd"] * 0.85, abs=1e-4)
    assert res["atr_dte_est_usd"] == pytest.approx(3.0 * math.sqrt(10.0 * 5.0 / 7.0), abs=1e-4)
    assert res["vol_pricing"] in {"cheap", "fair", "rich"}
    strategies = {s["strategy"]: s for s in res["spreads"]}
    assert set(strategies.keys()) == {
        "bull_call_debit_spread",
        "bear_put_debit_spread",
        "bull_put_credit_spread",
        "bear_call_credit_spread",
    }
    for sp in strategies.values():
        assert sp["liquidity_ok"] is True
        assert sp["max_profit_usd"] > 0
        assert sp["max_loss_usd"] > 0
        assert sp["breakeven"] is not None

    # Test bid == 0 and wide spread > 10% liquidity rejections
    bad_snaps = [dict(s) for s in snaps]
    for s in bad_snaps:
        if s["option_type"] == "CALL" and float(s["delta"]) > 0.45:
            s["bid_price"] = "0"
            s["ask_price"] = "5.00"
        if s["option_type"] == "PUT" and -0.30 <= float(s["delta"]) <= -0.15:
            s["bid_price"] = "1.00"
            s["ask_price"] = "1.30"  # spread = 0.30 / 1.15 = 26.1% > 10%
    bad_res = compute_expected_move_and_spreads(
        spot=150.0, expiry_date="2026-12-04", dte=10, option_snapshots=bad_snaps, atr14=3.0
    )
    assert bad_res["quote_quality"] == "last_trade_fallback"
    assert any("last_price" in w for w in bad_res["warnings"])
    bad_strats = {s["strategy"]: s for s in bad_res["spreads"]}
    assert bad_strats["bull_call_debit_spread"]["liquidity_ok"] is False
    assert "long_bid_zero_or_missing" in bad_strats["bull_call_debit_spread"]["liquidity_issues"]
    assert bad_strats["bull_call_debit_spread"]["mid_price"] is None  # never fabricated
    assert bad_strats["bull_put_credit_spread"]["liquidity_ok"] is False
    assert "short_wide_spread_gt_10pct" in bad_strats["bull_put_credit_spread"]["liquidity_issues"]

    # Missing both two-sided quote and last_price on ATM leg -> missing (never fabricated)
    no_quote_snaps = [dict(s) for s in snaps]
    for s in no_quote_snaps:
        if float(s["option_strike_price"]) == 150.0 and s["option_type"] == "CALL":
            s["bid_price"] = "0"
            s["ask_price"] = "0"
            s["last_price"] = "0"
    missing_res = compute_expected_move_and_spreads(
        spot=150.0, expiry_date="2026-12-04", dte=10, option_snapshots=no_quote_snaps, atr14=3.0
    )
    assert missing_res["quote_quality"] == "missing"
    assert missing_res["straddle_em_usd"] is None
    assert missing_res["vol_pricing"] == "unavailable"


def test_filter_unusual_option_events_and_oi_distribution() -> None:
    events = [
        {"code": "A", "dte": "25", "vo_ratio": "1.2", "turnover": "500000"},
        {"code": "B", "dte": "10", "vo_ratio": "0.8", "turnover": "100000"},
        {"code": "C", "dte": "7", "vo_ratio": "2.5", "turnover": "300000"},
        {"code": "D", "dte": "40", "vo_ratio": "5.0", "turnover": "900000"},
    ]
    out = filter_unusual_option_events(events, max_dte=30, limit=10)
    assert [e["code"] for e in out] == ["C", "B", "A"]
    assert out[0]["is_short_term"] is True and out[0]["is_high_vo"] is True
    assert out[1]["is_short_term"] is True and out[1]["is_high_vo"] is False
    assert out[2]["is_short_term"] is False and out[2]["is_high_vo"] is True

    dist = summarize_trade_interest_distribution(
        [
            {"strike_price": "140", "call_value": "500", "put_value": "9000"},
            {"strike_price": "145", "call_value": "1200", "put_value": "7000"},
            {"strike_price": "150", "call_value": "8000", "put_value": "6000"},
            {"strike_price": "155", "call_value": "9500", "put_value": "1000"},
            {"strike_price": "160", "call_value": "7500", "put_value": "400"},
        ],
        spot=150.0,
        top_n=3,
    )
    assert [r["strike_price"] for r in dist["top_call_oi_strikes"]] == [155.0, 150.0, 160.0]
    assert [r["strike_price"] for r in dist["top_put_oi_strikes"]] == [140.0, 145.0, 150.0]


def test_earnings_chunking_and_macro_event_radar() -> None:
    as_of = date(2026, 11, 24)
    chunks = build_earnings_date_chunks(as_of, as_of + timedelta(days=17), max_inclusive_days=7)
    assert len(chunks) == 3
    for b, e in chunks:
        assert (e - b).days <= 6
    assert chunks[0][0] == as_of
    assert chunks[-1][1] == as_of + timedelta(days=17)

    radar = filter_event_risk_radar(
        ["NVDA", "QQQ"],
        earnings_items=[
            {"code": "US.NVDA", "date": "2026-11-30", "session": "AMC"},
            {"code": "US.AAPL", "date": "2026-11-28"},
        ],
        macro_items=[
            {"country": "United States", "star": 2, "title": "US CPI YoY", "date": "2026-12-02"},
            {"country": "美国", "star": 3, "title": "Consumer Confidence", "date": "2026-11-26"},
            {"country": "Japan", "star": 3, "title": "BOJ Rate Decision", "date": "2026-11-27"},
            {"country": "US", "star": 1, "title": "MBA Mortgage Apps", "date": "2026-11-27"},
        ],
        as_of_date=as_of,
        max_dte=14,
    )
    assert len(radar["earnings"]) == 1
    assert radar["earnings"][0]["symbol"] == "NVDA"
    assert [m["title"] for m in radar["macro_events"]] == ["Consumer Confidence", "US CPI YoY"]


def test_scan_and_cli_json_with_partial_failures(capsys: pytest.CaptureFixture[str]) -> None:
    daily_bars = _make_daily_bars(60, start_price=120.5, step=0.5)
    intraday_bars = _make_60m_bars()
    chain, opt_snaps = _make_chain_and_snapshots("NVDA", spot=150.0, expiry="2026-12-04", dte=10, num_strikes=15)
    chain_q, opt_snaps_q = _make_chain_and_snapshots("QQQ", spot=500.0, expiry="2026-12-04", dte=10, num_strikes=15)
    opt_map = {row["code"]: row for row in (opt_snaps + opt_snaps_q)}

    recorded_calls: list[list[str]] = []

    def mock_runner(args: list[str]):
        recorded_calls.append(args)
        cmd = args[0]
        if cmd == "snapshot":
            codes = args[1 : args.index("--format")]
            assert len(codes) <= 60
            rows = []
            for c in codes:
                if c == "US.NVDA":
                    rows.append({"code": "US.NVDA", "last_price": "150.00", "prev_close_price": "149.00", "bid_price": "149.98", "ask_price": "150.02", "update_time": "2026-11-24 15:59:00"})
                elif c == "US.QQQ":
                    rows.append({"code": "US.QQQ", "last_price": "500.00", "prev_close_price": "498.00", "bid_price": "499.95", "ask_price": "500.05", "update_time": "2026-11-24 15:59:00"})
                elif c in opt_map:
                    rows.append(opt_map[c])
            return {"snapshot_list": rows}
        if cmd == "option-underlying-overview":
            return {
                "items": [
                    {"code": "US.NVDA", "iv": "0.42", "iv_rank": "45", "iv_percentile": "55", "historical_volatilities": [{"time_range": "30d", "hv": "0.38"}]},
                    {"code": "US.QQQ", "iv": "0.18", "iv_rank": "30", "iv_percentile": "35", "historical_volatilities": [{"time_range": "30d", "hv": "0.16"}]},
                ]
            }
        if cmd == "earnings-calendar":
            b_idx = args.index("--begin-date") + 1
            e_idx = args.index("--end-date") + 1
            span = (date.fromisoformat(args[e_idx]) - date.fromisoformat(args[b_idx])).days
            assert span <= 6
            return {"items": [{"code": "US.NVDA", "date": "2026-12-01", "session": "AMC"}]}
        if cmd == "economic-calendar-list":
            return {"items": [{"country": "US", "star": 3, "title": "FOMC Rate Decision", "date": "2026-12-03"}]}
        if cmd == "kline":
            return {"kline_list": intraday_bars if "9" in args else daily_bars}
        if cmd == "option" and args[1] == "chain":
            return {"option_chain": chain if args[2] == "US.NVDA" else chain_q}
        if cmd == "option-gamma-exposure":
            if args[1] == "US.QQQ":
                raise RuntimeError("simulated transient GEX timeout")
            return {"call_wall_strike": "160", "put_wall_strike": "140", "underlying_price": "150"}
        if cmd == "option-max-pain":
            return {"chains": [{"strike_date": "2026-12-04", "left_day": 10, "max_pain_strike": "150"}]}
        if cmd == "option-trade-interest-distribution":
            return {"items": [{"strike_price": "155", "call_value": "5000", "put_value": "1000"}]}
        if cmd == "option-underlying-his-statistic":
            return {"statistics": [{"time": "2026-11-23", "call_open_interest": "1000", "put_open_interest": "800"}, {"time": "2026-11-22", "call_open_interest": "900", "put_open_interest": "750"}]}
        if cmd == "option-event":
            return {"data": {"events": [{"code": "US.NVDA261204C00155000", "dte": "10", "vo_ratio": "1.8", "turnover": "250000"}]}}
        if cmd == "unusual" and args[1] == "technical-signals":
            raise RuntimeError("simulated signal failure")
        raise AssertionError(f"Unexpected call: {args}")

    exit_code = main(
        ["scan", "--symbols", "NVDA,QQQ", "--min-dte", "5", "--max-dte", "14", "--as-of", "2026-11-24", "--format", "json"],
        runner=mock_runner,
    )
    assert exit_code == 0
    out = json.loads(capsys.readouterr().out)
    assert out["as_of_date"] == "2026-11-24"
    assert out["symbols"] == ["NVDA", "QQQ"]
    assert len(out["event_risk_radar"]["earnings"]) == 1
    assert len(out["event_risk_radar"]["macro_events"]) == 1
    assert any("simulated signal failure" in w for w in out["results"]["NVDA"]["warnings"])
    assert any("simulated transient GEX timeout" in w for w in out["results"]["QQQ"]["warnings"])
    assert len(out["results"]["NVDA"]["expiry_analyses"]) == 1
    assert len(out["results"]["NVDA"]["expiry_analyses"][0]["spreads"]) == 4
    nvda_res = out["results"]["NVDA"]
    assert nvda_res["gex"]["call_wall_strike"] == pytest.approx(160.0)
    assert nvda_res["gex"]["put_wall_strike"] == pytest.approx(140.0)
    assert nvda_res["max_pain"][0]["max_pain_strike"] == pytest.approx(150.0)
    assert nvda_res["oi_delta"]["call_oi_delta"] == 100
    assert nvda_res["oi_delta"]["put_oi_delta"] == 50
    assert nvda_res["oi_distribution_top"]["expiry_date"] == "2026-12-04"
    assert nvda_res["oi_distribution_top"]["top_call_oi_strikes"][0]["strike_price"] == pytest.approx(155.0)
    assert len(nvda_res["unusual_option_events"]) == 1
    assert nvda_res["unusual_option_events"][0]["code"] == "US.NVDA261204C00155000"
    assert nvda_res["unusual_option_events"][0]["is_short_term"] is True
    assert nvda_res["unusual_option_events"][0]["is_high_vo"] is True

    # Verify equity snapshot and overview were batched once for both symbols
    assert any(c[0] == "snapshot" and "US.NVDA" in c and "US.QQQ" in c for c in recorded_calls)
    assert any(c[0] == "option-underlying-overview" and "US.NVDA,US.QQQ" in c for c in recorded_calls)

    # Also verify --format text runs cleanly
    exit_code_txt = main(
        ["scan", "--symbols", "NVDA", "--as-of", "2026-11-24", "--format", "text"],
        runner=mock_runner,
    )
    assert exit_code_txt == 0
    txt_out = capsys.readouterr().out
    assert "Short-Term Options Scan | As-Of: 2026-11-24" in txt_out
    assert "=== US.NVDA ===" in txt_out


def test_option_snapshot_batch_chunking_max_60() -> None:
    chain1, snaps1 = _make_chain_and_snapshots("NVDA", spot=150.0, expiry="2026-12-01", dte=7, num_strikes=24)
    chain2, snaps2 = _make_chain_and_snapshots("NVDA", spot=150.0, expiry="2026-12-04", dte=10, num_strikes=24)
    opt_map = {row["code"]: row for row in (snaps1 + snaps2)}
    snapshot_batch_sizes: list[int] = []

    def runner(args: list[str]):
        if args[0] == "snapshot":
            codes = args[1 : args.index("--format")]
            snapshot_batch_sizes.append(len(codes))
            if codes == ["US.NVDA"]:
                return {"snapshot_list": [{"code": "US.NVDA", "last_price": "150.0"}]}
            return {"snapshot_list": [opt_map[c] for c in codes if c in opt_map]}
        if args[0] == "option" and args[1] == "chain":
            return {"option_chain": chain1 + chain2}
        if args[0] == "option-underlying-overview":
            return {"items": [{"code": "US.NVDA", "iv": "0.4"}]}
        if args[0] == "kline":
            return {"kline_list": _make_daily_bars(25, start_price=140.0)}
        return {}

    out = scan_short_term_options(
        ["NVDA"],
        min_dte=5,
        max_dte=14,
        max_expiries=2,
        as_of_date=date(2026, 11, 24),
        runner=runner,
    )
    assert len(out["results"]["NVDA"]["expiry_analyses"]) == 2
    # 1 equity snapshot + 2 option snapshot chunks (60 + 36 = 96 contracts)
    assert snapshot_batch_sizes == [1, 60, 36]
    assert all(sz <= 60 for sz in snapshot_batch_sizes)


def test_quick_mode_and_out_file_and_worker_parity(tmp_path) -> None:
    calls: list[list[str]] = []

    def runner(args: list[str]):
        calls.append(list(args))
        cmd = args[0]
        if cmd == "snapshot":
            return {
                "snapshot_list": [
                    {"code": "US.NVDA", "last_price": "140.0", "prev_close_price": "138.0"},
                    {"code": "US.AMD", "last_price": "120.0", "prev_close_price": "119.0"},
                ]
            }
        if cmd == "option-underlying-overview":
            return {
                "items": [
                    {
                        "code": "US.NVDA",
                        "iv": "0.45",
                        "iv_rank": "42",
                        "iv_percentile": "55",
                        "historical_volatilities": [{"time_range": "30", "hv": "0.38"}],
                    },
                    {
                        "code": "US.AMD",
                        "iv": "0.52",
                        "iv_rank": "60",
                        "iv_percentile": "68",
                        "historical_volatilities": [{"time_range": "30", "hv": "0.40"}],
                    },
                ]
            }
        if cmd == "earnings-calendar":
            return {"items": [{"code": "US.NVDA", "date": "2026-11-30", "session": "AMC"}]}
        if cmd == "economic-calendar-list":
            return {"items": [{"date": "2026-12-01", "country": "US", "star": 3, "title": "ISM Manufacturing"}]}
        if cmd == "kline":
            return {"kline_list": _make_daily_bars(30, start_price=130.0)}
        if cmd == "option" and args[1] == "chain":
            chain, _ = _make_chain_and_snapshots("NVDA", spot=140.0, expiry="2026-12-04", dte=10, num_strikes=6)
            return {"option_chain": chain}
        return {}

    out_path = tmp_path / "nested" / "sto_quick.json"
    exit_code = main(
        [
            "scan",
            "--symbols",
            "NVDA,AMD",
            "--as-of",
            "2026-11-24",
            "--mode",
            "quick",
            "--workers",
            "4",
            "--out",
            str(out_path),
        ],
        runner=runner,
    )
    assert exit_code == 0
    assert out_path.is_file()
    payload = json.loads(out_path.read_text(encoding="utf-8"))
    assert payload["mode"] == "quick"
    assert payload["symbols"] == ["NVDA", "AMD"]
    assert payload["results"]["NVDA"]["expiry_analyses"] == []
    assert payload["results"]["NVDA"]["technicals"]["last_close"] is not None
    # Quick mode must skip heavy option chain / GEX / max pain / 60m calls
    assert not any(c[0] in {"option", "option-gamma-exposure", "option-max-pain"} for c in calls)
    assert not any(c[0] == "kline" and "--ktype" in c and c[c.index("--ktype") + 1] == "9" for c in calls)

    # Concurrent workers vs serial workers yield deterministic full-scan parity
    serial_out = scan_short_term_options(
        ["NVDA", "AMD"],
        as_of_date=date(2026, 11, 24),
        workers=1,
        runner=runner,
    )
    parallel_out = scan_short_term_options(
        ["NVDA", "AMD"],
        as_of_date=date(2026, 11, 24),
        workers=4,
        runner=runner,
    )
    assert serial_out == parallel_out
    chain_calls = [c for c in calls if len(c) >= 2 and c[0] == "option" and c[1] == "chain"]
    assert chain_calls
    assert all(
        "--start" in c
        and c[c.index("--start") + 1] == "2026-11-29"
        and "--end" in c
        and c[c.index("--end") + 1] == "2026-12-08"
        and "--filter-standard" in c
        and c[c.index("--filter-standard") + 1] == "STANDARD"
        for c in chain_calls
    )

    # Empty filtered chain falls back cleanly to unfiltered STANDARD chain
    fallback_calls: list[list[str]] = []
    amd_chain, amd_snaps = _make_chain_and_snapshots(
        "AMD", spot=120.0, expiry="2026-12-18", dte=24, num_strikes=6
    )

    def fallback_runner(args: list[str]):
        fallback_calls.append(list(args))
        if args[0] == "snapshot" and args[1] == "US.AMD":
            return {"snapshot_list": [{"code": "US.AMD", "last_price": "120.0"}]}
        if args[0] == "snapshot":
            return {"snapshot_list": amd_snaps}
        if args[0] == "option" and args[1] == "chain":
            if "--start" in args:
                return {"option_chain": []}
            return {"option_chain": amd_chain}
        if args[0] == "kline":
            return {"kline_list": _make_daily_bars(30, start_price=115.0)}
        return {}

    fb_out = scan_short_term_options(
        ["AMD"],
        min_dte=5,
        max_dte=14,
        as_of_date=date(2026, 11, 24),
        workers=1,
        runner=fallback_runner,
    )
    fb_chain_calls = [c for c in fallback_calls if len(c) >= 2 and c[0] == "option" and c[1] == "chain"]
    assert len(fb_chain_calls) == 2
    assert "--start" in fb_chain_calls[0]
    assert "--start" not in fb_chain_calls[1]
    assert fb_chain_calls[1][fb_chain_calls[1].index("--filter-standard") + 1] == "STANDARD"
    assert fb_out["results"]["AMD"]["selected_expiries"] == ["2026-12-18"]


def test_option_chain_transient_timeout_retries_once() -> None:
    amd_chain, amd_snaps = _make_chain_and_snapshots(
        "AMD", spot=120.0, expiry="2026-12-04", dte=10, num_strikes=6
    )
    chain_attempts = 0

    def flaky_runner(args: list[str]):
        nonlocal chain_attempts
        if args[0] == "snapshot" and args[1] == "US.AMD":
            return {"snapshot_list": [{"code": "US.AMD", "last_price": "120.0"}]}
        if args[0] == "snapshot":
            return {"snapshot_list": amd_snaps}
        if args[0] == "option" and args[1] == "chain":
            chain_attempts += 1
            if chain_attempts == 1:
                raise RuntimeError("context deadline exceeded")
            return {"option_chain": amd_chain}
        if args[0] == "kline":
            return {"kline_list": _make_daily_bars(30, start_price=115.0)}
        return {}

    out = scan_short_term_options(
        ["AMD"],
        min_dte=5,
        max_dte=14,
        as_of_date=date(2026, 11, 24),
        workers=1,
        runner=flaky_runner,
    )
    assert chain_attempts == 2
    assert out["results"]["AMD"]["selected_expiries"] == ["2026-12-04"]
    assert not any("option chain" in w for w in out["results"]["AMD"]["warnings"])


def test_realized_vol_pricing_credit_width_wing_tolerance_and_dense_strikes() -> None:
    # 1. Close-to-close realized vol fields in compute_technicals
    bars_60 = _make_daily_bars(60, start_price=100.0, step=0.5)
    tech_60 = compute_technicals(bars_60, [])
    assert tech_60["rv14_pct"] is not None and tech_60["rv14_pct"] > 0.0
    assert tech_60["rv20_pct"] is not None and tech_60["rv20_pct"] > 0.0
    assert tech_60["rv30_pct"] is not None and tech_60["rv30_pct"] > 0.0

    tech_10 = compute_technicals(_make_daily_bars(10, start_price=100.0, step=0.5), [])
    assert tech_10["rv14_pct"] is None
    assert tech_10["rv20_pct"] is None
    assert tech_10["rv30_pct"] is None

    # 2. Apples-to-apples EM vs realized move + vol_regime classification
    # straddle_em = $6.0 on spot=$150, dte=10 -> implies ~30.2% annualized IV
    _, snaps = _make_chain_and_snapshots("NVDA", spot=150.0, expiry="2026-12-04", dte=10)
    rich_res = compute_expected_move_and_spreads(
        spot=150.0,
        expiry_date="2026-12-04",
        dte=10,
        option_snapshots=snaps,
        atr14=5.0,
        rv20_pct=20.0,
        iv_percentile=80.0,
        call_wall=155.0,
        put_wall=145.0,
    )
    assert rich_res["realized_em_source"] == "rv20_close_to_close"
    assert rich_res["em_to_realized_ratio"] > 1.15
    assert rich_res["vol_pricing"] == "rich"
    assert rich_res["vol_regime"] == "rich_vol_seller_favored"

    high_ivp_res = compute_expected_move_and_spreads(
        spot=150.0,
        expiry_date="2026-12-04",
        dte=10,
        option_snapshots=snaps,
        atr14=5.0,
        rv20_pct=80.0,
        iv_percentile=95.0,
    )
    assert high_ivp_res["vol_pricing"] == "cheap"
    assert high_ivp_res["vol_regime"] == "elevated_ivp_defined_risk_seller_viable"

    # 3. Low-premium OTM protection wing ($0.30/$0.35 -> 15.4% pct spread, $0.05 <= $0.10 abs spread) stays valid
    _, wing_snaps = _make_chain_and_snapshots(
        "HIGHP", spot=400.0, expiry="2026-12-04", dte=10, num_strikes=37, strike_step=2.5
    )
    for row in wing_snaps:
        k = float(row["option_strike_price"])
        if row["option_type"] == "PUT" and k <= 375.0:
            dist = 400.0 - k
            if k <= 360.0:
                row["bid_price"] = "0.30"
                row["ask_price"] = "0.35"
                row["last_price"] = "0.32"
            else:
                mid = max(0.80, 3.6 - (dist - 25.0) * 0.16)
                row["bid_price"] = f"{mid - 0.03:.2f}"
                row["ask_price"] = f"{mid + 0.03:.2f}"
                row["last_price"] = f"{mid:.2f}"
        if row["option_type"] == "CALL" and k >= 425.0:
            if k >= 440.0:
                row["bid_price"] = "0.30"
                row["ask_price"] = "0.35"
                row["last_price"] = "0.32"
            else:
                dist = k - 400.0
                mid = max(0.80, 3.6 - (dist - 25.0) * 0.16)
                row["bid_price"] = f"{mid - 0.03:.2f}"
                row["ask_price"] = f"{mid + 0.03:.2f}"
                row["last_price"] = f"{mid:.2f}"

    adaptive_res = compute_expected_move_and_spreads(
        spot=400.0,
        expiry_date="2026-12-04",
        dte=10,
        option_snapshots=wing_snaps,
        atr14=12.0,
        rv20_pct=45.0,
        iv_percentile=88.0,
        call_wall=420.0,
        put_wall=380.0,
    )
    spreads_by_name = {sp["strategy"]: sp for sp in adaptive_res["spreads"]}
    bull_put = spreads_by_name["bull_put_credit_spread"]
    assert 7.5 <= bull_put["width"] <= 12.5
    assert bull_put["natural_price"] is not None and bull_put["natural_price"] > 0.0
    assert bull_put["liquidity_ok"] is True
    assert bull_put["wall_alignment"] in {"outside_put_wall", "inside_put_wall"}

    # 4. Dense $1-increment chain (SPY-like) spans both ATM core and outer wings within cap=24
    dense_chain: list[dict] = []
    for k in range(670, 771):
        for opt_type in ("CALL", "PUT"):
            dense_chain.append(
                {
                    "code": f"US.SPY261204{opt_type[0]}{k * 1000:08d}",
                    "strike_price": str(k),
                    "strike_time": "2026-12-04",
                    "option_type": opt_type,
                    "option_standard_type": "STANDARD",
                }
            )
    dense_sel = select_target_option_contracts(
        dense_chain,
        spot=720.0,
        as_of_date=date(2026, 11, 24),
        min_dte=5,
        max_dte=14,
        max_expiries=1,
        max_strikes_per_expiry=24,
    )
    selected_strikes = {c["strike_price"] for c in dense_sel["expiries_detail"]["2026-12-04"]["contracts"]}
    assert len(selected_strikes) == 24
    assert 720.0 in selected_strikes
    assert any(k <= 695.0 for k in selected_strikes)
    assert any(k >= 745.0 for k in selected_strikes)


def _make_income_chain_and_snapshots(
    symbol: str,
    spot: float,
    expiry: str,
    dte: int,
    *,
    num_strikes: int = 41,
    strike_step: float = 2.5,
) -> tuple[list[dict], list[dict]]:
    """Build synthetic chain + snapshots spanning 0.08–0.35 delta on both puts and calls."""
    chain: list[dict] = []
    snaps: list[dict] = []
    half = num_strikes // 2
    for idx in range(-half, half + 1):
        strike = round(spot + idx * strike_step, 2)
        if strike <= 0:
            continue
        dist = strike - spot
        # put_delta goes from -0.50 (at spot) -> 0 (deep OTM low strike); call_delta goes +0.50 -> 0 (deep OTM high strike)
        put_delta = max(-0.92, min(-0.04, -0.50 - (dist / (spot * 0.11))))
        call_delta = max(0.04, min(0.92, 0.50 - (dist / (spot * 0.11))))
        # Smoothly increasing OTM value as |delta| rises from 0.04 -> 0.50
        put_mid = max(0.12, round(0.12 + max(0.0, -put_delta) * 12.0, 2))
        call_mid = max(0.12, round(0.12 + max(0.0, call_delta) * 12.0, 2))
        for opt_type, delta, mid in (("CALL", call_delta, call_mid), ("PUT", put_delta, put_mid)):
            code = f"US.{symbol}261204{opt_type[0]}{int(round(strike * 1000)):08d}"
            chain.append(
                {
                    "code": code,
                    "strike_price": str(strike),
                    "strike_time": expiry,
                    "option_type": opt_type,
                    "option_standard_type": "STANDARD",
                    "expiration_cycle": "WEEK",
                }
            )
            half_spread = 0.03 if mid < 1.0 else 0.05
            snaps.append(
                {
                    "code": code,
                    "option_strike_price": str(strike),
                    "option_type": opt_type,
                    "option_standard_type": "STANDARD",
                    "bid_price": f"{max(0.05, mid - half_spread):.2f}",
                    "ask_price": f"{mid + half_spread:.2f}",
                    "last_price": f"{mid:.2f}",
                    "option_open_interest": 1200,
                    "volume": 350,
                    "option_implied_volatility": "24.5",
                    "delta": f"{delta:.4f}",
                    "gamma": "0.02",
                    "theta": "-0.12",
                    "vega": "0.18",
                    "update_time": "2026-11-24 11:00:00",
                }
            )
    return chain, snaps


def test_income_profile_iron_condor_budget_dense_strikes_and_candidates(tmp_path) -> None:
    # 1. Income profile skips debit spreads, picks 0.10-0.20 delta, respects max_loss=600, builds iron_condor
    _, spy_snaps = _make_income_chain_and_snapshots("SPY", spot=500.0, expiry="2026-12-04", dte=10)
    res = compute_expected_move_and_spreads(
        spot=500.0,
        expiry_date="2026-12-04",
        dte=10,
        option_snapshots=spy_snaps,
        atr14=6.0,
        rv20_pct=15.0,
        iv_percentile=78.0,
        call_wall=515.0,
        put_wall=485.0,
        profile="income",
        max_loss_per_spread=600.0,
    )
    by_strat = {sp["strategy"]: sp for sp in res["spreads"]}
    assert "bull_call_debit_spread" not in by_strat
    assert "bear_put_debit_spread" not in by_strat
    assert {"bull_put_credit_spread", "bear_call_credit_spread", "iron_condor"} <= set(by_strat.keys())

    bp = by_strat["bull_put_credit_spread"]
    bc = by_strat["bear_call_credit_spread"]
    ic = by_strat["iron_condor"]
    assert -0.25 <= bp["short_leg"]["delta"] <= -0.08
    assert 0.08 <= bc["short_leg"]["delta"] <= 0.25
    assert bp["wall_alignment"] == "outside_put_wall"
    assert bc["wall_alignment"] == "outside_call_wall"
    assert bp["within_max_loss_budget"] is True
    assert bc["within_max_loss_budget"] is True
    assert bp["max_loss_usd"] <= 600.0
    assert bc["max_loss_usd"] <= 600.0

    expected_ic_profit = round((bp["mid_price"] + bc["mid_price"]) * 100.0, 2)
    expected_ic_width = max(bp["width"], bc["width"])
    expected_ic_loss = round((expected_ic_width - (bp["mid_price"] + bc["mid_price"])) * 100.0, 2)
    assert ic["max_profit_usd"] == expected_ic_profit
    assert ic["max_loss_usd"] == expected_ic_loss
    assert ic["within_max_loss_budget"] is True
    assert ic["wall_alignment"] == "outside_both_walls"
    assert ic["breakeven_low"] == round(bp["short_leg"]["strike"] - (bp["mid_price"] + bc["mid_price"]), 4)
    assert ic["breakeven_high"] == round(bc["short_leg"]["strike"] + (bp["mid_price"] + bc["mid_price"]), 4)
    assert ic["pop_est_pct"] >= 60.0
    assert ic["take_profit_50_usd"] == round(expected_ic_profit * 0.50, 2)
    assert ic["stop_loss_150_usd"] == round(expected_ic_profit * 1.50, 2)

    # 2. Dense $1-strike ETF under profile='income' keeps <= 30 strikes and covers <=$5 spacing in 1%-7% income zone
    dense_chain: list[dict] = []
    for k in range(525, 676):
        for opt_type in ("CALL", "PUT"):
            dense_chain.append(
                {
                    "code": f"US.SPY261204{opt_type[0]}{k * 1000:08d}",
                    "strike_price": str(k),
                    "strike_time": "2026-12-04",
                    "option_type": opt_type,
                    "option_standard_type": "STANDARD",
                }
            )
    dense_sel = select_target_option_contracts(
        dense_chain,
        spot=600.0,
        as_of_date=date(2026, 11, 24),
        min_dte=7,
        max_dte=14,
        max_expiries=1,
        max_strikes_per_expiry=30,
        profile="income",
    )
    sel_strikes = sorted({c["strike_price"] for c in dense_sel["expiries_detail"]["2026-12-04"]["contracts"]})
    assert len(sel_strikes) == 30
    assert 600.0 in sel_strikes
    put_zone = [k for k in sel_strikes if 558.0 <= k <= 594.0]
    call_zone = [k for k in sel_strikes if 606.0 <= k <= 642.0]
    assert len(put_zone) >= 6 and len(call_zone) >= 6
    assert max(b - a for a, b in zip(put_zone, put_zone[1:], strict=False)) <= 7.0
    assert max(b - a for a, b in zip(call_zone, call_zone[1:], strict=False)) <= 7.0

    # 3. End-to-end income scan filters out symbols with earnings and populates ranked income_candidates + CLI text/out
    spy_chain, spy_full_snaps = _make_income_chain_and_snapshots("SPY", spot=500.0, expiry="2026-12-04", dte=10)
    nvda_chain, nvda_full_snaps = _make_income_chain_and_snapshots("NVDA", spot=140.0, expiry="2026-12-04", dte=10)

    def runner(args: list[str]):
        cmd = args[0]
        if cmd == "snapshot" and "US.SPY" in args:
            return {
                "snapshot_list": [
                    {"code": "US.SPY", "last_price": "500.0", "prev_close_price": "499.0"},
                    {"code": "US.NVDA", "last_price": "140.0", "prev_close_price": "139.0"},
                ]
            }
        if cmd == "snapshot":
            if any("SPY" in c for c in args):
                return {"snapshot_list": spy_full_snaps}
            return {"snapshot_list": nvda_full_snaps}
        if cmd == "option-underlying-overview":
            return {
                "items": [
                    {"code": "US.SPY", "iv": "0.19", "iv_rank": "55", "iv_percentile": "76", "historical_volatilities": []},
                    {"code": "US.NVDA", "iv": "0.50", "iv_rank": "70", "iv_percentile": "85", "historical_volatilities": []},
                ]
            }
        if cmd == "earnings-calendar":
            # NVDA has earnings inside the 14-day window -> must be excluded from income_candidates
            return {"items": [{"code": "US.NVDA", "date": "2026-12-01", "session": "AMC"}]}
        if cmd == "economic-calendar-list":
            return {"items": []}
        if cmd == "kline":
            start_px = 490.0 if "US.SPY" in args[1] else 130.0
            return {"kline_list": _make_daily_bars(40, start_price=start_px, step=0.2)}
        if cmd == "option" and args[1] == "chain":
            return {"option_chain": spy_chain if "US.SPY" in args else nvda_chain}
        if cmd == "option-gamma-exposure":
            if "US.SPY" in args:
                return {"call_wall_strike": "515", "put_wall_strike": "485"}
            return {"call_wall_strike": "148", "put_wall_strike": "132"}
        return {}

    out_path = tmp_path / "income_scan.json"
    rc = main(
        [
            "scan",
            "--symbols",
            "SPY,NVDA",
            "--profile",
            "income",
            "--max-loss",
            "600",
            "--as-of",
            "2026-11-24",
            "--workers",
            "1",
            "--out",
            str(out_path),
        ],
        runner=runner,
    )
    assert rc == 0
    payload = json.loads(out_path.read_text(encoding="utf-8"))
    assert payload["profile"] == "income"
    assert payload["min_dte"] == 7
    assert payload["max_loss_per_spread_usd"] == 600.0
    cands = payload["income_candidates"]
    assert len(cands) >= 1
    assert all(c["symbol"] == "SPY" for c in cands)
    assert all(c["max_loss_usd"] <= 600.0 for c in cands)
    assert all(
        c["pop_est_pct"] >= (65.0 if c["strategy"] == "iron_condor" else 75.0)
        for c in cands
    )
    txt = format_scan_text(payload)
    assert "Profile: income" in txt
    assert "Weekly Income Top Candidates" in txt
    assert "iron_condor:" in txt


def test_macro_timestamps_holidays_friday_five_dollar_strikes_speedup_and_sab_grades() -> None:
    # 1. Macro timestamp parsing (Unix epoch seconds -> exact NY date + HH:MM ET)
    radar = filter_event_risk_radar(
        ["SPY"],
        earnings_items=[],
        macro_items=[
            {
                "country": "United States",
                "star": 3,
                "title": "U.S. Core PCE Price Index Month-over-Month",
                "timestamp": 1795613400,  # 2026-11-25 08:30:00 EST
            }
        ],
        as_of_date=date(2026, 11, 25),
        max_dte=14,
    )
    assert len(radar["macro_events"]) == 1
    ev = radar["macro_events"][0]
    assert ev["date"] == "2026-11-25"
    assert ev["time_et"] == "08:30 ET"
    assert ev["days_away"] == 0
    hol_names = {h["name"] for h in radar["us_holidays"]}
    assert "Thanksgiving Day" in hol_names
    assert "Day After Thanksgiving (13:00 ET Early Close)" in hol_names

    # 2. Holiday theta bonus detector for Thanksgiving short week
    holidays_2026 = get_us_market_holidays(2026)
    assert any(h["date"] == "2026-11-26" and h["type"] == "full_close" for h in holidays_2026)
    hol_summary = summarize_us_market_holidays(date(2026, 11, 25), date(2026, 12, 4), include_start=False)
    assert hol_summary["holiday_closed_days"] == 1
    assert hol_summary["early_close_days"] == 1
    assert hol_summary["holiday_theta_bonus_days"] == 1.5
    assert hol_summary["holiday_theta_tailwind"] is True

    # 3. prefer_friday selects Friday expiries ahead of daily Wed/Thu expiries + $5 ETF strikes
    multi_exp_chain: list[dict] = []
    for exp_str in ("2026-12-02", "2026-12-03", "2026-12-04", "2026-12-11"):
        for k in range(660, 781):
            for opt_type in ("CALL", "PUT"):
                multi_exp_chain.append(
                    {
                        "code": f"US.SPY{exp_str.replace('-', '')[2:]}{opt_type[0]}{k * 1000:08d}",
                        "strike_price": str(k),
                        "strike_time": exp_str,
                        "option_type": opt_type,
                        "option_standard_type": "STANDARD",
                    }
                )
    fri_sel = select_target_option_contracts(
        multi_exp_chain,
        spot=720.0,
        as_of_date=date(2026, 11, 27),
        min_dte=7,
        max_dte=14,
        max_expiries=2,
        max_strikes_per_expiry=30,
        profile="income",
        prefer_friday=True,
    )
    assert fri_sel["selected_expiries"] == ["2026-12-04", "2026-12-11"]
    sel_strikes_dec04 = sorted(
        {c["strike_price"] for c in fri_sel["expiries_detail"]["2026-12-04"]["contracts"]}
    )
    assert len(sel_strikes_dec04) == 30
    for expected_five in (685.0, 690.0, 740.0, 745.0, 750.0):
        assert expected_five in sel_strikes_dec04

    # 4. Income mode skips 60m kline, option-event, technical-signals, and oi-distribution
    spy_chain, spy_snaps = _make_income_chain_and_snapshots("SPY", spot=500.0, expiry="2026-12-04", dte=9)
    income_calls: list[list[str]] = []

    def speed_runner(args: list[str]):
        income_calls.append(list(args))
        cmd = args[0]
        if cmd == "snapshot" and "US.SPY" in args:
            return {
                "snapshot_list": [
                    {
                        "code": "US.SPY",
                        "last_price": "500.0",
                        "prev_close_price": "498.0",
                        "after_price": "502.5",
                    }
                ]
            }
        if cmd == "snapshot":
            return {"snapshot_list": spy_snaps}
        if cmd == "option-underlying-overview":
            return {"items": [{"code": "US.SPY", "iv": "0.22", "iv_percentile": "78"}]}
        if cmd == "earnings-calendar":
            return {"items": []}
        if cmd == "economic-calendar-list":
            return {"items": []}
        if cmd == "kline":
            return {"kline_list": _make_daily_bars(40, start_price=480.0, step=0.5)}
        if cmd == "option" and args[1] == "chain":
            return {"option_chain": spy_chain}
        if cmd == "option-gamma-exposure":
            return {"call_wall_strike": "515", "put_wall_strike": "485"}
        return {}

    fast_out = scan_short_term_options(
        ["SPY"],
        profile="income",
        as_of_date=date(2026, 11, 25),
        workers=1,
        runner=speed_runner,
    )
    assert not any(c[0] == "option-event" for c in income_calls)
    assert not any(c[0] == "unusual" for c in income_calls)
    assert not any(c[0] == "option-trade-interest-distribution" for c in income_calls)
    assert not any(c[0] == "kline" and "--ktype" in c and c[c.index("--ktype") + 1] == "9" for c in income_calls)
    assert fast_out["results"]["SPY"]["spot"]["extended_gap_pct"] == 0.5
    assert fast_out["results"]["SPY"]["expiry_analyses"][0]["holiday_theta_tailwind"] is True

    # 5. Fee gate + S/A/B grading (S for post-rally Bear Call, B for oversold Bear Call, IC included >=65%)
    mock_results = {
        "QQQ": {
            "spot": {"spot_price": 640.0, "extended_gap_pct": 0.2},
            "volatility_overview": {"iv_percentile": 85.0},
            "technicals": {"ret_1d_pct": 1.8, "ret_5d_pct": 3.0, "rsi14": 63.0, "atr14_pct": 1.5, "trend_alignment": "bullish"},
            "earnings_in_window": [],
            "expiry_analyses": [
                {
                    "expiry_date": "2026-12-04",
                    "dte": 9,
                    "vol_regime": "rich_vol_seller_favored",
                    "holiday_theta_tailwind": False,
                    "holiday_theta_bonus_days": 0.0,
                    "spreads": [
                        {
                            "strategy": "bear_call_credit_spread",
                            "type": "credit",
                            "long_leg": {"code": "C2", "strike": 675.0, "bid": 1.2, "ask": 1.25, "delta": 0.11, "oi": 1000, "iv": 22.0},
                            "short_leg": {"code": "C1", "strike": 670.0, "bid": 2.0, "ask": 2.06, "delta": 0.16, "oi": 1500, "iv": 23.0},
                            "width": 5.0,
                            "mid_price": 0.805,
                            "natural_price": 0.75,
                            "credit_to_width_pct": 16.1,
                            "max_profit_usd": 80.5,
                            "max_loss_usd": 419.5,
                            "ror_pct": 19.19,
                            "weekly_ror_pct": 14.93,
                            "pop_est_pct": 84.0,
                            "take_profit_50_usd": 40.25,
                            "est_roundtrip_fee_usd": 3.0,
                            "net_tp50_after_fee_usd": 37.25,
                            "fee_to_tp50_pct": 7.45,
                            "stop_loss_150_usd": 120.75,
                            "wall_alignment": "outside_call_wall",
                            "short_distance_em_ratio": 1.15,
                            "within_max_loss_budget": True,
                            "liquidity_ok": True,
                        },
                        {
                            "strategy": "iron_condor",
                            "type": "credit",
                            "put_long_leg": {"code": "P2", "strike": 600.0, "bid": 1.1, "ask": 1.15, "delta": -0.10, "oi": 900, "iv": 28.0},
                            "put_short_leg": {"code": "P1", "strike": 605.0, "bid": 1.8, "ask": 1.86, "delta": -0.15, "oi": 1100, "iv": 27.0},
                            "call_short_leg": {"code": "C1", "strike": 670.0, "bid": 2.0, "ask": 2.06, "delta": 0.16, "oi": 1500, "iv": 23.0},
                            "call_long_leg": {"code": "C2", "strike": 675.0, "bid": 1.2, "ask": 1.25, "delta": 0.11, "oi": 1000, "iv": 22.0},
                            "width": 5.0,
                            "mid_price": 1.51,
                            "natural_price": 1.39,
                            "credit_to_width_pct": 30.2,
                            "max_profit_usd": 151.0,
                            "max_loss_usd": 349.0,
                            "ror_pct": 43.27,
                            "weekly_ror_pct": 33.65,
                            "pop_est_pct": 69.0,
                            "take_profit_50_usd": 75.5,
                            "est_roundtrip_fee_usd": 6.0,
                            "net_tp50_after_fee_usd": 69.5,
                            "fee_to_tp50_pct": 7.95,
                            "stop_loss_150_usd": 226.5,
                            "wall_alignment": "outside_both_walls",
                            "within_max_loss_budget": True,
                            "liquidity_ok": True,
                        },
                    ],
                }
            ],
        },
        "TLT": {
            "spot": {"spot_price": 81.5, "extended_gap_pct": 0.0},
            "volatility_overview": {"iv_percentile": 65.0},
            "technicals": {"ret_1d_pct": -0.2, "ret_5d_pct": 1.0, "rsi14": 55.0, "atr14_pct": 0.9, "trend_alignment": "mixed"},
            "earnings_in_window": [],
            "expiry_analyses": [
                {
                    "expiry_date": "2026-12-04",
                    "dte": 9,
                    "vol_regime": "fair_vol_balanced",
                    "holiday_theta_tailwind": False,
                    "holiday_theta_bonus_days": 0.0,
                    "spreads": [
                        {
                            "strategy": "bull_put_credit_spread",
                            "type": "credit",
                            "long_leg": {"code": "TL1", "strike": 79.5, "bid": 0.08, "ask": 0.09, "delta": -0.10, "oi": 500, "iv": 12.0},
                            "short_leg": {"code": "TL2", "strike": 80.0, "bid": 0.16, "ask": 0.17, "delta": -0.18, "oi": 900, "iv": 12.0},
                            "width": 0.5,
                            "mid_price": 0.08,
                            "natural_price": 0.07,
                            "credit_to_width_pct": 16.0,
                            "max_profit_usd": 8.0,
                            "max_loss_usd": 42.0,
                            "ror_pct": 19.05,
                            "weekly_ror_pct": 14.82,
                            "pop_est_pct": 82.0,
                            "take_profit_50_usd": 4.0,
                            "est_roundtrip_fee_usd": 3.0,
                            "net_tp50_after_fee_usd": 1.0,
                            "fee_to_tp50_pct": 75.0,
                            "stop_loss_150_usd": 12.0,
                            "wall_alignment": "outside_put_wall",
                            "short_distance_em_ratio": 1.2,
                            "within_max_loss_budget": True,
                            "liquidity_ok": True,
                        }
                    ],
                }
            ],
        },
        "IWM": {
            "spot": {"spot_price": 265.0, "extended_gap_pct": -0.2},
            "volatility_overview": {"iv_percentile": 70.0},
            "technicals": {"ret_1d_pct": -2.1, "ret_5d_pct": -3.2, "rsi14": 36.0, "atr14_pct": 2.0, "trend_alignment": "bearish"},
            "earnings_in_window": [],
            "expiry_analyses": [
                {
                    "expiry_date": "2026-12-04",
                    "dte": 9,
                    "vol_regime": "elevated_ivp_defined_risk_seller_viable",
                    "holiday_theta_tailwind": False,
                    "holiday_theta_bonus_days": 0.0,
                    "spreads": [
                        {
                            "strategy": "bear_call_credit_spread",
                            "type": "credit",
                            "long_leg": {"code": "IC2", "strike": 278.0, "bid": 0.44, "ask": 0.46, "delta": 0.11, "oi": 900, "iv": 20.0},
                            "short_leg": {"code": "IC1", "strike": 275.0, "bid": 0.85, "ask": 0.89, "delta": 0.16, "oi": 1100, "iv": 21.0},
                            "width": 3.0,
                            "mid_price": 0.42,
                            "natural_price": 0.39,
                            "credit_to_width_pct": 14.0,
                            "max_profit_usd": 42.0,
                            "max_loss_usd": 258.0,
                            "ror_pct": 16.28,
                            "weekly_ror_pct": 12.66,
                            "pop_est_pct": 84.0,
                            "take_profit_50_usd": 21.0,
                            "est_roundtrip_fee_usd": 3.0,
                            "net_tp50_after_fee_usd": 18.0,
                            "fee_to_tp50_pct": 14.29,
                            "stop_loss_150_usd": 63.0,
                            "wall_alignment": "outside_call_wall",
                            "short_distance_em_ratio": 1.1,
                            "within_max_loss_budget": True,
                            "liquidity_ok": True,
                        }
                    ],
                }
            ],
        },
    }
    graded = build_income_candidates(mock_results, max_loss_per_spread=600.0)
    assert [c["symbol"] for c in graded] == ["QQQ", "QQQ", "IWM"]  # TLT $0.08 excluded by fee gate
    assert graded[0]["grade"] == "S"
    assert "bear_call_post_rally_tailwind" in graded[0]["timing_tailwinds"]
    assert graded[1]["strategy"] == "iron_condor" and graded[1]["grade"] == "A"
    assert graded[2]["grade"] == "B"
    assert "bear_call_oversold_bounce_risk" in graded[2]["timing_headwinds"]

    # 6. Missing IVP must not pass S-grade gate, NaN technicals degrade cleanly, and include_start=True aligns holiday & weekday range
    no_ivp_results = {
        "QQQ": {
            **mock_results["QQQ"],
            "volatility_overview": {"iv_percentile": None},
            "technicals": {
                "ret_1d_pct": float("nan"),
                "ret_5d_pct": 3.0,
                "rsi14": 63.0,
                "atr14_pct": 1.5,
                "trend_alignment": "bullish",
            },
        }
    }
    no_ivp_graded = build_income_candidates(no_ivp_results, max_loss_per_spread=600.0)
    assert no_ivp_graded[0]["grade"] == "A"
    thanksgiving_only = summarize_us_market_holidays(
        date(2026, 11, 26), date(2026, 11, 26), include_start=True
    )
    assert thanksgiving_only["holiday_closed_days"] == 1
    assert thanksgiving_only["effective_trading_days"] == 0.0
    thanksgiving_bridge = summarize_us_market_holidays(
        date(2026, 11, 26), date(2026, 11, 27), include_start=True
    )
    assert thanksgiving_bridge["holiday_closed_days"] == 1
    assert thanksgiving_bridge["early_close_days"] == 1
    assert thanksgiving_bridge["effective_trading_days"] == 0.5
