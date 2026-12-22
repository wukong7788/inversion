from copy import deepcopy
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from src.data_provider import FixtureProvider
from strategies.options_advisor.data import load_fixture
from strategies.options_advisor.engine import analyze_snapshot
from strategies.options_advisor import engine
from strategies.options_advisor.models import InputError

FIXTURES = Path(__file__).parent / "fixtures" / "options_advisor"
OMDO_FIXTURES = Path(__file__).parent / "fixtures" / "omdo"

def test_offline_fixtures_cover_three_rules():
    expected = {"income_case.json": "BULL_PUT_SPREAD", "protect_case.json": "PROTECTIVE_PUT", "leap_case.json": "LEAP_CALL"}
    for name, strategy in expected.items():
        result = analyze_snapshot(load_fixture(FIXTURES / name))
        assert result["strategy"] == strategy
        assert result["status"] == "CANDIDATE"
        assert result["data_mode"] == "DEMO"

def test_heavy_position_overrides_leap_and_open_options_blocks():
    raw = load_fixture(FIXTURES / "leap_case.json")
    raw.update(shares=200, position_state="heavy", has_open_options=False)
    assert analyze_snapshot(raw)["strategy"] == "PROTECTIVE_PUT"
    raw["has_open_options"] = True
    result = analyze_snapshot(raw)
    assert result["status"] == "WATCH"
    assert result["primary_candidate"] is None

def test_bps_earnings_and_bad_quote_cannot_make_candidate():
    raw = load_fixture(FIXTURES / "income_case.json")
    raw["events"]["next_earnings_date"] = "2026-07-31"
    result = analyze_snapshot(raw)
    assert result["status"] == "WATCH"
    assert "EARNINGS_INSIDE_SPREAD" in result["failed_rules"]
    raw = load_fixture(FIXTURES / "income_case.json")
    raw["contracts"][1]["ask"] = "0"
    assert analyze_snapshot(raw)["primary_candidate"] is None

@pytest.mark.parametrize("earnings, reason", [("2026-07-30", "EARNINGS_INSIDE_SPREAD"), ("2026-07-31", "EARNINGS_INSIDE_SPREAD"), (None, "EARNINGS_UNCONFIRMED"), ("2026-06-01", "EARNINGS_DATE_STALE")])
def test_bps_event_gates(earnings, reason):
    raw = load_fixture(FIXTURES / "income_case.json")
    raw["events"]["next_earnings_date"] = earnings
    if earnings is None: raw["events"]["earnings_status"] = "unknown"
    result = analyze_snapshot(raw)
    assert result["status"] == "WATCH"
    assert reason in result["failed_rules"]

def test_leap_event_day_seven_and_past_date_block():
    raw = load_fixture(FIXTURES / "leap_case.json")
    raw["events"]["next_earnings_date"] = "2026-06-22"
    assert "EARNINGS_WITHIN_7_DAYS" in analyze_snapshot(raw)["failed_rules"]
    raw["events"]["next_earnings_date"] = "2026-06-01"
    assert "EARNINGS_DATE_STALE" in analyze_snapshot(raw)["failed_rules"]

def test_exact_budget_and_missing_fee_never_tolerate_rounding():
    raw = load_fixture(FIXTURES / "income_case.json")
    raw["max_new_loss_usd"] = "273.99"
    assert analyze_snapshot(raw)["primary_candidate"] is None
    raw = load_fixture(FIXTURES / "income_case.json")
    raw["costs"] = {}
    assert "FEE_ESTIMATE_REQUIRED" in analyze_snapshot(raw)["failed_rules"]

@pytest.mark.parametrize("key,value", [("has_open_options", None), ("has_open_options", 1), ("position_state", "unknown")])
def test_unknown_position_inputs_do_not_complete_candidate(key, value):
    raw = load_fixture(FIXTURES / "income_case.json")
    raw[key] = value
    if value == 1:
        with pytest.raises(InputError): analyze_snapshot(raw)
    else:
        result = analyze_snapshot(raw)
        assert result["status"] == "WATCH"
        assert result["primary_candidate"] is None

def test_live_stale_or_latest_trade_time_downgrades_candidate():
    raw = load_fixture(FIXTURES / "income_case.json")
    raw["data_mode"] = "LIVE"
    for contract in raw["contracts"]: contract["quote_asof"] = "2026-06-15T19:50:00Z"
    assert "QUOTE_STALE_OR_FUTURE" in analyze_snapshot(raw)["warnings"]
    raw = load_fixture(FIXTURES / "income_case.json")
    raw["data_mode"] = "LIVE"
    for contract in raw["contracts"]:
        contract.pop("quote_asof")
        contract["latest_time"] = "2026-06-15T19:59:30Z"
    assert "QUOTE_FRESHNESS_UNVERIFIABLE" in analyze_snapshot(raw)["warnings"]

def test_live_quality_requires_regular_session_and_underlying_leg_alignment():
    provider = FixtureProvider(OMDO_FIXTURES)
    raw = load_fixture(FIXTURES / "income_case.json")
    raw["data_mode"] = "LIVE"
    raw["analysis_at"] = "2026-06-13T19:59:45Z"
    raw["underlying"]["quote_asof"] = "2026-06-13T19:59:30Z"
    for contract in raw["contracts"]: contract["quote_asof"] = "2026-06-13T19:59:30Z"
    result = analyze_snapshot(raw, provider=provider)
    assert result["data_mode"] == "SNAPSHOT"
    assert "LIVE_OUTSIDE_NYSE_REGULAR_SESSION" in result["warnings"]
    raw = load_fixture(FIXTURES / "income_case.json")
    raw["data_mode"] = "LIVE"
    raw["analysis_at"] = "2026-06-12T19:59:45Z"
    raw["underlying"]["quote_asof"] = "2026-06-12T19:58:00Z"
    for contract in raw["contracts"]: contract["quote_asof"] = "2026-06-12T19:59:30Z"
    result = analyze_snapshot(raw, provider=provider)
    assert result["data_mode"] == "SNAPSHOT"
    assert "QUOTE_TIME_SKEW_EXCEEDS_60_SECONDS" in result["warnings"]

@pytest.mark.parametrize("delta_asof", ["2000-01-01T00:00:00Z", "2099-01-01T00:00:00Z", "not-a-time"])
def test_delta_requires_timely_source_observation(delta_asof):
    raw = load_fixture(FIXTURES / "income_case.json")
    raw["contracts"][0]["delta_asof"] = delta_asof
    result = analyze_snapshot(raw)
    assert result["primary_candidate"] is not None
    assert result["primary_candidate"]["delta_verified"] is False
    assert result["status"] == "WATCH"

def test_replay_and_contract_validation_are_deterministic():
    raw = load_fixture(FIXTURES / "income_case.json")
    first, second = analyze_snapshot(deepcopy(raw)), analyze_snapshot(deepcopy(raw))
    assert first["input_snapshot_id"] == second["input_snapshot_id"]
    raw["contracts"][0]["multiplier"] = "0"
    assert analyze_snapshot(raw)["primary_candidate"] is None

def test_completed_nyse_date_uses_dst_and_early_close():
    provider = FixtureProvider(OMDO_FIXTURES)
    assert engine._completed_date(datetime(2026, 11, 27, 12, 59, tzinfo=ZoneInfo("America/New_York")), provider=provider).isoformat() == "2026-11-25"
    assert engine._completed_date(datetime(2026, 11, 27, 13, 0, tzinfo=ZoneInfo("America/New_York")), provider=provider).isoformat() == "2026-11-27"
    assert engine._completed_date(datetime(2026, 3, 9, 15, 59, tzinfo=ZoneInfo("America/New_York")), provider=provider).isoformat() == "2026-03-06"

def test_exact_payoff_formulas_use_decimal_minor_units():
    d = engine.Decimal
    bps = engine.bull_put_payoff(d("95"), d("90"), d("1"), d("100"), d("4"))
    assert bps == {"max_profit_usd": d("96"), "max_loss_usd": d("404"), "breakeven_at_expiry": d("94.04")}
    assert engine.protective_put_payoff(100, d("100"), d("90"), d("2"), d("100"), 1, d("2"), d("80")) == d("-1202")
    leap = engine.leap_call_payoff(d("80"), d("25"), d("100"), d("2"), d("110"))
    assert leap == {"premium_total_usd": d("2502"), "breakeven_at_expiry": d("105.02"), "pnl_at_expiry_usd": d("498")}
