from datetime import date, timedelta

from data.bigtech_research import annual_metrics, research_row


def _row(concept, value, start, end, *, kind="duration", unit="iso4217:USD", dimension=None):
    return {"statement_type": "income_statement", "concept": concept, "standard_concept": concept,
            "value": str(value), "unit": unit, "currency": unit[-3:] if unit else None,
            "period_start": start if kind == "duration" else None, "period_end": end,
            "period_type": kind, "dimension": dimension}


def _annual_payload(*, missing_debt=False, mixed_currency=False, duration=365):
    end = date(2024, 12, 31)
    start = end - timedelta(days=duration)
    prior_end = date(2023, 12, 31)
    prior_start = prior_end - timedelta(days=365)
    rows = []
    for pstart, pend, rev, cfo, capex in ((start, end, 1000, 200, -40), (prior_start, prior_end, 800, 160, -20)):
        rows += [_row("us-gaap_RevenueFromContractWithCustomerExcludingAssessedTax", rev, pstart.isoformat(), pend.isoformat()),
                 _row("us-gaap_NetCashProvidedByUsedInOperatingActivities", cfo, pstart.isoformat(), pend.isoformat()),
                 _row("us-gaap_PaymentsToAcquirePropertyPlantAndEquipment", capex, pstart.isoformat(), pend.isoformat()),
                 _row("us-gaap_OperatingIncomeLoss", 200 if pend == end else 160, pstart.isoformat(), pend.isoformat()),
                 _row("us-gaap_IncomeTaxExpenseBenefit", 50 if pend == end else 40, pstart.isoformat(), pend.isoformat()),
                 _row("us-gaap_IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", 100 if pend == end else 80, pstart.isoformat(), pend.isoformat())]
    end_i, begin_i = end.isoformat(), (start - timedelta(days=1)).isoformat()
    for when, equity, cash, _debt in ((end_i, 400, 50, 100), (begin_i, 300, 50, 100)):
        rows += [_row("us-gaap_StockholdersEquity", equity, None, when, kind="instant"),
                 _row("us-gaap_CashAndCashEquivalentsAtCarryingValue", cash, None, when, kind="instant")]
        if not missing_debt:
            rows += [_row("us-gaap_LongTermDebtAndFinanceLeaseObligationsCurrent", 40, None, when, kind="instant"),
                     _row("us-gaap_LongTermDebtNoncurrent", 60, None, when, kind="instant")]
    if mixed_currency:
        rows.append(_row("us-gaap_OperatingIncomeLoss", 200, start.isoformat(), end.isoformat(), unit="iso4217:TWD"))
    rows += [_row("us-gaap_DepreciationDepletionAndAmortization", 30, start.isoformat(), end.isoformat())]
    return {"status": "ok", "form": "10-K", "filing_date": "2025-02-01", "accession": "abc",
            "period_end": end.isoformat(), "rows": rows}


def test_annual_metrics_exact_decimal_formulas_and_evidence():
    result = annual_metrics(_annual_payload())
    v = result["values"]
    assert result["status"] == "ok"
    assert v["revenue"] == "1000"
    assert v["cash_capex"] == "40"
    assert v["fcf"] == "160"
    assert v["capex_revenue_pct"] == 4.0
    assert v["capex_cfo_pct"] == 20.0
    assert v["capex_growth_pct"] == 100.0
    assert v["roic_proxy_pct"] == 25.0
    assert result["evidence"]["revenue"]["evidence"]["concept"] == "us-gaap_RevenueFromContractWithCustomerExcludingAssessedTax"
    assert result["raw_inputs"]


def test_capex_growth_accepts_colon_form_xbrl_revenue_concept_for_prior_period():
    payload = _annual_payload()
    prior_revenue = next(
        row for row in payload["rows"]
        if row["concept"] == "us-gaap_RevenueFromContractWithCustomerExcludingAssessedTax"
        and row["period_end"] == "2023-12-31"
    )
    prior_revenue["concept"] = "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax"

    result = annual_metrics(payload)

    assert result["values"]["capex_growth_pct"] == 100.0


def test_annual_metrics_fail_closed_on_duration_currency_and_debt_gaps():
    short = annual_metrics(_annual_payload(duration=329))
    assert short.get("values", {}).get("revenue") is None and short["period_end"] == "2024-12-31"
    mixed = annual_metrics(_annual_payload(mixed_currency=True))
    assert mixed["values"]["operating_income"] is None
    assert any("mixed or non-USD" in issue for issue in mixed["issues"])
    no_debt = annual_metrics(_annual_payload(missing_debt=True))
    assert no_debt["values"]["roic_proxy_pct"] is None


def _fundamentals(**updates):
    base = {"quote_price": 100, "quote_time": "2026-09-28T12:00:00+00:00", "market_cap_currency": "USD",
            "market_cap_usd": 1000, "financial_currency": "USD", "total_debt_latest": 100, "cash_latest": 50,
            "report_date": "2026-06-30", "eps_est_current_y": 10, "eps_est_next_y": 8}
    base.update(updates)
    return base


def _quarter(symbol, period, revenue, operating, source="SEC_OMDO_CANONICAL", **other):
    return {"symbol": symbol, "fiscal_period": period, "income_source": source, "income_accession": "a" + period,
            "source_url": "https://example.test/" + period, "revenue_usd_b": revenue,
            "operating_income_usd_b": operating, **other}


def test_peg_negative_growth_is_unavailable_and_ttm_requires_contiguous_periods():
    q = [_quarter("AAA", f"2026Q{i}", 10, 2) for i in range(1, 5)]
    row = research_row({"symbol": "AAA", "earnings": q, "fundamentals": _fundamentals()})
    assert row["ttm"]["revenue"] == "40000000000"
    assert row["ttm"]["operating_margin_pct"] == 20.0
    assert row["valuation"]["fpe_fy1"] == "10"
    assert row["valuation"]["eps_growth_fy1_to_fy2_pct"] == "-20.0"
    assert row["valuation"]["peg_fy1_to_fy2"] is None
    gap = [_quarter("AAA", p, 10, 2) for p in ("2026Q1", "2026Q2", "2026Q3", "2027Q1")]
    assert research_row({"symbol": "AAA", "earnings": gap, "fundamentals": _fundamentals()})["ttm"]["revenue"] is None


def test_tsm_uses_reported_twd_for_ttm_and_disallows_usd_ev_multiple():
    q = [_quarter("TSM", f"FY2026Q{i}", None, None, "SEC_OMDO_TSM_6K", revenue_twd_million=100,
                  operating_income_twd_million=20, revenue_usd_b=4 + i / 10,
                  estimated_operating_income_usd_b=2 + i / 10,
                  implied_twd_per_usd=31.5 + i / 100) for i in range(1, 5)]
    row = research_row({"symbol": "TSM", "earnings": q,
                        "fundamentals": _fundamentals(financial_currency="TWD")})
    assert row["ttm"]["currency"] == "TWD"
    assert row["ttm"]["revenue"] == "400000000"
    assert row["ttm"]["usd"]["status"] == "complete"
    assert row["ttm"]["usd"]["reported_revenue"]["value"] == "17.0"
    assert row["ttm"]["usd"]["reported_revenue"]["basis"] == "reported USD revenue"
    assert row["ttm"]["usd"]["operating_income"]["value"] == "9.0"
    assert "estimated USD" in row["ttm"]["usd"]["operating_income"]["basis"]
    assert row["ttm"]["usd"]["operating_income"]["evidence"][0]["accession"] == "aFY2026Q4"
    assert row["valuation"]["enterprise_value_usd"] is None
    assert row["valuation"]["ev_ebit_ttm"] is None


def test_ttm_usd_metrics_keep_independent_missing_states_and_numerical_period_order():
    # Mixed optional FY prefixes must sort by the fiscal slot, not by text.
    quarters = [
        _quarter("AAA", "FY2026Q1", 10, 2),
        _quarter("AAA", "2026Q2", 10, 2),
        _quarter("AAA", "FY2026Q3", 10, 2),
        _quarter("AAA", "2026Q4", None, 2),
    ]
    row = research_row({"symbol": "AAA", "earnings": quarters, "fundamentals": _fundamentals()})
    assert row["ttm"]["periods"] == ["2026Q4", "FY2026Q3", "2026Q2", "FY2026Q1"]
    assert row["ttm"]["usd"]["period_status"] == "complete"
    assert row["ttm"]["usd"]["status"] == "incomplete"
    assert row["ttm"]["usd"]["reported_revenue"]["status"] == "incomplete"
    assert row["ttm"]["usd"]["reported_revenue"]["reason"] == "one_or_more_quarter_values_missing"
    assert row["ttm"]["usd"]["operating_income"]["status"] == "complete"


def test_revenue_ttm_survives_missing_ebit_and_small_base_eps_is_flagged():
    quarters = [_quarter("SPCX", f"2026Q{i}", 10, None) for i in range(1, 5)]
    fund = _fundamentals(eps_est_current_y="0.06584", eps_est_next_y="1.86275", forward_pe_source="test consensus")
    row = research_row({"symbol": "SPCX", "earnings": quarters, "fundamentals": fund})
    assert row["ttm"]["revenue"] == "40000000000"
    assert row["ttm"]["operating_income"] is None
    assert row["valuation"]["peg_fy1_to_fy2"] is not None
    assert any("small-base EPS turnaround" in issue for issue in row["issues"])
    assert row["valuation"]["eps_estimate_source"] == "test consensus"


def test_annual_empty_or_error_payloads_stay_missing():
    assert annual_metrics({"status": "empty", "rows": []})["values"] == {}
    assert annual_metrics({"status": "error", "rows": []})["status"] == "error"
    row = research_row({"symbol": "AMD", "bigtech_annual": {"status": "ok", "payload": {"status": "ok", "rows": []}}})
    assert row["annual"]["status"] == "incomplete"


def test_analyze_metrics_hydrates_from_local_bundle_without_omdo_key(tmp_path):
    import importlib.util
    import json
    from pathlib import Path

    script_path = (
        Path(__file__).resolve().parent.parent
        / ".agents"
        / "skills"
        / "analyst"
        / "scripts"
        / "analyze_metrics.py"
    )
    spec = importlib.util.spec_from_file_location("analyst_analyze_metrics", script_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    cache_dir = tmp_path / "research" / "cache"
    cache_dir.mkdir(parents=True, exist_ok=True)
    quarters = []
    for idx, (fp, pe) in enumerate(
        [("Q4", "2026-09-26"), ("Q3", "2026-06-27"), ("Q2", "2026-03-28"), ("Q1", "2025-12-27")],
        start=1,
    ):
        quarters.append(
            {
                "fiscal_year": 2026,
                "fiscal_period": fp,
                "period_end": pe,
                "provenance": {
                    "accession_number": f"0000320193-26-00000{idx}",
                    "filing_date": pe,
                    "report_date": pe,
                    "fx_status": "NATIVE_USD",
                    "sec_edgar_url": f"https://www.sec.gov/acc-{idx}",
                },
                "values": {
                    "revenue_usd": "100000000000",
                    "operating_income_usd": "30000000000",
                    "total_debt_usd": "80000000000",
                    "cash_and_equivalents_usd": "40000000000",
                },
            }
        )

    bundle = {
        "schema_version": "research-bundle/v1",
        "symbol": "AAPL",
        "generated_at_utc": "2026-12-22T06:00:00+00:00",
        "market_price": {"status": "OK", "spot_price_usd": 200.0, "latest_bar_date": "2026-12-21"},
        "stage0_reverse_dcf": {"status": "OK", "as_of_quote_time": "2026-12-21T00:00:00-05:00"},
        "omdo_snapshot": {
            "status": "OK",
            "latest_quarters": quarters,
            "latest_annual": {
                "period_start": "2025-09-28",
                "period_end": "2026-09-26",
                "provenance": {
                    "accession_number": "0000320193-26-000099",
                    "form": "10-K",
                    "filing_date": "2026-11-03",
                    "fx_status": "NATIVE_USD",
                },
                "values": {
                    "revenue_usd": "400000000000",
                    "operating_income_usd": "120000000000",
                    "ocf_usd": "130000000000",
                    "capex_usd": "10000000000",
                    "income_tax_expense_usd": "20000000000",
                    "pretax_income_usd": "120000000000",
                    "depreciation_and_amortization_usd": "12000000000",
                    "shareholders_equity_usd": "110000000000",
                    "cash_and_equivalents_usd": "40000000000",
                    "short_term_debt_usd": "10000000000",
                    "long_term_debt_usd": "70000000000",
                },
            },
            "valuation": {"price_input_usd": "200.0", "market_cap_usd": "3000000000000"},
        },
    }
    (cache_dir / "AAPL_bundle.json").write_text(json.dumps(bundle), encoding="utf-8")

    records = mod.analyze_symbols(["AAPL"], data_dir=tmp_path)
    assert len(records) == 1
    row = research_row(records[0])
    assert row["ttm"]["revenue"] == "400000000000"
    assert row["ttm"]["operating_income"] == "120000000000"
    assert row["annual"]["status"] == "ok"
    assert row["annual"]["values"]["fcf"] == "120000000000"
    # Compact bundle without exact XBRL tag lineage must NOT fabricate exact d_and_a or CapEx/D&A
    assert row["annual"]["values"]["d_and_a"] is None
    assert row["annual"]["values"]["capex_to_d_and_a_pct"] is None
    assert row["valuation"]["ev_ebit_ttm"] is not None
    md = mod.format_bigtech_tables(records)
    assert "400000000000" in md and "complete" in md

    # Non-USD quarters & invalid annual dates/bools must NOT be mislabeled as USD or crash
    non_usd_bundle = {
        "schema_version": "research-bundle/v1",
        "symbol": "TSM",
        "market_price": {"status": "OK", "spot_price_usd": 180.0, "latest_bar_date": "2026-12-21"},
        "stage0_reverse_dcf": {"status": "OK", "as_of_quote_time": "2026-12-21T00:00:00-05:00"},
        "omdo_snapshot": {
            "status": "OK",
            "latest_quarters": [
                {
                    "fiscal_year": 2026,
                    "fiscal_period": "Q3",
                    "period_end": "2026-09-30",
                    "provenance": {"accession_number": "0001-1", "fx_status": "CONVERTED_TWD"},
                    "values": {"total_debt_usd": True, "cash_and_equivalents_usd": "100"},
                }
            ],
            "latest_annual": {
                "period_start": "bad-date",
                "period_end": "2026-09-30",
                "provenance": {"fx_status": "NATIVE_USD"},
                "values": {"revenue_usd": True},
            },
            "valuation": {"price_input_usd": "180.0", "market_cap_usd": "900000000000"},
        },
    }
    (cache_dir / "TSM_bundle.json").write_text(json.dumps(non_usd_bundle), encoding="utf-8")
    tsm_rec = mod._load_local_bundle_record(tmp_path, "TSM")
    assert tsm_rec is not None
    assert tsm_rec["bigtech_annual"] is None
    assert tsm_rec["fundamentals"]["financial_currency"] is None
    assert tsm_rec["fundamentals"]["total_debt_latest"] is None
