from __future__ import annotations

import json
import os
from pathlib import Path

from src.automation.earnings_detector import detect_starred_earnings_updates
from src.data_provider.protocol import (
    OmdoCompanyEventsResponse,
    OmdoFilingProvenance,
    OmdoFinancialsResponse,
    OmdoForm8kEvent,
    OmdoPeriodRecord,
    ProviderEnvelope,
    ProviderStatus,
)


def _prov(acc: str, filing_date: str, accepted_at_utc: str) -> OmdoFilingProvenance:
    return OmdoFilingProvenance(
        accession_number=acc,
        form="10-Q",
        is_amendment=False,
        filing_date=filing_date,
        report_date=filing_date,
        accepted_at_utc=accepted_at_utc,
        taxonomy="us-gaap",
        fx_status="USD",
        sec_edgar_url="https://www.sec.gov/example.htm",
    )


class _FakeDetectorProvider:
    def __init__(
        self,
        financials_by_sym: dict[str, ProviderEnvelope[OmdoFinancialsResponse]],
        events_by_sym: dict[str, ProviderEnvelope[OmdoCompanyEventsResponse]] | None = None,
    ) -> None:
        self.financials_by_sym = financials_by_sym
        self.events_by_sym = events_by_sym or {}

    def get_financials(
        self,
        symbol: str,
        *,
        period: str = "quarterly",
        view: str = "compact",
        limit: int = 2,
    ) -> ProviderEnvelope[OmdoFinancialsResponse]:
        return self.financials_by_sym[symbol]

    def get_company_events_8k(
        self,
        symbol: str,
        *,
        item: str = "2.02",
        limit: int = 3,
    ) -> ProviderEnvelope[OmdoCompanyEventsResponse]:
        return self.events_by_sym.get(
            symbol,
            ProviderEnvelope(
                status=ProviderStatus.OK,
                data=OmdoCompanyEventsResponse(cik="0000000001", symbol=symbol, count=0, events=[]),
                source="fake",
            ),
        )


def test_detector_returns_empty_when_starred_missing(tmp_path: Path) -> None:
    res = detect_starred_earnings_updates(data_dir=tmp_path)
    assert res["status"] == "EMPTY"
    assert res["due"] == []


def test_detector_identifies_no_report_new_quarter_up_to_date_8k_and_error(tmp_path: Path) -> None:
    (tmp_path / "starred.json").write_text(
        json.dumps(["NEWCO", "UPCO", "OLDCO", "FLASH8K", "ERRCO"]),
        encoding="utf-8",
    )

    # Local reports + facts for UPCO (covered 2026Q1)
    upco_dir = tmp_path / "earnings" / "reports" / "UPCO"
    upco_dir.mkdir(parents=True)
    upco_report = upco_dir / "UPCO_2026Q1.md"
    upco_report.write_text("# UPCO Q1\n", encoding="utf-8")
    os.utime(upco_report, (1_775_000_000, 1_775_000_000))  # 2026-03-31 UTC approx

    upco_ev = tmp_path / "earnings" / "evidence" / "UPCO_2026Q1"
    upco_ev.mkdir(parents=True)
    (upco_ev / "financial-facts.json").write_text(
        json.dumps(
            {
                "symbol": "UPCO",
                "scope": "quarter",
                "fiscal_period": "2026Q1",
                "period_end": "2026-03-31",
                "accession_number": "acc-upco-q1",
            }
        ),
        encoding="utf-8",
    )

    # Local reports for OLDCO (only covered 2025Q4, OMDO already has 2026Q1)
    old_dir = tmp_path / "earnings" / "reports" / "OLDCO"
    old_dir.mkdir(parents=True)
    (old_dir / "OLDCO_2025Q4.md").write_text("# OLDCO Q4\n", encoding="utf-8")
    old_ev = tmp_path / "earnings" / "evidence" / "OLDCO_2025Q4"
    old_ev.mkdir(parents=True)
    (old_ev / "financial-facts.json").write_text(
        json.dumps(
            {
                "symbol": "OLDCO",
                "scope": "quarter",
                "fiscal_period": "2025Q4",
                "period_end": "2025-12-31",
            }
        ),
        encoding="utf-8",
    )

    # Local reports for FLASH8K (covered 2026Q1 with older mtime, newer 8-K Item 2.02 arrived)
    f_dir = tmp_path / "earnings" / "reports" / "FLASH8K"
    f_dir.mkdir(parents=True)
    f_report = f_dir / "FLASH8K_2026Q1.md"
    f_report.write_text("# FLASH8K Q1\n", encoding="utf-8")
    os.utime(f_report, (1_770_000_000, 1_770_000_000))  # 2026-02-02 UTC
    f_ev = tmp_path / "earnings" / "evidence" / "FLASH8K_2026Q1"
    f_ev.mkdir(parents=True)
    (f_ev / "financial-facts.json").write_text(
        json.dumps(
            {
                "symbol": "FLASH8K",
                "scope": "quarter",
                "fiscal_period": "2026Q1",
                "period_end": "2026-03-31",
            }
        ),
        encoding="utf-8",
    )

    def _fin(sym: str, fy: int, fp: str, period_end: str) -> ProviderEnvelope[OmdoFinancialsResponse]:
        return ProviderEnvelope(
            status=ProviderStatus.OK,
            data=OmdoFinancialsResponse(
                cik="0000000001",
                symbol=sym,
                count=1,
                periods=[
                    OmdoPeriodRecord(
                        fiscal_year=fy,
                        fiscal_period=fp,
                        period_kind="quarterly",
                        period_end=period_end,
                        provenance=_prov(f"acc-{sym}-{fp}", period_end, f"{period_end}T20:00:00Z"),
                    )
                ],
            ),
            source="fake",
        )

    provider = _FakeDetectorProvider(
        financials_by_sym={
            "NEWCO": _fin("NEWCO", 2026, "Q1", "2026-03-31"),
            "UPCO": _fin("UPCO", 2026, "Q1", "2026-03-31"),
            "OLDCO": _fin("OLDCO", 2026, "Q1", "2026-03-31"),
            "FLASH8K": _fin("FLASH8K", 2026, "Q1", "2026-03-31"),
            "ERRCO": ProviderEnvelope(
                status=ProviderStatus.TRANSIENT_FAILURE,
                data=None,
                error="503 Service Unavailable",
                source="fake",
            ),
        },
        events_by_sym={
            "FLASH8K": ProviderEnvelope(
                status=ProviderStatus.OK,
                data=OmdoCompanyEventsResponse(
                    cik="0000000001",
                    symbol="FLASH8K",
                    count=1,
                    events=[
                        OmdoForm8kEvent(
                            cik="0000000001",
                            symbol="FLASH8K",
                            accession_number="0000000001-26-000999",
                            form="8-K",
                            is_amendment=False,
                            filing_date="2026-07-29",
                            report_date="2026-06-30",
                            accepted_at_utc="2026-07-29T20:05:00Z",
                            items=["2.02"],
                            has_earnings_release=True,
                            sec_edgar_url="https://www.sec.gov/8k.htm",
                        )
                    ],
                ),
                source="fake",
            )
        },
    )

    res = detect_starred_earnings_updates(data_dir=tmp_path, provider=provider)  # type: ignore[arg-type]
    by_sym = {item["symbol"]: item for item in res["items"]}

    assert by_sym["NEWCO"]["state"] == "DUE"
    assert by_sym["NEWCO"]["reason"] == "NO_LOCAL_REPORT"

    assert by_sym["UPCO"]["state"] == "UP_TO_DATE"

    assert by_sym["OLDCO"]["state"] == "DUE"
    assert by_sym["OLDCO"]["reason"] == "NEW_QUARTER_FILING"
    assert by_sym["OLDCO"]["target_period"] == "FY2026Q1"

    assert by_sym["FLASH8K"]["state"] == "DUE"
    assert by_sym["FLASH8K"]["reason"] == "NEW_8K_EARNINGS_RELEASE"

    assert by_sym["ERRCO"]["state"] == "ERROR"
    assert by_sym["ERRCO"]["provider_status"] == "TRANSIENT_FAILURE"


def test_detector_ignores_same_quarter_8k_release_without_accession(tmp_path: Path) -> None:
    (tmp_path / "starred.json").write_text(json.dumps(["GOOGL", "UNCOV"]), encoding="utf-8")

    # GOOGL already covers 2026Q3 (period_end 2026-09-30), without accession_number recorded
    g_dir = tmp_path / "earnings" / "reports" / "GOOGL"
    g_dir.mkdir(parents=True)
    (g_dir / "GOOGL_2026Q3.md").write_text("# GOOGL 2026Q3\n", encoding="utf-8")
    g_ev = tmp_path / "earnings" / "evidence" / "GOOGL_2026Q3"
    g_ev.mkdir(parents=True)
    (g_ev / "financial-facts.json").write_text(
        json.dumps(
            {
                "symbol": "GOOGL",
                "scope": "quarter",
                "fiscal_period": "2026Q3",
                "period_end": "2026-09-30",
            }
        ),
        encoding="utf-8",
    )

    def _fin_q3(sym: str) -> ProviderEnvelope[OmdoFinancialsResponse]:
        return ProviderEnvelope(
            status=ProviderStatus.OK,
            data=OmdoFinancialsResponse(
                cik="0000000001",
                symbol=sym,
                count=1,
                periods=[
                    OmdoPeriodRecord(
                        fiscal_year=2026,
                        fiscal_period="Q3",
                        period_kind="quarterly",
                        period_end="2026-09-30",
                        provenance=_prov(f"acc-{sym}-Q3", "2026-11-01", "2026-11-01T20:00:00Z"),
                    )
                ],
            ),
            source="fake",
        )

    def _ev_same_q(sym: str) -> ProviderEnvelope[OmdoCompanyEventsResponse]:
        return ProviderEnvelope(
            status=ProviderStatus.OK,
            data=OmdoCompanyEventsResponse(
                cik="0000000001",
                symbol=sym,
                count=1,
                events=[
                    OmdoForm8kEvent(
                        cik="0000000001",
                        symbol=sym,
                        accession_number=f"0000000001-26-{sym}",
                        form="8-K",
                        is_amendment=False,
                        filing_date="2026-10-29",
                        report_date="2026-10-29",
                        accepted_at_utc="2026-10-29T20:05:00Z",
                        items=["2.02"],
                        has_earnings_release=True,
                        sec_edgar_url="https://www.sec.gov/8k.htm",
                    )
                ],
            ),
            source="fake",
        )

    provider = _FakeDetectorProvider(
        financials_by_sym={"GOOGL": _fin_q3("GOOGL"), "UNCOV": _fin_q3("UNCOV")},
        events_by_sym={"GOOGL": _ev_same_q("GOOGL"), "UNCOV": _ev_same_q("UNCOV")},
    )

    res = detect_starred_earnings_updates(data_dir=tmp_path, provider=provider)  # type: ignore[arg-type]
    by_sym = {item["symbol"]: item for item in res["items"]}

    assert by_sym["GOOGL"]["state"] == "UP_TO_DATE"
    assert by_sym["UNCOV"]["state"] == "DUE"
    assert by_sym["UNCOV"]["reason"] == "NO_LOCAL_REPORT"
    assert by_sym["UNCOV"]["target_period"] == "FY2026Q3"


def test_detector_ignores_late_10k_same_quarter_8k_and_catches_uncovered_next_quarter_8k(
    tmp_path: Path,
) -> None:
    (tmp_path / "starred.json").write_text(json.dumps(["LATE10K", "NEXT8K"]), encoding="utf-8")

    # LATE10K: local Q4 report exists (no accession recorded), Q4 8-K filed 69 days after period_end
    # BEFORE 10-K accepted_at_utc -> must still be UP_TO_DATE (ev.accepted_at_utc <= latest_accepted_utc)
    late_dir = tmp_path / "earnings" / "reports" / "LATE10K"
    late_dir.mkdir(parents=True)
    (late_dir / "LATE10K_2026Q4.md").write_text("# LATE10K Q4\n", encoding="utf-8")
    late_ev = tmp_path / "earnings" / "evidence" / "LATE10K_2026Q4"
    late_ev.mkdir(parents=True)
    (late_ev / "financial-facts.json").write_text(
        json.dumps(
            {
                "symbol": "LATE10K",
                "scope": "quarter",
                "fiscal_period": "2026Q4",
                "period_end": "2026-12-31",
            }
        ),
        encoding="utf-8",
    )

    provider = _FakeDetectorProvider(
        financials_by_sym={
            "LATE10K": ProviderEnvelope(
                status=ProviderStatus.OK,
                data=OmdoFinancialsResponse(
                    cik="0000000002",
                    symbol="LATE10K",
                    count=1,
                    periods=[
                        OmdoPeriodRecord(
                            fiscal_year=2026,
                            fiscal_period="Q4",
                            period_kind="quarterly",
                            period_end="2026-12-31",
                            provenance=_prov("acc-late-10k", "2027-03-15", "2027-03-15T20:00:00Z"),
                        )
                    ],
                ),
                source="fake",
            ),
            "NEXT8K": ProviderEnvelope(
                status=ProviderStatus.OK,
                data=OmdoFinancialsResponse(
                    cik="0000000003",
                    symbol="NEXT8K",
                    count=1,
                    periods=[
                        OmdoPeriodRecord(
                            fiscal_year=2026,
                            fiscal_period="Q3",
                            period_kind="quarterly",
                            period_end="2026-09-30",
                            provenance=_prov("acc-next-q3", "2026-11-01", "2026-11-01T20:00:00Z"),
                        )
                    ],
                ),
                source="fake",
            ),
        },
        events_by_sym={
            "LATE10K": ProviderEnvelope(
                status=ProviderStatus.OK,
                data=OmdoCompanyEventsResponse(
                    cik="0000000002",
                    symbol="LATE10K",
                    count=1,
                    events=[
                        OmdoForm8kEvent(
                            cik="0000000002",
                            symbol="LATE10K",
                            accession_number="0000000002-27-000010",
                            form="8-K",
                            is_amendment=False,
                            filing_date="2027-03-10",
                            report_date="2027-03-10",
                            accepted_at_utc="2027-03-10T21:00:00Z",
                            items=["2.02"],
                            has_earnings_release=True,
                            sec_edgar_url="https://www.sec.gov/late8k.htm",
                        )
                    ],
                ),
                source="fake",
            ),
            "NEXT8K": ProviderEnvelope(
                status=ProviderStatus.OK,
                data=OmdoCompanyEventsResponse(
                    cik="0000000003",
                    symbol="NEXT8K",
                    count=1,
                    events=[
                        OmdoForm8kEvent(
                            cik="0000000003",
                            symbol="NEXT8K",
                            accession_number="0000000003-27-000099",
                            form="8-K",
                            is_amendment=False,
                            filing_date="2027-01-28",
                            report_date="2026-12-31",
                            accepted_at_utc="2027-01-28T21:05:00Z",
                            items=["2.02"],
                            has_earnings_release=True,
                            sec_edgar_url="https://www.sec.gov/nextq4_8k.htm",
                        )
                    ],
                ),
                source="fake",
            ),
        },
    )

    res = detect_starred_earnings_updates(data_dir=tmp_path, provider=provider)  # type: ignore[arg-type]
    by_sym = {item["symbol"]: item for item in res["items"]}

    assert by_sym["LATE10K"]["state"] == "UP_TO_DATE"
    assert by_sym["NEXT8K"]["state"] == "DUE"
    assert by_sym["NEXT8K"]["reason"] == "NEW_8K_EARNINGS_RELEASE"


def test_detector_skips_known_and_group_etfs_without_provider_calls(tmp_path: Path) -> None:
    from src.automation.earnings_detector import load_etf_symbols

    (tmp_path / "watchlist.json").write_text(
        json.dumps(
            {
                "groups": [
                    {"name": "核心ETF", "symbols": ["XLF", "MYETF"]},
                    {"name": "Netflix", "symbols": ["NFLX"]},
                ]
            }
        ),
        encoding="utf-8",
    )

    loaded_etfs = load_etf_symbols(tmp_path)
    assert "MYETF" in loaded_etfs
    assert "NFLX" not in loaded_etfs

    class _ExplodingProvider:
        def get_financials(self, *_args, **_kwargs):
            raise AssertionError("ETF must not query financials")

        def get_company_events_8k(self, *_args, **_kwargs):
            raise AssertionError("ETF must not query 8-K events")

    res = detect_starred_earnings_updates(
        data_dir=tmp_path,
        symbols=["SMH", "SPY", "MYETF"],
        provider=_ExplodingProvider(),  # type: ignore[arg-type]
    )
    assert res["status"] == "OK"
    assert res["due"] == []
    assert res["up_to_date"] == []
    assert res["errors"] == []
    assert [s["symbol"] for s in res["skipped"]] == ["SMH", "SPY", "MYETF"]
    assert all(s["reason"] == "ETF_NOT_APPLICABLE" for s in res["skipped"])

    # Symlinked watchlist.json outside data_dir must be ignored safely
    sym_dir = tmp_path / "sym_case"
    sym_dir.mkdir(parents=True, exist_ok=True)
    ext_wl = tmp_path / "external_wl.json"
    ext_wl.write_text(json.dumps({"groups": [{"name": "Custom ETFs", "symbols": ["BADSYM"]}]}), encoding="utf-8")
    (sym_dir / "watchlist.json").symlink_to(ext_wl)
    assert "BADSYM" not in load_etf_symbols(sym_dir)
