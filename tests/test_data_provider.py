from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import requests

from src.data_provider import (
    FixtureProvider,
    OmdoProvider,
    ProviderStatus,
    YFinanceMarketProvider,
    create_data_provider,
    get_xnys_market_sessions,
)

OMDO_FIXTURES = Path(__file__).parent / "fixtures" / "omdo"


def test_fixture_provider_loads_sanitized_nvda_contracts():
    provider = create_data_provider(fixture_dir=OMDO_FIXTURES)
    assert isinstance(provider, FixtureProvider)

    sec = provider.get_sec_canonical_quarter("nvda", period_end="2026-07-26")
    assert sec.status == ProviderStatus.OK
    assert sec.data is not None
    assert sec.data.income_accession == "0001045810-26-000042"

    bars = provider.get_daily_bars("NVDA", "2026-06-11", "2026-06-12")
    assert bars.status == ProviderStatus.OK
    assert bars.data is not None and len(bars.data) == 2

    fund = provider.get_fundamentals("NVDA")
    assert fund.status == ProviderStatus.OK
    assert fund.data is not None and fund.data.quote_time == "2026-06-12T20:00:00Z"

    sessions = provider.get_market_sessions("2026-11-25", "2026-11-27")
    assert sessions.status == ProviderStatus.OK
    assert sessions.data is not None and sessions.data[-1].is_half_day is True


def test_fixture_provider_distinguishes_missing_empty_and_unsupported_form(tmp_path):
    provider = FixtureProvider(tmp_path)
    missing = provider.get_fundamentals("UNKNOWN")
    assert missing.status == ProviderStatus.MISSING
    assert missing.data is None

    (tmp_path / "daily_bars").mkdir()
    (tmp_path / "daily_bars" / "AAA.json").write_text('{"bars": [{"date": "2026-01-02", "close": 10.0}]}')
    empty = provider.get_daily_bars("AAA", "2026-06-01", "2026-06-30")
    assert empty.status == ProviderStatus.EMPTY
    assert empty.data == []

    (tmp_path / "sec_quarters").mkdir()
    (tmp_path / "sec_quarters" / "BABA.json").write_text(
        '{"status": "UNSUPPORTED_FORM", "unsupported_form_reason": "20-F annual only"}'
    )
    unsupported = provider.get_sec_canonical_quarter("BABA")
    assert unsupported.status == ProviderStatus.UNSUPPORTED_FORM
    assert "20-F" in (unsupported.error or "")


def test_omdo_provider_preserves_failure_semantics_without_proxy_fallback():
    no_key = OmdoProvider(api_key="")
    res = no_key.get_fundamentals("NVDA")
    assert res.status == ProviderStatus.PERMANENT_FAILURE
    assert "OMDO_API_KEY" in (res.error or "")

    session = MagicMock()
    session.request.side_effect = requests.Timeout("timed out")
    provider = OmdoProvider(api_key="test-key", session=session)
    assert provider.base_url == "https://omdo.dev"
    res_timeout = provider.get_company_snapshot("NVDA")
    assert res_timeout.status == ProviderStatus.TRANSIENT_FAILURE
    assert session.request.call_args.kwargs["headers"]["X-API-Key"] == "test-key"

    for status_code, detail in [
        (401, "invalid key"),
        (402, "quota exhausted"),
        (403, "5-year history window restricted"),
        (422, "invalid share_price"),
    ]:
        resp = MagicMock(status_code=status_code, ok=False)
        resp.json.return_value = {"detail": detail}
        session.request.side_effect = None
        session.request.return_value = resp
        failed = provider.get_financials("NVDA")
        assert failed.status == ProviderStatus.PERMANENT_FAILURE
        assert detail in (failed.error or "")

    resp_404 = MagicMock(status_code=404, ok=False)
    resp_404.json.return_value = {"detail": "not found"}
    session.request.return_value = resp_404
    res_404 = provider.get_sec_canonical_quarter("MISSING")
    assert res_404.status == ProviderStatus.MISSING

    resp_429 = MagicMock(status_code=429, ok=False)
    resp_429.json.return_value = {"detail": "rate limit"}
    session.request.return_value = resp_429
    assert provider.get_fx_rates("EUR").status == ProviderStatus.TRANSIENT_FAILURE

    resp_bad_shape = MagicMock(status_code=200, ok=True)
    resp_bad_shape.json.return_value = {"unexpected": []}
    session.request.return_value = resp_bad_shape
    assert provider.get_company_snapshot("NVDA").status == ProviderStatus.PERMANENT_FAILURE


def test_omdo_provider_real_v0107_endpoints_and_sec_quarter_adapter():
    session = MagicMock()
    provider = OmdoProvider(api_key="test-key", session=session)

    def _ok(payload):
        resp = MagicMock(status_code=200, ok=True)
        resp.json.return_value = payload
        return resp

    provenance = {
        "accession_number": "0001045810-26-000042",
        "form": "10-Q",
        "is_amendment": False,
        "filing_date": "2026-08-26",
        "report_date": "2026-07-26",
        "accepted_at_utc": "2026-08-26T20:15:00Z",
        "taxonomy": "us-gaap",
        "fx_status": "USD_NATIVE",
        "sec_edgar_url": "https://www.sec.gov/Archives/edgar/data/1045810/000104581026000042/",
    }
    prior_prov = {
        **provenance,
        "accession_number": "0001045810-25-000031",
        "filing_date": "2025-08-27",
        "report_date": "2025-07-27",
        "accepted_at_utc": "2025-08-27T20:15:00Z",
    }

    session.request.return_value = _ok({"query": "NVDA", "count": 1, "results": [{"symbol": "NVDA", "cik": "0001045810", "entity_name": "NVIDIA Corp"}]})
    search_res = provider.search_companies("NVDA")
    assert search_res.ok and search_res.data[0].cik == "0001045810"

    session.request.return_value = _ok(
        {
            "cik": "0001045810",
            "symbol": "NVDA",
            "symbols": ["NVDA"],
            "entity_name": "NVIDIA Corp",
            "ttm": {"quarters_used": ["2026Q2"], "complete_4q": True, "values": {"revenue_usd": "1000"}},
            "ratios": {"gross_margin": "0.75", "fcf_yield": "0.03"},
            "valuation": {
                "price_input_usd": "120.00",
                "price_basis": "caller_supplied",
                "ttm_complete_4q": True,
                "market_cap_usd": "3000000000000.00",
                "enterprise_value_usd": "2980000000000.00",
                "pe_ttm": "45.0",
                "ps_ttm": "25.0",
                "p_fcf_ttm": "40.0",
                "ev_to_ebitda_ttm": "38.0",
                "ev_to_fcf_ttm": "39.0",
                "fcf_yield": "0.025",
                "notes": [],
            },
        }
    )
    fund_res = provider.get_fundamentals("NVDA", share_price="120.00")
    assert fund_res.ok and fund_res.data is not None
    assert fund_res.data.pe_ttm == 45.0
    assert fund_res.data.price_basis == "caller_supplied"
    assert session.request.call_args.args == ("GET", "https://omdo.dev/v1/companies/NVDA/snapshot")
    assert session.request.call_args.kwargs["params"]["share_price"] == "120.00"

    session.request.return_value = _ok(
        {
            "cik": "0001045810",
            "symbol": "NVDA",
            "symbols": ["NVDA"],
            "count": 2,
            "periods": [
                {
                    "fiscal_year": 2027,
                    "fiscal_period": "Q2",
                    "period_kind": "Q",
                    "period_end": "2026-07-26",
                    "provenance": provenance,
                    "metrics": {
                        "revenue_usd": {"value": "30000000000", "status": "PRESENT", "unit": "USD", "xbrl_tag": "Revenues"},
                        "gross_profit_usd": {"value": "22500000000", "status": "PRESENT", "unit": "USD", "xbrl_tag": "GrossProfit"},
                        "operating_income_usd": {"value": "18000000000", "status": "PRESENT", "unit": "USD", "xbrl_tag": "OperatingIncomeLoss"},
                    },
                },
                {
                    "fiscal_year": 2026,
                    "fiscal_period": "Q2",
                    "period_kind": "Q",
                    "period_end": "2025-07-27",
                    "provenance": prior_prov,
                    "metrics": {
                        "revenue_usd": {"value": "20000000000", "status": "PRESENT", "unit": "USD", "xbrl_tag": "Revenues"},
                    },
                },
            ],
        }
    )
    sec_ok = provider.get_sec_canonical_quarter("NVDA", period_end="2026-07-26")
    assert sec_ok.ok and sec_ok.data is not None
    assert sec_ok.data.total_revenue_latest == "30000000000"
    assert sec_ok.data.total_revenue_prev_year == "20000000000"
    sec_missing = provider.get_sec_canonical_quarter("NVDA", period_end="2020-01-01")
    assert sec_missing.status == ProviderStatus.MISSING

    session.request.return_value = _ok(
        {
            "cik": "0001045810",
            "symbol": "NVDA",
            "symbols": ["NVDA"],
            "statement_type": "cash_flow",
            "count": 1,
            "periods": [{"fiscal_year": 2027, "fiscal_period": "Q2", "period_kind": "Q", "period_end": "2026-07-26", "provenance": provenance, "values": {"fcf_usd": "15000000000"}}],
        }
    )
    cf_res = provider.get_statement("NVDA", "cash_flow")
    assert cf_res.ok and cf_res.data.periods[0].values["fcf_usd"] == "15000000000"

    session.request.return_value = _ok({"cik": "0001045810", "symbol": "NVDA", "symbols": ["NVDA"], "period_filter": "ttm", "count": 1, "items": [{"fiscal_year": 2027, "fiscal_period": "TTM", "period_kind": "TTM", "period_end": "2026-07-26", "accepted_at_utc": "2026-08-26T20:15:00Z", "ratios": {"roic": "0.85"}}]})
    ratios_res = provider.get_company_ratios("NVDA")
    assert ratios_res.ok and ratios_res.data.items[0].ratios["roic"] == "0.85"

    session.request.return_value = _ok({"cik": "0001045810", "symbol": "NVDA", "symbols": ["NVDA"], "count": 1, "events": [{"cik": "0001045810", "symbol": "NVDA", "accession_number": "0001-26-1", "form": "8-K", "is_amendment": False, "filing_date": "2026-08-26", "accepted_at_utc": "2026-08-26T20:05:00Z", "items": ["2.02"], "has_earnings_release": True, "sec_edgar_url": "https://sec.gov/8k"}]})
    ev_res = provider.get_company_events_8k("NVDA")
    assert ev_res.ok and ev_res.data.events[0].has_earnings_release is True

    session.request.return_value = _ok({"ticker": "NVDA", "count": 1, "holders": [{"manager_cik": "0001067983", "manager_name": "Berkshire", "accession_number": "0001-26-2", "form": "13F-HR", "is_amendment": False, "report_date": "2026-06-30", "accepted_at_utc": "2026-08-14T18:00:00Z", "holding_id": "h1", "position_action": "NEW", "sec_edgar_url": "https://sec.gov/13f"}]})
    h13f = provider.get_institutional_holders_13f("NVDA")
    assert h13f.ok and h13f.data[0].position_action == "NEW"

    session.request.return_value = _ok({"currency": "EUR", "count": 1, "rates": [{"currency": "EUR", "rate_date": "2026-08-26", "usd_per_unit": "1.10"}]})
    fx_res = provider.get_fx_rates("EUR")
    assert fx_res.ok and fx_res.data[0].usd_per_unit == "1.10"

    session.request.return_value = _ok({"verdict": "MATCH", "symbol": "NVDA", "metric": "revenue_usd", "fiscal_year": 2027, "fiscal_period": "Q2", "claimed_value": "30000000000", "actual_value": "30000000000", "explanation": "Exact match"})
    audit_res = provider.audit_financial_claim("NVDA", "revenue_usd", 30000000000, 2027, "Q2")
    assert audit_res.ok and audit_res.data.verdict == "MATCH"


def test_xnys_calendar_handles_holidays_half_days_and_invalid_dates():
    thanksgiving_week = get_xnys_market_sessions("2026-11-25", "2026-11-27")
    assert thanksgiving_week.ok and thanksgiving_week.data is not None
    dates = [s.session_date.isoformat() for s in thanksgiving_week.data]
    assert dates == ["2026-11-25", "2026-11-27"]
    assert thanksgiving_week.data[0].is_half_day is False
    assert thanksgiving_week.data[1].is_half_day is True
    assert thanksgiving_week.data[1].close_at.hour == 13

    xmas_eve = get_xnys_market_sessions("2026-12-24", "2026-12-25")
    assert xmas_eve.ok and len(xmas_eve.data) == 1
    assert xmas_eve.data[0].is_half_day is True

    assert get_xnys_market_sessions("bad-date", "2026-12-25").status == ProviderStatus.PERMANENT_FAILURE
    assert get_xnys_market_sessions("2026-11-25", "2026-11-27", calendar="XSHG").status == ProviderStatus.PERMANENT_FAILURE


def test_yfinance_market_provider_handles_bars_spot_and_missing_dependency(monkeypatch):
    class _FakeTicker:
        def __init__(self, sym):
            self.fast_info = {"lastPrice": 135.5, "currency": "USD"}
            self.info = {"regularMarketTime": 1781280000}

        def history(self, **_kwargs):
            return [
                {"date": "2026-06-11", "Open": 130.0, "High": 132.0, "Low": 129.0, "Close": 131.5, "Adj Close": 131.5, "Volume": 1000000},
                {"date": "2026-06-12", "Open": 132.0, "High": 136.0, "Low": 131.0, "Close": float("nan"), "Adj Close": 135.5, "Volume": 1200000},
            ]

    market = YFinanceMarketProvider(ticker_factory=lambda sym: _FakeTicker(sym))
    bars = market.get_daily_bars("NVDA", "2026-06-11", "2026-06-12")
    assert bars.ok and len(bars.data) == 1
    assert bars.data[0].close == 131.5
    spot = market.get_spot_price("NVDA")
    assert spot.ok and spot.data.price == 135.5 and spot.data.quote_time is not None

    empty_market = YFinanceMarketProvider(ticker_factory=lambda _s: SimpleNamespace(history=lambda **_kw: []))
    assert empty_market.get_daily_bars("NVDA", "2026-06-11", "2026-06-12").status == ProviderStatus.EMPTY

    err_market = YFinanceMarketProvider(ticker_factory=lambda _s: SimpleNamespace(history=lambda **_kw: (_ for _ in ()).throw(RuntimeError("network"))))
    assert err_market.get_daily_bars("NVDA", "2026-06-11", "2026-06-12").status == ProviderStatus.TRANSIENT_FAILURE

    monkeypatch.setitem(sys.modules, "yfinance", None)
    missing_dep = YFinanceMarketProvider()
    dep_res = missing_dep.get_daily_bars("NVDA", "2026-06-11", "2026-06-12")
    assert dep_res.status == ProviderStatus.PERMANENT_FAILURE
    assert "yfinance" in (dep_res.error or "")


def test_fixture_provider_rejects_period_fallback_and_path_traversal(tmp_path):
    provider = FixtureProvider(OMDO_FIXTURES)
    missed = provider.get_sec_canonical_quarter("nvda", period_end="2020-01-01")
    assert missed.status == ProviderStatus.MISSING

    bad_sym = provider.get_daily_bars("../secret", "2026-01-01", "2026-01-02")
    assert bad_sym.status == ProviderStatus.PERMANENT_FAILURE

    empty_fund_dir = tmp_path / "empty_fund"
    (empty_fund_dir / "fundamentals").mkdir(parents=True)
    (empty_fund_dir / "fundamentals" / "AAA.json").write_text("{}")
    assert FixtureProvider(empty_fund_dir).get_fundamentals("AAA").status == ProviderStatus.EMPTY


def test_omdo_provider_retries_transient_ssl_and_503_on_get_only():
    import requests
    from unittest.mock import MagicMock

    session = MagicMock()
    ok_resp = MagicMock(status_code=200, ok=True)
    ok_resp.json.return_value = {"query": "NVDA", "count": 1, "results": [{"symbol": "NVDA", "cik": "0001045810", "entity_name": "NVIDIA"}]}
    retry_503 = MagicMock(status_code=503, ok=False)
    retry_503.json.return_value = {"detail": "temporary"}
    unauth_401 = MagicMock(status_code=401, ok=False)
    unauth_401.json.return_value = {"detail": "bad key"}

    # GET retries SSLError -> 503 -> 200
    session.request.side_effect = [
        requests.exceptions.SSLError("EOF occurred"),
        retry_503,
        ok_resp,
    ]
    provider = OmdoProvider(
        base_url="https://omdo.test",
        api_key="k",
        session=session,
        max_retries=2,
        retry_backoff_seconds=0.0,
    )
    res = provider.search_companies("NVDA")
    assert res.ok and len(res.data) == 1
    assert session.request.call_count == 3

    # GET does NOT retry 401
    session.reset_mock()
    session.request.side_effect = [unauth_401]
    err_res = provider.search_companies("NVDA")
    assert err_res.status == ProviderStatus.PERMANENT_FAILURE
    assert session.request.call_count == 1

    # POST does NOT retry SSLError
    session.reset_mock()
    session.request.side_effect = [requests.exceptions.SSLError("EOF")]
    post_res = provider.audit_financial_claim("NVDA", "revenue_usd", 100, 2027, "Q2")
    assert post_res.status == ProviderStatus.TRANSIENT_FAILURE
    assert session.request.call_count == 1

    # GET returns TRANSIENT_FAILURE cleanly when retries exhaust
    session.reset_mock()
    session.request.side_effect = [
        requests.exceptions.SSLError("EOF 1"),
        requests.exceptions.SSLError("EOF 2"),
        requests.exceptions.SSLError("EOF 3"),
    ]
    exhaust_res = provider.search_companies("NVDA")
    assert exhaust_res.status == ProviderStatus.TRANSIENT_FAILURE
    assert session.request.call_count == 3


def test_omdo_provider_owned_session_resets_and_closes_on_ssl_error(monkeypatch):
    import requests
    from unittest.mock import MagicMock

    closed = []
    created = []
    ok_resp = MagicMock(status_code=200, ok=True)
    ok_resp.json.return_value = {"query": "NVDA", "count": 1, "results": [{"symbol": "NVDA", "cik": "0001045810", "entity_name": "NVIDIA"}]}

    def make_session():
        idx = len(created)
        s = MagicMock()
        created.append(s)
        s.close.side_effect = lambda: closed.append(idx)
        if idx == 0:
            s.request.side_effect = requests.exceptions.SSLError("bad keep-alive socket")
        else:
            s.request.return_value = ok_resp
        return s

    monkeypatch.setattr("src.data_provider.omdo.requests.Session", make_session)
    provider = OmdoProvider(
        base_url="https://omdo.test",
        api_key="k",
        session=None,
        max_retries=1,
        retry_backoff_seconds=0.0,
    )
    res = provider.search_companies("NVDA")
    assert res.ok and len(res.data) == 1
    assert len(created) == 2
    assert closed == [0]
