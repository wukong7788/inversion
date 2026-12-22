from __future__ import annotations

import json

import pytest

from data.earnings_fact_check import (
    FactCheckError,
    check_report,
    reconcile_latest_symbol_evidence,
    scan_reports,
)
from src.data_provider import ProviderEnvelope, ProviderStatus


def _write_sec_fixture(data_dir, symbol: str, rows: list[dict] | dict) -> None:
    cache = data_dir / "research/sec_quarters" / f"{symbol}.json"
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(rows), encoding="utf-8")


def _fixture(tmp_path, *, revenue=100_149_999, period="2026-06-30", include_gross=True):
    report = tmp_path / "AAA_FY2026Q2.md"
    report.write_text("# AAA FY2026Q2\n\n| Revenue | \\$100.1 M |\n| Gross profit | \\$40.0 M |\n")
    facts = tmp_path / "facts.json"
    facts.write_text(
        json.dumps(
            {
                "schema_version": "earnings-facts/v1",
                "symbol": "AAA",
                "fiscal_period": "FY2026Q2",
                "period_end": "2026-06-30",
                "scope": "quarter",
                "claims": [
                    {
                        "metric": "revenue",
                        "basis": "GAAP",
                        "value": "100.1",
                        "unit": "USD_M",
                        "report_excerpt": "| Revenue | \\$100.1 M |",
                    },
                    {
                        "metric": "gross_profit",
                        "basis": "GAAP",
                        "value": "40.0",
                        "unit": "USD_M",
                        "report_excerpt": "| Gross profit | \\$40.0 M |",
                    },
                ],
            }
        )
    )
    row = {
        "symbol": "AAA",
        "report_date": period,
        "income_source": "SEC_10Q",
        "income_accession": "0000000000-26-000001",
        "income_source_url": "https://www.sec.gov/example",
        "total_revenue_latest": revenue,
        "gross_profit_latest": 40_000_000 if include_gross else None,
        "sec_evidence_json": {
            "accession_number": "0000000000-26-000001",
            "bound_facts": {
                slot: {
                    "fact_identity": f"fact-{slot}",
                    "context_ref": f"context-{slot}",
                    "period_end": period,
                    "unit": "iso4217:USD",
                    "value": str(value),
                }
                for slot, value in (
                    ("total_revenue_latest", revenue),
                    ("gross_profit_latest", 40_000_000),
                )
            },
        },
    }
    _write_sec_fixture(tmp_path, "AAA", row)
    return facts, report


def test_matches_rounded_sec_actuals_and_skips_missing_field(tmp_path):
    facts, report = _fixture(tmp_path, include_gross=False)
    result = check_report(facts, report, tmp_path)
    assert result["status"] == "not_checked"
    assert result["checked"] == 1
    assert result["not_checked"] == 1
    assert result["results"][0]["sec_value_rounded"] == "100.1"
    assert result["results"][1]["reason"] == "omdo/SEC has no matching field"


def test_mismatch_blocks_report(tmp_path):
    facts, report = _fixture(tmp_path, revenue=99_000_000)
    result = check_report(facts, report, tmp_path)
    assert result["status"] == "failed"
    assert result["mismatched"] == 1


def test_revenue_yoy_is_recomputed_from_same_filing_comparative_quarter(tmp_path):
    facts, report = _fixture(tmp_path, revenue=1_065_365_000)
    report.write_text(report.read_text() + "\nTotal revenue YoY: **+165.52%**\n")
    data = json.loads(facts.read_text())
    data["claims"][0]["value"] = "1065.4"
    data["claims"][0]["report_excerpt"] = "| Revenue | \\$1065.4 M |"
    report.write_text(report.read_text().replace("\\$100.1 M", "\\$1065.4 M"))
    data["claims"].append(
        {
            "metric": "revenue_yoy_pct",
            "basis": "GAAP",
            "value": "165.52",
            "unit": "PCT",
            "report_excerpt": "Total revenue YoY: **+165.52%**",
        }
    )
    facts.write_text(json.dumps(data))

    cache = tmp_path / "research/sec_quarters/AAA.json"
    row = json.loads(cache.read_text())
    row["total_revenue_prev_year"] = 401_242_000
    row["sec_evidence_json"]["bound_facts"]["total_revenue_prev_year"] = {
        "fact_identity": "fact-prior-revenue",
        "context_ref": "context-prior-revenue",
        "period_end": "2025-06-30",
        "unit": "iso4217:USD",
        "value": "401242000",
    }
    cache.write_text(json.dumps(row))

    result = check_report(facts, report, tmp_path)
    assert result["status"] == "passed"
    assert result["results"][-1]["status"] == "match"

    data["claims"][-1]["value"] = "105.0"
    data["claims"][-1]["report_excerpt"] = "Total revenue YoY: **+105.0%**"
    facts.write_text(json.dumps(data))
    report.write_text(report.read_text().replace("+165.52%", "+105.0%"))
    result = check_report(facts, report, tmp_path)
    assert result["status"] == "failed"
    assert result["results"][-1]["status"] == "mismatch"


def test_other_period_is_not_a_pass(tmp_path):
    facts, report = _fixture(tmp_path, period="2026-03-31")
    result = check_report(facts, report, tmp_path)
    assert result["status"] == "not_checked"
    assert result["checked"] == 0


def test_sec_label_without_matching_bound_fact_is_not_a_pass(tmp_path):
    facts, report = _fixture(tmp_path)
    cache = tmp_path / "research/sec_quarters/AAA.json"
    row = json.loads(cache.read_text())
    row["sec_evidence_json"]["bound_facts"]["total_revenue_latest"]["value"] = "90000000"
    cache.write_text(json.dumps(row))
    result = check_report(facts, report, tmp_path)
    assert result["status"] == "not_checked"
    assert result["results"][0]["reason"] == "SEC bound fact differs from cached total_revenue_latest"


def test_claim_must_match_text_and_be_gaap(tmp_path):
    facts, report = _fixture(tmp_path)
    data = json.loads(facts.read_text())
    data["claims"][0]["report_excerpt"] = "| Revenue | \\$101.1 M |"
    facts.write_text(json.dumps(data))
    with pytest.raises(FactCheckError, match="report_excerpt absent"):
        check_report(facts, report, tmp_path)
    data["claims"][0]["report_excerpt"] = "| Revenue | \\$100.1 M |"
    data["claims"][0]["basis"] = "Non-GAAP"
    facts.write_text(json.dumps(data))
    with pytest.raises(FactCheckError, match="only GAAP"):
        check_report(facts, report, tmp_path)


def test_quarter_report_requires_revenue_claim(tmp_path):
    facts, report = _fixture(tmp_path)
    data = json.loads(facts.read_text())
    data["claims"] = data["claims"][1:]
    facts.write_text(json.dumps(data))
    with pytest.raises(FactCheckError, match="requires revenue claim"):
        check_report(facts, report, tmp_path)


def _write_scan_report(reports_dir, symbol, period, value):
    directory = reports_dir / symbol
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{symbol}_{period}.md"
    path.write_text(
        f"""# {symbol} {period}

[Source](https://example.com/{symbol.lower()})

## Positive findings

- Revenue was reported.

## Negative findings and risks

- Execution remains a risk.

## Financial facts

| Revenue | \\${value} M |

## 修订历史

| 修订时间（ISO 8601，含时区） | 负责模型 | 标识来源 | 修订内容与核验 |
| --- | --- | --- | --- |
| 2026-09-20T12:00:00+08:00 | test | test | test |
""",
        encoding="utf-8",
    )
    return path


def _write_scan_facts(data_dir, symbol, period, value):
    evidence = data_dir / "earnings/evidence" / f"{symbol}_{period}"
    evidence.mkdir(parents=True, exist_ok=True)
    (evidence / "financial-facts.json").write_text(
        json.dumps(
            {
                "schema_version": "earnings-facts/v1",
                "symbol": symbol,
                "fiscal_period": period,
                "period_end": "2026-06-30",
                "scope": "quarter",
                "claims": [
                    {
                        "metric": "revenue",
                        "basis": "GAAP",
                        "value": value,
                        "unit": "USD_M",
                        "report_excerpt": f"| Revenue | \\${value} M |",
                    }
                ],
            }
        ),
        encoding="utf-8",
    )


def test_scan_reports_separates_pass_mismatch_missing_facts_and_cache(tmp_path):
    reports_dir = tmp_path / "reports"
    data_dir = tmp_path / "data"
    _write_scan_report(reports_dir, "AAA", "2026Q2", "100.1")
    _write_scan_report(reports_dir, "BBB", "2026Q2", "100.1")
    _write_scan_report(reports_dir, "CCC", "2026Q2", "100.1")
    _write_scan_report(reports_dir, "DDD", "2026Q2", "100.1")
    _write_scan_facts(data_dir, "AAA", "2026Q2", "100.1")
    _write_scan_facts(data_dir, "BBB", "2026Q2", "100.1")
    _write_scan_facts(data_dir, "DDD", "2026Q2", "100.1")

    _write_sec_fixture(
        data_dir,
        "AAA",
        {
            "symbol": "AAA",
            "report_date": "2026-06-30",
            "income_source": "SEC_10Q",
            "income_accession": "aaa-accession",
            "total_revenue_latest": 100_100_000,
            "sec_evidence_json": {
                "accession_number": "aaa-accession",
                "bound_facts": {
                    "total_revenue_latest": {
                        "fact_identity": "a",
                        "context_ref": "c",
                        "period_end": "2026-06-30",
                        "unit": "USD",
                        "value": "100100000",
                    }
                },
            },
        },
    )
    _write_sec_fixture(
        data_dir,
        "BBB",
        {
            "symbol": "BBB",
            "report_date": "2026-06-30",
            "income_source": "SEC_10Q",
            "income_accession": "bbb-accession",
            "total_revenue_latest": 99_000_000,
            "sec_evidence_json": {
                "accession_number": "bbb-accession",
                "bound_facts": {
                    "total_revenue_latest": {
                        "fact_identity": "b",
                        "context_ref": "c",
                        "period_end": "2026-06-30",
                        "unit": "USD",
                        "value": "99000000",
                    }
                },
            },
        },
    )

    result = scan_reports(reports_dir, data_dir)
    by_report = {item["report"]: item for item in result["reports"]}
    assert result["status"] == "failed"
    assert result["counts"] == {
        "total": 4,
        "passed": 1,
        "failed": 1,
        "not_checked": 2,
        "structural_invalid": 0,
        "missing_fact_declarations": 1,
        "cache_unavailable": 1,
    }
    assert by_report["AAA/AAA_2026Q2.md"]["status"] == "passed"
    assert by_report["BBB/BBB_2026Q2.md"]["sec_facts"]["status"] == "failed"
    assert by_report["BBB/BBB_2026Q2.md"]["sec_facts"]["result"]["mismatched"] == 1
    assert by_report["CCC/CCC_2026Q2.md"]["fact_declarations"]["status"] == "missing"
    assert by_report["CCC/CCC_2026Q2.md"]["sec_facts"]["cache_status"] == "not_applicable"
    assert by_report["DDD/DDD_2026Q2.md"]["sec_facts"]["cache_status"] == "unavailable"


def test_matches_multi_quarter_sec_actuals_by_period_end(tmp_path):
    report_q1 = tmp_path / "AAA_FY2026Q1.md"
    report_q1.write_text("# AAA FY2026Q1\n\n| Revenue | \\$95.0 M |\n")
    facts_q1 = tmp_path / "facts_q1.json"
    facts_q1.write_text(
        json.dumps(
            {
                "schema_version": "earnings-facts/v1",
                "symbol": "AAA",
                "fiscal_period": "FY2026Q1",
                "period_end": "2026-03-31",
                "scope": "quarter",
                "claims": [
                    {
                        "metric": "revenue",
                        "basis": "GAAP",
                        "value": "95.0",
                        "unit": "USD_M",
                        "report_excerpt": "| Revenue | \\$95.0 M |",
                    }
                ],
            }
        )
    )

    rows = [
        {
            "symbol": "AAA",
            "report_date": "2026-06-30",
            "income_source": "SEC_10Q",
            "income_accession": "acc-q2",
            "income_source_url": "https://sec.gov/q2",
            "total_revenue_latest": 100_000_000,
            "sec_evidence_json": {
                "accession_number": "acc-q2",
                "bound_facts": {
                    "total_revenue_latest": {
                        "fact_identity": "f-q2",
                        "context_ref": "c-q2",
                        "period_end": "2026-06-30",
                        "unit": "USD",
                        "value": "100000000",
                    }
                },
            },
        },
        {
            "symbol": "AAA",
            "report_date": "2026-03-31",
            "income_source": "SEC_10Q",
            "income_accession": "acc-q1",
            "income_source_url": "https://sec.gov/q1",
            "total_revenue_latest": 95_000_000,
            "sec_evidence_json": {
                "accession_number": "acc-q1",
                "bound_facts": {
                    "total_revenue_latest": {
                        "fact_identity": "f-q1",
                        "context_ref": "c-q1",
                        "period_end": "2026-03-31",
                        "unit": "USD",
                        "value": "95000000",
                    }
                },
            },
        },
    ]
    _write_sec_fixture(tmp_path, "AAA", rows)

    result = check_report(facts_q1, report_q1, tmp_path)
    assert result["status"] == "passed"
    assert result["checked"] == 1
    assert result["mismatched"] == 0
    assert result["results"][0]["sec_value_rounded"] == "95.0"
    assert result["results"][0]["accession"] == "acc-q1"


def test_rejects_non_finite_sec_values_and_preserves_provider_failures(tmp_path):
    from src.data_provider import ProviderEnvelope, ProviderStatus

    report = tmp_path / "AAA_FY2026Q2.md"
    report.write_text("# AAA FY2026Q2\n\n| Revenue | \\$100.0 M |\n")
    facts = tmp_path / "facts.json"
    facts.write_text(
        json.dumps(
            {
                "schema_version": "earnings-facts/v1",
                "symbol": "AAA",
                "fiscal_period": "FY2026Q2",
                "period_end": "2026-06-30",
                "scope": "quarter",
                "claims": [
                    {
                        "metric": "revenue",
                        "basis": "GAAP",
                        "value": "100.0",
                        "unit": "USD_M",
                        "report_excerpt": "| Revenue | \\$100.0 M |",
                    }
                ],
            }
        )
    )

    _write_sec_fixture(
        tmp_path,
        "AAA",
        {
            "symbol": "AAA",
            "report_date": "2026-06-30",
            "income_source": "SEC_10Q",
            "income_accession": "acc-inf",
            "total_revenue_latest": "Infinity",
            "sec_evidence_json": {
                "accession_number": "acc-inf",
                "bound_facts": {
                    "total_revenue_latest": {
                        "fact_identity": "f1",
                        "context_ref": "c1",
                        "period_end": "2026-06-30",
                        "unit": "USD",
                        "value": "Infinity",
                    }
                },
            },
        },
    )
    inf_res = check_report(facts, report, tmp_path)
    assert inf_res["status"] == "not_checked"

    reports_dir = tmp_path / "reports"
    data_dir = tmp_path / "scan_data"
    _write_scan_report(reports_dir, "AAA", "2026Q2", "100.0")
    _write_scan_facts(data_dir, "AAA", "2026Q2", "100.0")

    class _TransientProvider:
        def get_sec_canonical_quarter(self, symbol: str, period_end: str | None = None):
            return ProviderEnvelope(status=ProviderStatus.TRANSIENT_FAILURE, error="503", source="omdo")

    scan_res = scan_reports(reports_dir, data_dir, provider=_TransientProvider())
    assert scan_res["reports"][0]["sec_facts"]["cache_status"] == "unavailable"


def test_reconcile_latest_symbol_evidence_writes_fact_check_without_clobbering_passed(tmp_path):
    facts_src, report_src = _fixture(tmp_path, revenue=100_149_999)
    data_dir = tmp_path / "rec_data"
    ev_dir = data_dir / "earnings" / "evidence" / "AAA_FY2026Q2"
    rep_dir = data_dir / "earnings" / "reports" / "AAA"
    ev_dir.mkdir(parents=True, exist_ok=True)
    rep_dir.mkdir(parents=True, exist_ok=True)
    (ev_dir / "financial-facts.json").write_text(facts_src.read_text(encoding="utf-8"), encoding="utf-8")
    (rep_dir / "AAA_FY2026Q2.md").write_text(report_src.read_text(encoding="utf-8"), encoding="utf-8")

    sec_src = tmp_path / "research/sec_quarters/AAA.json"
    _write_sec_fixture(data_dir, "AAA", json.loads(sec_src.read_text(encoding="utf-8")))

    res = reconcile_latest_symbol_evidence("aaa", data_dir, write=True)
    assert res["status"] == "passed"
    assert res["written"] is True
    fc_path = ev_dir / "fact-check.json"
    assert fc_path.is_file()
    saved = json.loads(fc_path.read_text(encoding="utf-8"))
    assert saved["status"] == "passed"
    assert saved["checked"] == 2
    assert saved["mismatched"] == 0

    # Subsequent transient unavailable SEC must NOT overwrite existing passed fact-check.json
    class _TransientSecProvider:
        def get_sec_canonical_quarter(self, symbol: str, period_end: str | None = None):
            return ProviderEnvelope(status=ProviderStatus.TRANSIENT_FAILURE, error="503", source="omdo")

    not_checked = reconcile_latest_symbol_evidence(
        "AAA", data_dir, provider=_TransientSecProvider(), write=True
    )
    assert not_checked["status"] == "not_checked"
    assert not_checked["written"] is False
    assert json.loads(fc_path.read_text(encoding="utf-8"))["status"] == "passed"

    missing = reconcile_latest_symbol_evidence("NOPE", data_dir, write=True)
    assert missing["status"] == "missing_evidence"
    assert missing["written"] is False


def test_reconcile_latest_symbol_evidence_ranking_symlink_and_cli_stderr(tmp_path):
    import subprocess
    import sys

    data_dir = tmp_path / "rank_data"
    rep_dir = data_dir / "earnings" / "reports" / "AMD"
    rep_dir.mkdir(parents=True, exist_ok=True)
    ev_root = data_dir / "earnings" / "evidence"
    ev_root.mkdir(parents=True, exist_ok=True)

    def _make_pair(folder_name: str, *, fiscal_period: str, period_end: str, scope: str, rev_m: str, with_report: bool = True):
        fdir = ev_root / folder_name
        fdir.mkdir(parents=True, exist_ok=True)
        (fdir / "financial-facts.json").write_text(
            json.dumps(
                {
                    "schema_version": "earnings-facts/v1",
                    "symbol": "AMD",
                    "fiscal_period": fiscal_period,
                    "period_end": period_end,
                    "scope": scope,
                    "claims": [
                        {
                            "metric": "revenue",
                            "basis": "GAAP",
                            "value": rev_m,
                            "unit": "USD_M",
                            "report_excerpt": f"| Revenue | \\${rev_m} M |",
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )
        if with_report:
            (rep_dir / f"{folder_name}.md").write_text(
                f"# {folder_name}\n\n| Revenue | \\${rev_m} M |\n", encoding="utf-8"
            )

    # Older FY2025Q4 (lexicographically > '2026Q1'), TTM folder, valid 2026Q1 quarter, and orphan 2026Q2 (no report)
    _make_pair("AMD_FY2025Q4", fiscal_period="FY2025Q4", period_end="2025-12-31", scope="quarter", rev_m="90.0")
    _make_pair("AMD_FY2026Q1_TTM", fiscal_period="FY2026Q1", period_end="2026-03-31", scope="ttm", rev_m="350.0")
    _make_pair("AMD_2026Q1", fiscal_period="2026Q1", period_end="2026-03-31", scope="quarter", rev_m="100.0")
    _make_pair("AMD_2026Q2", fiscal_period="2026Q2", period_end="2026-06-30", scope="quarter", rev_m="110.0", with_report=False)

    _write_sec_fixture(
        data_dir,
        "AMD",
        [
            {
                "symbol": "AMD",
                "report_date": "2026-03-31",
                "income_source": "SEC_10Q",
                "income_accession": "acc-26q1",
                "total_revenue_latest": 100_000_000,
                "sec_evidence_json": {
                    "accession_number": "acc-26q1",
                    "bound_facts": {
                        "total_revenue_latest": {
                            "fact_identity": "f1",
                            "context_ref": "c1",
                            "period_end": "2026-03-31",
                            "unit": "USD",
                            "value": "100000000",
                        }
                    },
                },
            }
        ],
    )

    chosen = reconcile_latest_symbol_evidence("AMD", data_dir, write=True)
    assert chosen["evidence_dir"] == "AMD_2026Q1"
    assert chosen["status"] == "passed"
    assert chosen["written"] is True

    # Missing report only -> returns missing_report
    orphan_only_dir = tmp_path / "orphan_data"
    orphan_ev = orphan_only_dir / "earnings" / "evidence" / "NVDA_2026Q2"
    orphan_ev.mkdir(parents=True, exist_ok=True)
    (orphan_ev / "financial-facts.json").write_text("{}", encoding="utf-8")
    miss_rep = reconcile_latest_symbol_evidence("NVDA", orphan_only_dir, write=True)
    assert miss_rep["status"] == "missing_report"
    assert miss_rep["evidence_dir"] == "NVDA_2026Q2"

    # Symlinked earnings ancestor must be rejected safely
    sym_root = tmp_path / "sym_data"
    sym_root.mkdir(parents=True, exist_ok=True)
    (sym_root / "earnings").symlink_to(data_dir / "earnings")
    assert reconcile_latest_symbol_evidence("AMD", sym_root, write=False)["status"] == "missing_evidence"

    # CLI --latest-symbol on malformed claims writes FactCheckError message to stderr
    bad_cli_dir = tmp_path / "bad_cli"
    bad_ev = bad_cli_dir / "earnings" / "evidence" / "MSFT_2026Q1"
    bad_rep = bad_cli_dir / "earnings" / "reports" / "MSFT"
    bad_ev.mkdir(parents=True, exist_ok=True)
    bad_rep.mkdir(parents=True, exist_ok=True)
    (bad_ev / "financial-facts.json").write_text("{not json", encoding="utf-8")
    (bad_rep / "MSFT_2026Q1.md").write_text("# MSFT\n", encoding="utf-8")
    proc = subprocess.run(
        [sys.executable, "-m", "data.earnings_fact_check", "--latest-symbol", "MSFT", "--data-dir", str(bad_cli_dir)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 2
    assert proc.stderr.strip() != ""
    assert json.loads(proc.stdout.strip())["status"] == "failed"
