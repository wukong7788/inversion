from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import date
from decimal import Decimal
import hashlib
import json

import pytest

from data.earnings_context import load_call_context
from data.sector_metrics import annual_metrics, comparison_rows, format_scorecard, rule_of_x


@dataclass(frozen=True)
class _StatementRow:
    statement_type: str
    concept: str
    tag: str
    label: str
    value: Decimal
    raw_value: str
    unit: str | None = "USD"
    period_end: date | None = None
    period_start: date | None = None
    is_point_in_time: bool = False

    @property
    def currency(self) -> str | None:
        if self.unit is None:
            return None
        return self.unit.removeprefix("iso4217:")


@dataclass(frozen=True)
class _FinancialVintage:
    symbol: str
    cik: str
    entity_name: str
    form: str
    accession_number: str
    filing_date: date
    period_end: date
    rows: tuple[_StatementRow, ...]


def vintage(form: str = "10-K") -> _FinancialVintage:
    end = date(2025, 12, 31)

    def row(concept: str, value: int, statement: str = "cash_flow", period: date = end) -> _StatementRow:
        return _StatementRow(
            statement,
            concept,
            "us-gaap_" + concept,
            concept,
            Decimal(str(value)),
            str(value),
            unit="USD",
            period_end=period,
        )

    return _FinancialVintage(
        "AAA",
        "123",
        "Example",
        form,
        "0000000123-26-000001",
        date(2026, 2, 1),
        period_end=end,
        rows=(
            row("Revenues", 120, "income_statement"),
            row("Revenues", 100, "income_statement", date(2024, 12, 31)),
            row("NetCashProvidedByUsedInOperatingActivities", 30),
            row("PaymentsToAcquirePropertyPlantAndEquipment", 6),
            row("ShareBasedCompensation", 12),
        ),
    )


def test_rule40_uses_same_fy_revenue_and_unadjusted_fcf():
    result = annual_metrics(vintage())
    assert result["revenue_growth_pct"] == pytest.approx(20)
    assert result["fcf_margin_pct"] == pytest.approx(20)
    assert result["rule_of_40_points"] == pytest.approx(40)
    assert result["sbc_revenue_pct"] == pytest.approx(10)
    assert result["basis"] == "FY_FCF"
    assert result["evidence"]["capex:2025-12-31"]["value"] == "6"


def test_quarterly_ytd_cannot_be_mislabeled_fy():
    with pytest.raises(ValueError, match="annual"):
        annual_metrics(vintage("10-Q"))


def test_missing_capex_does_not_become_zero():
    v = vintage()
    result = annual_metrics(
        replace(
            v,
            rows=tuple(row for row in v.rows if "PaymentsToAcquire" not in row.concept),
        )
    )
    assert result["revenue_growth_pct"] == pytest.approx(20)
    assert result["rule_of_40_points"] is None


def test_productive_assets_capex_outflow_is_subtracted():
    v = vintage()
    rows = tuple(
        replace(row, concept="us-gaap_PaymentsToAcquireProductiveAssets", value=Decimal(-6))
        if "PaymentsToAcquire" in row.concept
        else row
        for row in v.rows
    )
    assert annual_metrics(replace(v, rows=rows))["rule_of_40_points"] == pytest.approx(40)


def test_mixed_units_and_ambiguous_revenue_fail():
    v = vintage()
    with pytest.raises(ValueError, match="unit"):
        annual_metrics(replace(v, rows=(replace(v.rows[0], unit="EUR"), *v.rows[1:])))
    with pytest.raises(ValueError, match="ambiguous"):
        annual_metrics(replace(v, rows=(*v.rows, replace(v.rows[0], value=Decimal(121)))))


def test_scorecard_is_compact_and_industry_specific():
    records = [
        {
            "symbol": "AAA",
            "earnings": [{"fiscal_period": "2026Q1", "revenue_yoy_pct": 25}],
            "sector_metrics": {**annual_metrics(vintage()), "refresh_status": "ok"},
        }
    ]
    report = format_scorecard(records, "saas")
    assert "Rule of 40" in report and "40.0" in report
    assert len(report.splitlines()) < 25
    assert "sha256" not in report
    assert "Rule of 40" not in format_scorecard(records)


def test_call_summary_requires_captured_source_and_exact_quote(tmp_path):
    source = tmp_path / "earnings/transcripts/AAA/AAA_2026Q1.md"
    source.parent.mkdir(parents=True)
    text = "Management: Subscription demand improved while sales cycles remained long."
    source.write_text(text)
    digest = hashlib.sha256(text.encode()).hexdigest()
    meta = {
        "symbol": "AAA",
        "fiscal_period": "2026Q1",
        "sha256": digest,
        "source_url": "https://example.com/ir/call",
        "capture_method": "http_trafilatura",
    }
    source.with_suffix(".source.json").write_text(json.dumps(meta))
    summary = tmp_path / "earnings/summaries/AAA/AAA_2026Q1.json"
    summary.parent.mkdir(parents=True)
    data = {
        "symbol": "AAA",
        "fiscal_period": "2026Q1",
        "source_kind": "transcript",
        "source_path": str(source.relative_to(tmp_path)),
        "source_sha256": digest,
        "claims": [{"summary": "需求改善，但销售周期仍长", "quote": text}],
    }
    summary.write_text(json.dumps(data))
    assert load_call_context(tmp_path, "AAA", "2026Q1")["status"] == "source_linked"
    data["claims"][0]["quote"] = "A fabricated management quote which does not exist."
    summary.write_text(json.dumps(data))
    assert load_call_context(tmp_path, "AAA", "2026Q1")["status"] == "needs_review"


def test_scorecard_quarter_and_annual_profit_never_mix():
    rows = comparison_rows(
        [
            {
                "symbol": "AAA",
                "fundamentals": {
                    "report_date": "2026-06-30",
                    "total_revenue_latest": 200,
                    "total_revenue_prev_year": 100,
                    "operating_income_latest": -10,
                },
                "sector_metrics": {"operating_margin_pct": 20},
            }
        ]
    )
    assert rows[0]["operating_margin_pct"] == -5
    assert rows[0]["fy_operating_margin_pct"] == 20
    assert rows[0]["revenue_yoy_pct"] == 100


@pytest.mark.parametrize("unit", ["USD", "iso4217:USD"])
def test_annual_metrics_accepts_normalized_currency(unit):
    original = vintage()
    normalized = replace(original, rows=tuple(replace(row, unit=unit) for row in original.rows))
    assert annual_metrics(normalized) == annual_metrics(original)
    assert all(row.unit == unit for row in normalized.rows)


@pytest.mark.parametrize("unit", ["iso4217:EUR", None, "shares", "USD/shares"])
def test_annual_metrics_rejects_non_usd_or_non_currency_units(unit):
    original = vintage()
    invalid = replace(original, rows=(replace(original.rows[0], unit=unit), *original.rows[1:]))
    with pytest.raises(ValueError, match="unit"):
        annual_metrics(invalid)


def test_rule_x_same_fy_weights_and_missing_inputs():
    assert rule_of_x(30, 10, 2) == 70
    with pytest.raises(ValueError):
        rule_of_x(30, 10, 3)
    assert rule_of_x(0, -10, 2) == -10
    assert rule_of_x(None, 10, 2) is None
    with pytest.raises(ValueError):
        rule_of_x(float("inf"), 10, 2)
    record = {
        "symbol": "AAA",
        "earnings": [{"revenue_yoy_pct": 90}],
        "sector_metrics": {"revenue_growth_pct": 20, "fcf_margin_pct": 10},
    }
    assert comparison_rows([record])[0]["rule_of_x_2_points"] == 50
    report = format_scorecard([record], "saas")
    assert "SaaS v4" in report and "X 2×" in report
    tables = [line for line in report.splitlines() if line.startswith("|")]
    assert len(tables[3].split("|")) == len(tables[4].split("|")) == len(tables[5].split("|"))


def test_annual_metrics_rejects_short_duration_at_same_year_end():
    original = vintage()
    rows = tuple(
        replace(row, period_start=date(2025, 10, 1)) if row.statement_type == "cash_flow" else row
        for row in original.rows
    )
    with pytest.raises(ValueError, match="annual duration"):
        annual_metrics(replace(original, rows=rows))
