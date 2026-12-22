"""Financial semantics and source isolation for the SaaS expert table pack."""
import copy
from datetime import date
import json

import pytest

from data.saas_research import research_row, research_refresh_plan, format_research_tables


def fixture():
    evidence = {
        f"{name}:2025-12-31": {"value": str(value), "unit": "USD", "concepts": [name]}
        for name, value in {"revenue": 1200, "cfo": 360, "capex": -60, "sbc": 120, "operating_income": 180}.items()
    }
    evidence["revenue:2024-12-31"] = {"value": "1000", "unit": "USD", "concepts": ["revenue"]}
    return {
        "symbol": "AAA",
        "earnings": [
            {"symbol": "AAA", "fiscal_period": period, "income_source": "SEC_OMDO_CANONICAL",
             "income_accession": f"filing-{period}", "source_url": "https://www.sec.gov/example",
             "report_date": "2026-08-01", "revenue_usd_b": revenue,
             "operating_income_usd_b": profit, "gross_margin_pct": 75, "revenue_yoy_pct": growth}
            for period, revenue, profit, growth in [
                ("FY2026Q2", 4, .4, 30), ("FY2026Q1", 3, .15, 25),
                ("FY2025Q4", 2, -.2, 20), ("FY2025Q3", 1, 0, 15),
            ]
        ],
        "sector_metrics": {"symbol": "AAA", "period_end": "2025-12-31", "basis": "FY_FCF",
                           "accession_number": "annual", "source_url": "https://www.sec.gov/annual",
                           "refresh_status": "ok", "evidence_json": json.dumps(evidence),
                           "revenue_growth_pct": 999, "fcf_margin_pct": 999},
        "fundamentals": {"market_cap": 20_000_000_000, "market_cap_currency": "USD",
                         "quote_time": "2026-09-04T20:00:00+00:00", "price_to_sales": 999,
                         "forward_pe": 999, "total_revenue_latest": 999,
                         "income_source": "YAHOO"},
    }


def test_sec_quarter_trend_and_ttm_use_canonical_inputs_not_yahoo():
    result = research_row(fixture())
    assert result["quarter"]["operating_margin_pct"] == pytest.approx(10)
    assert result["growth_change_pp"] == pytest.approx(5)
    assert result["operating_margin_change_pp"] == pytest.approx(5)
    assert result["market"]["revenue_ttm_usd"] == "10000000000"
    assert result["market"]["price_sales_ttm"] == pytest.approx(2)


def test_annual_recomputed_from_decimal_evidence_not_cached_scores():
    result = research_row(fixture())["annual"]
    assert result["fcf_usd"] == "300"
    assert result["growth_pct"] == pytest.approx(20)
    assert result["fcf_margin_pct"] == pytest.approx(25)
    assert result["sbc_revenue_pct"] == pytest.approx(10)
    assert result["rule40"] == pytest.approx(45)
    assert result["rule_x"] == pytest.approx(65)


@pytest.mark.parametrize("field,value", [("income_source", "YAHOO"), ("income_accession", None), ("symbol", "BBB")])
def test_untrusted_quarter_excluded_and_never_filled_from_fundamentals(field, value):
    record = fixture()
    for quarter in record["earnings"]:
        quarter[field] = value
    result = research_row(record)
    assert result["quarter"] == {}
    assert result["market"]["price_sales_ttm"] is None
    assert result["issues"]


def test_quarter_gap_blocks_ttm_and_changes():
    record = fixture()
    record["earnings"][1]["fiscal_period"] = "FY2025Q2"
    result = research_row(record)
    assert result["growth_change_pp"] is None
    assert result["market"]["price_sales_ttm"] is None
    assert any("FY2026Q1" in issue for issue in result["issues"])


def test_missing_prior_growth_is_explicit_not_zero():
    record = fixture()
    record["earnings"][1]["revenue_yoy_pct"] = None
    result = research_row(record)
    assert result["growth_change_pp"] is None
    assert any("FY2026Q1" in issue and "营收同比" in issue for issue in result["issues"])


def test_duplicate_fiscal_period_rejected():
    record = fixture()
    record["earnings"].append(record["earnings"][0])
    with pytest.raises(ValueError, match="duplicate"):
        research_row(record)


@pytest.mark.parametrize("field,value", [("quote_time", None), ("quote_time", "2026-09-04T20:00:00"), ("market_cap_currency", "EUR")])
def test_market_identity_missing_blocks_valuation_only(field, value):
    record = fixture()
    record["fundamentals"][field] = value
    result = research_row(record)
    assert result["market"]["price_sales_ttm"] is None
    assert result["market"]["price_fcf_fy"] is None
    assert result["annual"]["rule40"] == 45


def test_missing_capex_not_zero_and_zero_sbc_preserved():
    record = fixture()
    evidence = json.loads(record["sector_metrics"]["evidence_json"])
    del evidence["capex:2025-12-31"]
    evidence["sbc:2025-12-31"]["value"] = "0"
    record["sector_metrics"]["evidence_json"] = json.dumps(evidence)
    result = research_row(record)
    assert result["annual"]["rule40"] is None
    assert result["annual"]["sbc_revenue_pct"] == 0
    assert result["market"]["price_fcf_fy"] is None


def test_negative_fcf_is_not_a_cheap_positive_multiple():
    record = fixture()
    evidence = json.loads(record["sector_metrics"]["evidence_json"])
    evidence["cfo:2025-12-31"]["value"] = "-30"
    record["sector_metrics"]["evidence_json"] = json.dumps(evidence)
    result = research_row(record)
    assert result["annual"]["fcf_margin_pct"] == pytest.approx(-7.5)
    assert result["market"]["price_fcf_fy"] is None
    assert result["market"]["fcf_yield_fy_pct"] < 0


def test_foreign_annual_currency_and_wrong_symbol_not_used():
    record = fixture()
    record["sector_metrics"]["symbol"] = "BBB"
    assert research_row(record)["annual"]["rule40"] is None
    record = fixture()
    evidence = json.loads(record["sector_metrics"]["evidence_json"])
    evidence["revenue:2025-12-31"]["unit"] = "EUR"
    record["sector_metrics"]["evidence_json"] = json.dumps(evidence)
    assert research_row(record)["annual"]["rule40"] is None


@pytest.mark.parametrize("value", [float("inf"), float("nan"), True])
def test_invalid_numbers_fail_closed(value):
    record = fixture()
    record["earnings"][0]["revenue_usd_b"] = value
    with pytest.raises(ValueError):
        research_row(record)


def test_report_render_does_not_mutate_and_separates_years_from_ttm():
    record = fixture()
    before = copy.deepcopy(record)
    output = format_research_tables([record])
    assert record == before
    assert "FY2026Q2" in output and "2025-12-31" in output
    assert "P/S TTM" in output and "P/FCF FY" in output
    assert "999" not in output


def test_refresh_plan_targets_missing_quarters_and_aged_annual():
    record = fixture()
    record["earnings"] = []
    record["sector_metrics"]["period_end"] = "2020-12-31"
    jobs = research_refresh_plan([record], as_of=date(2026, 6, 15))
    assert any(
        job["endpoint"] == "/v1/companies/{symbol}/financials" and job["symbols"] == ["AAA"]
        for job in jobs
    )
    assert any(
        job["endpoint"] == "/v1/companies/{symbol}/cash-flows" and job["symbols"] == ["AAA"]
        for job in jobs
    )
