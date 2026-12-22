"""Tests for Stage 0 deterministic Reverse-DCF engine (`data/reverse_expectations.py`)."""

from __future__ import annotations

from pathlib import Path
import pytest

from data.reverse_expectations import (
    compute_implied_expectations,
    solve_from_company_snapshot,
    solve_from_provider,
)
from src.data_provider import ProviderStatus


FIXTURE_DIR = Path(__file__).resolve().parent / "fixtures" / "omdo"


def test_compute_implied_expectations_deterministic_and_finite():
    res = compute_implied_expectations(
        symbol="GOOGL",
        price_usd=191.5,
        market_cap_usd=2_320_000_000_000.0,
        enterprise_value_usd=2_245_000_000_000.0,
        revenue_ttm_usd=385_400_000_000.0,
        operating_income_ttm_usd=124_800_000_000.0,
        capex_ttm_usd=54_000_000_000.0,
        historical_rev_yoy_pct=15.9,
        as_of_quote_time="2026-10-30T20:00:00Z",
    )
    assert res.status == ProviderStatus.OK.value
    assert res.cagr_converged is True
    assert res.opm_converged is True
    assert res.implied_5y_rev_cagr_pct is not None
    assert 0.0 <= res.implied_5y_rev_cagr_pct <= 25.0
    assert res.implied_steady_opm_pct is not None
    assert len(res.sensitivity_grid) == 9
    assert res.assumptions["capex_assumed_proxy"] is False


def test_rejects_non_finite_and_invalid_wacc():
    with pytest.raises(ValueError):
        compute_implied_expectations(
            symbol="GOOGL",
            price_usd=float("nan"),
            market_cap_usd=100.0,
            enterprise_value_usd=100.0,
            revenue_ttm_usd=50.0,
            operating_income_ttm_usd=10.0,
        )
    with pytest.raises(ValueError):
        compute_implied_expectations(
            symbol="GOOGL",
            price_usd=100.0,
            market_cap_usd=100.0,
            enterprise_value_usd=100.0,
            revenue_ttm_usd=50.0,
            operating_income_ttm_usd=10.0,
            wacc_pct=3.0,
            terminal_growth_pct=3.5,
        )


def test_solve_from_googl_fixture_and_missing_symbol():
    ok_res = solve_from_provider("GOOGL", fixture_dir=FIXTURE_DIR)
    assert ok_res.status == ProviderStatus.OK.value
    assert ok_res.price_usd == 191.5
    assert ok_res.implied_5y_rev_cagr_pct is not None
    assert ok_res.historical_rev_yoy_pct == pytest.approx(15.94, abs=0.05)

    missing_res = solve_from_provider("UNKNOWN_TICKER", fixture_dir=FIXTURE_DIR)
    assert missing_res.status == ProviderStatus.MISSING.value
    assert missing_res.implied_5y_rev_cagr_pct is None


def test_refuses_silent_mcap_proxy_when_ev_missing(tmp_path: Path):
    import json

    (tmp_path / "fundamentals").mkdir()
    (tmp_path / "sec_quarters").mkdir()
    (tmp_path / "daily_bars").mkdir()
    (tmp_path / "fundamentals" / "NOEV.json").write_text(
        json.dumps({"symbol": "NOEV", "market_cap": 1000.0, "quote_time": "2026-10-30T20:00:00Z"}),
        encoding="utf-8",
    )
    (tmp_path / "sec_quarters" / "NOEV.json").write_text(
        json.dumps(
            {
                "symbol": "NOEV",
                "report_date": "2026-09-30",
                "fiscal_period": "2026Q3",
                "total_revenue_latest": 100.0,
                "operating_income_latest": 20.0,
                "revenue_ttm": 400.0,
            }
        ),
        encoding="utf-8",
    )
    (tmp_path / "daily_bars" / "NOEV.json").write_text(
        json.dumps({"symbol": "NOEV", "bars": [{"date": "2026-10-30", "close": 50.0}]}),
        encoding="utf-8",
    )
    res = solve_from_provider("NOEV", fixture_dir=tmp_path)
    assert res.status == ProviderStatus.MISSING.value
    assert "enterprise_value" in (res.error or "")


def test_capex_wave_converges_without_distorting_cagr_and_emits_fair_band():
    res = compute_implied_expectations(
        symbol="GOOGL",
        price_usd=282.49,
        market_cap_usd=3_472_930_000_000.0,
        enterprise_value_usd=3_376_190_000_000.0,
        revenue_ttm_usd=471_070_000_000.0,
        operating_income_ttm_usd=156_960_000_000.0,
        capex_ttm_usd=159_800_000_000.0,
        da_ttm_usd=28_000_000_000.0,
        historical_rev_yoy_pct=24.65,
        as_of_quote_time="2026-12-18T21:00:02Z",
        first_principles_cagr_band=(16.0, 22.0),
        first_principles_opm_band=(31.0, 36.0),
    )
    assert res.cagr_converged is True
    assert res.opm_converged is True
    assert res.implied_5y_rev_cagr_pct is not None
    assert 15.0 <= res.implied_5y_rev_cagr_pct <= 25.0
    assert res.fair_price_band_usd is not None
    assert res.fair_price_band_usd[0] < res.fair_price_band_usd[1]
    assert res.valuation_verdict in {"fair", "stretched"}
    assert res.assumptions["reinvestment_model"] == "linear_fade_to_roic_steady_state"


def test_rejects_invalid_terminal_roic_and_classifies_verdicts():
    with pytest.raises(ValueError):
        compute_implied_expectations(
            symbol="GOOGL",
            price_usd=100.0,
            market_cap_usd=100.0,
            enterprise_value_usd=100.0,
            revenue_ttm_usd=50.0,
            operating_income_ttm_usd=15.0,
            terminal_growth_pct=3.0,
            terminal_roic_pct=2.5,
        )

    cheap = compute_implied_expectations(
        symbol="GOOGL",
        price_usd=120.0,
        market_cap_usd=1_200_000_000_000.0,
        enterprise_value_usd=1_100_000_000_000.0,
        revenue_ttm_usd=400_000_000_000.0,
        operating_income_ttm_usd=120_000_000_000.0,
        capex_ttm_usd=40_000_000_000.0,
        da_ttm_usd=20_000_000_000.0,
        first_principles_cagr_band=(14.0, 20.0),
        first_principles_opm_band=(28.0, 33.0),
    )
    assert cheap.valuation_verdict == "undervalued"

    expensive = compute_implied_expectations(
        symbol="GOOGL",
        price_usd=480.0,
        market_cap_usd=4_800_000_000_000.0,
        enterprise_value_usd=4_700_000_000_000.0,
        revenue_ttm_usd=400_000_000_000.0,
        operating_income_ttm_usd=120_000_000_000.0,
        capex_ttm_usd=40_000_000_000.0,
        da_ttm_usd=20_000_000_000.0,
        first_principles_cagr_band=(14.0, 20.0),
        first_principles_opm_band=(28.0, 33.0),
    )
    assert expensive.valuation_verdict == "overvalued"


def test_omdo_snapshot_edge_cases_and_invalid_bounds():
    from src.data_provider.omdo import OmdoProvider
    from src.data_provider.protocol import (
        DailyBar,
        FundamentalsSnapshot,
        OmdoCompanySnapshot,
        OmdoTtmSummary,
        ProviderEnvelope,
        SecCanonicalQuarter,
    )

    class StubOmdoProvider(OmdoProvider):
        def __init__(self, *, complete_4q: bool, ttm_values: dict[str, str | None]):
            super().__init__(api_key="test-key")
            self._complete_4q = complete_4q
            self._ttm_values = ttm_values

        def get_fundamentals(self, symbol: str):
            return ProviderEnvelope(
                status=ProviderStatus.OK,
                data=FundamentalsSnapshot(
                    symbol=symbol,
                    market_cap=1_200_000_000_000.0,
                    enterprise_value=1_100_000_000_000.0,
                    quote_time="2026-12-18T21:00:00Z",
                ),
            )

        def get_sec_canonical_quarter(self, symbol: str, fiscal_period=None):
            return ProviderEnvelope(
                status=ProviderStatus.OK,
                data=SecCanonicalQuarter(
                    symbol=symbol,
                    fiscal_period="2026Q3",
                    report_date="2026-10-28",
                    revenue_ttm=400_000_000_000.0,
                    total_revenue_latest=100_000_000_000.0,
                    operating_income_latest=25_000_000_000.0,
                ),
            )

        def get_daily_bars(self, symbol: str, start: str, end: str):
            return ProviderEnvelope(
                status=ProviderStatus.OK,
                data=[DailyBar(date="2026-12-18", open=100.0, high=102.0, low=99.0, close=101.0)],
            )

        def get_company_snapshot(self, symbol: str, *, share_price=None):
            return ProviderEnvelope(
                status=ProviderStatus.OK,
                data=OmdoCompanySnapshot(
                    cik="0001652044",
                    symbol=symbol,
                    ttm=OmdoTtmSummary(complete_4q=self._complete_4q, values=self._ttm_values),
                ),
            )

    # 1. Explicit zeros preserved and non-numeric strings ignored cleanly
    zero_provider = StubOmdoProvider(
        complete_4q=True,
        ttm_values={
            "operating_income_usd": "120000000000",
            "capex_usd": "0",
            "depreciation_amortization_usd": "0",
        },
    )
    zero_res = solve_from_provider("GOOGL", provider=zero_provider)
    assert zero_res.status == ProviderStatus.OK.value
    assert zero_res.assumptions["capex_assumed_proxy"] is False
    assert zero_res.assumptions["da_assumed_proxy"] is False
    assert zero_res.assumptions["capex_to_rev_pct"] == 0.0
    assert zero_res.assumptions["da_to_rev_pct"] == 0.0

    # 2. Incomplete 4Q ignored and N/A or NaN never crashes
    bad_provider = StubOmdoProvider(
        complete_4q=False,
        ttm_values={"operating_income_usd": "N/A", "capex_usd": "NaN", "da_usd": "-"},
    )
    bad_res = solve_from_provider("GOOGL", provider=bad_provider)
    assert bad_res.status == ProviderStatus.OK.value
    assert bad_res.assumptions["capex_assumed_proxy"] is True
    assert bad_res.assumptions["da_assumed_proxy"] is True

    # 3. Heavy net debt + negative OPM emits fair_price_band_usd=None instead of (0.0, 0.0)
    leveraged_neg = compute_implied_expectations(
        symbol="DEBT",
        price_usd=20.0,
        market_cap_usd=20_000_000_000.0,
        enterprise_value_usd=80_000_000_000.0,
        revenue_ttm_usd=30_000_000_000.0,
        operating_income_ttm_usd=-1_000_000_000.0,
        capex_ttm_usd=3_000_000_000.0,
        da_ttm_usd=1_000_000_000.0,
        first_principles_cagr_band=(5.0, 12.0),
        first_principles_opm_band=(-5.0, 2.0),
    )
    assert leveraged_neg.fair_price_band_usd is None
    assert leveraged_neg.valuation_verdict in {"stretched", "overvalued"}

    # 4. Bounds validation
    with pytest.raises(ValueError):
        compute_implied_expectations(
            symbol="X", price_usd=10.0, market_cap_usd=100.0, enterprise_value_usd=100.0,
            revenue_ttm_usd=50.0, operating_income_ttm_usd=10.0, tax_rate_pct=100.0,
        )
    with pytest.raises(ValueError):
        compute_implied_expectations(
            symbol="X", price_usd=10.0, market_cap_usd=100.0, enterprise_value_usd=100.0,
            revenue_ttm_usd=50.0, operating_income_ttm_usd=10.0, capex_ttm_usd=-1.0,
        )
    with pytest.raises(ValueError):
        compute_implied_expectations(
            symbol="X", price_usd=10.0, market_cap_usd=100.0, enterprise_value_usd=100.0,
            revenue_ttm_usd=50.0, operating_income_ttm_usd=10.0,
            first_principles_cagr_band=(-100.0, 10.0),
        )


def test_economic_invariants_monotonicity_and_capex_spike_sanity():
    # Higher WACC must require higher growth CAGR to justify the same EV,
    # and extreme CapEx spikes must still converge within economically sane bounds.
    low_wacc = compute_implied_expectations(
        symbol="HYPR",
        price_usd=200.0,
        market_cap_usd=2_000_000_000_000.0,
        enterprise_value_usd=2_000_000_000_000.0,
        revenue_ttm_usd=400_000_000_000.0,
        operating_income_ttm_usd=100_000_000_000.0,
        capex_ttm_usd=180_000_000_000.0,  # 45% peak CapEx intensity
        da_ttm_usd=20_000_000_000.0,      # 5% lagging D&A
        wacc_pct=8.5,
        terminal_growth_pct=3.0,
        terminal_roic_pct=22.0,
        first_principles_cagr_band=(14.0, 22.0),
        first_principles_opm_band=(24.0, 28.0),
    )
    mid_wacc = compute_implied_expectations(
        symbol="HYPR",
        price_usd=200.0,
        market_cap_usd=2_000_000_000_000.0,
        enterprise_value_usd=2_000_000_000_000.0,
        revenue_ttm_usd=400_000_000_000.0,
        operating_income_ttm_usd=100_000_000_000.0,
        capex_ttm_usd=180_000_000_000.0,
        da_ttm_usd=20_000_000_000.0,
        wacc_pct=9.5,
        terminal_growth_pct=3.0,
        terminal_roic_pct=22.0,
        first_principles_cagr_band=(14.0, 22.0),
        first_principles_opm_band=(24.0, 28.0),
    )
    high_wacc = compute_implied_expectations(
        symbol="HYPR",
        price_usd=200.0,
        market_cap_usd=2_000_000_000_000.0,
        enterprise_value_usd=2_000_000_000_000.0,
        revenue_ttm_usd=400_000_000_000.0,
        operating_income_ttm_usd=100_000_000_000.0,
        capex_ttm_usd=180_000_000_000.0,
        da_ttm_usd=20_000_000_000.0,
        wacc_pct=10.5,
        terminal_growth_pct=3.0,
        terminal_roic_pct=22.0,
        first_principles_cagr_band=(14.0, 22.0),
        first_principles_opm_band=(24.0, 28.0),
    )
    assert low_wacc.cagr_converged is True
    assert mid_wacc.cagr_converged is True
    assert high_wacc.cagr_converged is True
    assert low_wacc.implied_5y_rev_cagr_pct is not None
    assert mid_wacc.implied_5y_rev_cagr_pct is not None
    assert high_wacc.implied_5y_rev_cagr_pct is not None
    assert low_wacc.implied_5y_rev_cagr_pct < mid_wacc.implied_5y_rev_cagr_pct < high_wacc.implied_5y_rev_cagr_pct
    assert mid_wacc.implied_5y_rev_cagr_pct < 28.0
    assert low_wacc.fair_ev_band_usd_b is not None
    assert mid_wacc.fair_ev_band_usd_b is not None
    assert high_wacc.fair_ev_band_usd_b is not None
    assert high_wacc.fair_ev_band_usd_b[0] < mid_wacc.fair_ev_band_usd_b[0] < low_wacc.fair_ev_band_usd_b[0]
    assert high_wacc.fair_ev_band_usd_b[1] < mid_wacc.fair_ev_band_usd_b[1] < low_wacc.fair_ev_band_usd_b[1]


def test_solve_from_company_snapshot_and_missing_sec_revenue_ttm_fallback():
    from src.data_provider.omdo import OmdoProvider
    from src.data_provider.protocol import (
        DailyBar,
        FundamentalsSnapshot,
        OmdoCompanySnapshot,
        OmdoTtmSummary,
        OmdoValuationSummary,
        ProviderEnvelope,
        SecCanonicalQuarter,
    )

    amd_snap = OmdoCompanySnapshot(
        cik="0000002488",
        symbol="AMD",
        ttm=OmdoTtmSummary(
            complete_4q=True,
            values={
                "revenue_usd": "45436000000",
                "operating_income_usd": "8050000000",
                "capex_usd": "2067000000",
                "depreciation_and_amortization_usd": "2232000000",
            },
        ),
        ratios={"revenue_yoy": "0.4468"},
        valuation=OmdoValuationSummary(
            price_input_usd="504.94",
            ttm_complete_4q=True,
            market_cap_usd="828145660524",
            enterprise_value_usd="827820660524",
        ),
    )

    direct = solve_from_company_snapshot(
        "AMD",
        snapshot=amd_snap,
        price_usd=504.94,
        as_of_quote_time="2026-12-21",
    )
    assert direct.status == ProviderStatus.OK.value
    assert direct.assumptions["da_assumed_proxy"] is False
    assert direct.assumptions["capex_assumed_proxy"] is False
    assert direct.revenue_ttm_usd_b == 45.44
    assert direct.historical_rev_yoy_pct == 44.68
    assert direct.implied_5y_rev_cagr_pct is not None and direct.implied_5y_rev_cagr_pct > 40.0
    assert direct.implied_steady_opm_pct is not None and direct.implied_steady_opm_pct > 25.0

    # Must refuse missing enterprise_value or incomplete 4Q window
    no_ev = amd_snap.model_copy(
        update={
            "valuation": OmdoValuationSummary(
                price_input_usd="504.94",
                ttm_complete_4q=True,
                market_cap_usd="828145660524",
                enterprise_value_usd=None,
            )
        }
    )
    assert (
        solve_from_company_snapshot(
            "AMD", snapshot=no_ev, price_usd=504.94, as_of_quote_time="2026-12-21"
        ).status
        == ProviderStatus.MISSING.value
    )
    incomplete = amd_snap.model_copy(
        update={"ttm": OmdoTtmSummary(complete_4q=False, values=amd_snap.ttm.values)}
    )
    assert (
        solve_from_company_snapshot(
            "AMD", snapshot=incomplete, price_usd=504.94, as_of_quote_time="2026-12-21"
        ).status
        == ProviderStatus.MISSING.value
    )

    # Even when OmdoProvider.get_sec_canonical_quarter omits revenue_ttm, solve_from_provider succeeds via snapshot
    class _RealLikeOmdo(OmdoProvider):
        def __init__(self):
            super().__init__(api_key="test-key")

        def get_daily_bars(self, symbol: str, start: str, end: str):
            return ProviderEnvelope(
                status=ProviderStatus.OK,
                data=[DailyBar(date="2026-12-21", open=500.0, high=506.0, low=498.0, close=504.94)],
            )

        def get_company_snapshot(self, symbol: str, *, share_price=None):
            return ProviderEnvelope(status=ProviderStatus.OK, data=amd_snap)

        def get_sec_canonical_quarter(self, symbol: str, period_end=None):
            return ProviderEnvelope(
                status=ProviderStatus.OK,
                data=SecCanonicalQuarter(
                    symbol=symbol,
                    report_date="2026-09-26",
                    revenue_ttm=None,
                    total_revenue_latest="13377000000",
                    operating_income_latest="2832000000",
                ),
            )

        def get_fundamentals(self, symbol: str, **_kwargs):
            return ProviderEnvelope(
                status=ProviderStatus.MISSING,
                error="should not be needed",
                data=FundamentalsSnapshot(symbol=symbol, market_cap=1.0, enterprise_value=1.0),
            )

    res = solve_from_provider("AMD", provider=_RealLikeOmdo())
    assert res.status == ProviderStatus.OK.value
    assert res.revenue_ttm_usd_b == 45.44

    # Snapshot edge rejections: NaN price & blank quote time
    from src.data_provider.protocol import OmdoFilingProvenance, OmdoPeriodRecord, OmdoVerifiableMetric

    nan_price_res = solve_from_company_snapshot(
        "AMD", snapshot=amd_snap, price_usd=float("nan"), as_of_quote_time="2026-12-21"
    )
    assert nan_price_res.status == ProviderStatus.MISSING.value
    blank_ts_res = solve_from_company_snapshot(
        "AMD", snapshot=amd_snap, price_usd=504.94, as_of_quote_time="   "
    )
    assert blank_ts_res.status == ProviderStatus.MISSING.value

    # Quarterly YoY fallback (including view="verifiable" metrics cell fallback)
    prov = OmdoFilingProvenance(
        accession_number="0000002488-26-000100",
        form="10-Q",
        is_amendment=False,
        filing_date="2026-10-30",
        report_date="2026-09-26",
        accepted_at_utc="2026-10-30T20:00:00Z",
        taxonomy="us-gaap",
        fx_status="USD_NATIVE",
        sec_edgar_url="https://www.sec.gov/Archives/amd.htm",
    )
    verifiable_snap = OmdoCompanySnapshot(
        cik="0000002488",
        symbol="AMD",
        latest_quarters=[
            OmdoPeriodRecord(
                fiscal_year=2026,
                fiscal_period="Q3",
                period_kind="quarterly",
                period_end="2026-09-26",
                provenance=prov,
                metrics={"revenue_usd": OmdoVerifiableMetric(status="PRESENT", value="12000000000")},
            ),
            OmdoPeriodRecord(
                fiscal_year=2025,
                fiscal_period="Q3",
                period_kind="quarterly",
                period_end="2025-09-27",
                provenance=prov,
                metrics={"revenue_usd": OmdoVerifiableMetric(status="PRESENT", value="10000000000")},
            ),
        ],
        ttm=amd_snap.ttm,
        ratios={},
        valuation=amd_snap.valuation,
    )
    q_yoy_res = solve_from_company_snapshot(
        "AMD", snapshot=verifiable_snap, price_usd=504.94, as_of_quote_time="2026-12-21"
    )
    assert q_yoy_res.status == ProviderStatus.OK.value
    assert q_yoy_res.historical_rev_yoy_pct == 20.0
