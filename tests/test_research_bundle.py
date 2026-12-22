from __future__ import annotations

from datetime import date
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

from src.automation.research_bundle import build_research_bundle
from src.data_provider.protocol import (
    DailyBar,
    FundamentalsSnapshot,
    OmdoCompanyEventsResponse,
    OmdoCompanySnapshot,
    OmdoFilingProvenance,
    OmdoForm8kEvent,
    OmdoPeriodRecord,
    OmdoTtmSummary,
    OmdoValuationSummary,
    ProviderEnvelope,
    ProviderStatus,
    SecCanonicalQuarter,
)


def _fake_prov(acc: str) -> OmdoFilingProvenance:
    return OmdoFilingProvenance(
        accession_number=acc,
        form="10-Q",
        is_amendment=False,
        filing_date="2026-11-18",
        report_date="2026-10-25",
        accepted_at_utc="2026-11-18T21:30:00Z",
        taxonomy="us-gaap",
        fx_status="USD_NATIVE",
        sec_edgar_url=f"https://www.sec.gov/Archives/{acc}.htm",
    )


class _BundleFakeProvider:
    def get_daily_bars(self, symbol: str, start_date: str, end_date: str) -> ProviderEnvelope[list[DailyBar]]:
        return ProviderEnvelope(
            status=ProviderStatus.OK,
            data=[
                DailyBar(date="2026-12-17", high=142.0, close=140.0),
                DailyBar(date="2026-12-18", high=144.0, close=141.22),
            ],
            source="fake",
        )

    def get_fundamentals(self, symbol: str) -> ProviderEnvelope[FundamentalsSnapshot]:
        return ProviderEnvelope(
            status=ProviderStatus.OK,
            data=FundamentalsSnapshot(
                symbol=symbol,
                quote_time="2026-12-18T21:00:00Z",
                market_cap=3_390_000_000_000.0,
                enterprise_value=3_360_000_000_000.0,
                pe_ttm=28.5,
                ps_ttm=16.95,
                p_fcf_ttm=35.37,
                fcf_yield=0.028,
            ),
            source="fake",
        )

    def get_sec_canonical_quarter(self, symbol: str) -> ProviderEnvelope[SecCanonicalQuarter]:
        return ProviderEnvelope(
            status=ProviderStatus.OK,
            data=SecCanonicalQuarter(
                symbol=symbol,
                fiscal_period="FY2027Q3",
                report_date="2026-10-25",
                income_accession="0001045810-26-000111",
                total_revenue_latest="60000000000",
                gross_profit_latest="45000000000",
                operating_income_latest="36000000000",
                total_revenue_prev_year="35000000000",
                revenue_ttm="200000000000",
            ),
            source="fake",
        )

    def get_company_snapshot(
        self,
        symbol: str,
        *,
        as_of: str | None = None,
        view: str = "compact",
        share_price: str | float | None = None,
    ) -> ProviderEnvelope[OmdoCompanySnapshot]:
        del as_of, view
        return ProviderEnvelope(
            status=ProviderStatus.OK,
            data=OmdoCompanySnapshot(
                cik="0001045810",
                symbol=symbol,
                entity_name="NVIDIA Corp.",
                latest_quarters=[
                    OmdoPeriodRecord(
                        fiscal_year=2027,
                        fiscal_period="Q3",
                        period_kind="quarterly",
                        period_end="2026-10-25",
                        provenance=_fake_prov("0001045810-26-000111"),
                        values={"revenue_usd": "60000000000", "gross_profit_usd": "45000000000"},
                    )
                ],
                ttm=OmdoTtmSummary(
                    quarters_used=["2026Q4", "2027Q1", "2027Q2", "2027Q3"],
                    complete_4q=True,
                    values={
                        "revenue_usd": "200000000000",
                        "gross_profit_usd": "150000000000",
                        "operating_income_usd": "120000000000",
                        "operating_cash_flow_usd": "100000000000",
                        "capex_usd": "-5000000000",
                        "da_usd": "3000000000",
                    },
                ),
                ratios={"gross_margin": "0.75", "operating_margin": "0.60"},
                valuation=OmdoValuationSummary(
                    price_input_usd=str(share_price or "141.22"),
                    ttm_complete_4q=True,
                    market_cap_usd="3390000000000",
                    enterprise_value_usd="3360000000000",
                    pe_ttm="28.5",
                ),
            ),
            source="fake",
        )

    def get_company_events_8k(
        self, symbol: str, *, item: str | None = None, limit: int = 5
    ) -> ProviderEnvelope[OmdoCompanyEventsResponse]:
        del item, limit
        return ProviderEnvelope(
            status=ProviderStatus.OK,
            data=OmdoCompanyEventsResponse(
                cik="0001045810",
                symbol=symbol,
                count=1,
                events=[
                    OmdoForm8kEvent(
                        cik="0001045810",
                        symbol=symbol,
                        accession_number="0001045810-26-000100",
                        form="8-K",
                        is_amendment=False,
                        filing_date="2026-11-17",
                        report_date="2026-11-17",
                        accepted_at_utc="2026-11-17T21:15:00Z",
                        items=["2.02"],
                        has_earnings_release=True,
                        sec_edgar_url="https://www.sec.gov/8k.htm",
                    )
                ],
            ),
            source="fake",
        )


def test_build_research_bundle_computes_decimal_ttm_stage0_and_isolates_narrative(tmp_path: Path) -> None:
    rep_dir = tmp_path / "earnings" / "reports" / "NVDA"
    rep_dir.mkdir(parents=True)
    (rep_dir / "NVDA_FY2027Q3.md").write_text("# NVDA Q3\n", encoding="utf-8")

    analyst_dir = tmp_path / "earnings" / "reports" / "analyst"
    analyst_dir.mkdir(parents=True)
    (analyst_dir / "BIGTECH_V2.md").write_text("# Peers\nNVDA vs GOOGL\n", encoding="utf-8")

    nar_dir = tmp_path / "research" / "narratives" / "NVDA"
    nar_dir.mkdir(parents=True)
    (nar_dir / "latest.json").write_text(
        json.dumps(
            {
                "as_of_date": "2026-12-21",
                "content_sha256": "abc123narhash",
                "secret_consensus_prose": "DO_NOT_LEAK_INTO_STAGE0_BUNDLE",
            }
        ),
        encoding="utf-8",
    )

    res = build_research_bundle(
        "NVDA",
        data_dir=tmp_path,
        provider=_BundleFakeProvider(),  # type: ignore[arg-type]
    )
    assert res["status"] == "OK"
    assert res["omdo_status"] == "OK"
    assert res["stage0_status"] == "OK"

    bundle_path = Path(res["bundle_path"])
    assert bundle_path.is_file()
    if os.name != "nt":
        assert (bundle_path.stat().st_mode & 0o777) == 0o600

    raw_text = bundle_path.read_text(encoding="utf-8")
    assert "DO_NOT_LEAK_INTO_STAGE0_BUNDLE" not in raw_text

    bundle = json.loads(raw_text)
    assert bundle["schema_version"] == "research-bundle/v1"
    ttm = bundle["omdo_snapshot"]["ttm_derived_decimal"]
    assert ttm["gross_margin_pct"] == 75.0
    assert ttm["operating_margin_pct"] == 60.0
    assert ttm["fcf_margin_pct"] == 47.5
    assert bundle["stage0_reverse_dcf"]["status"] == "OK"
    assert bundle["stage0_reverse_dcf"]["implied_5y_rev_cagr_pct"] is not None
    assert bundle["local_artifacts"]["earnings_period"] == "FY2027Q3"
    assert len(bundle["local_artifacts"]["earnings_hash"]) == 64
    assert bundle["local_artifacts"]["narrative_hash"] == "abc123narhash"


def test_data_scripts_run_without_pythonpath_and_thesis_auto_lineage(tmp_path: Path) -> None:
    repo_root = Path(__file__).resolve().parent.parent
    env = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}

    # 1. Verify data/earnings_fact_check.py runs directly without PYTHONPATH=.
    proc = subprocess.run(
        [sys.executable, "data/earnings_fact_check.py", "--help"],
        cwd=str(repo_root),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr

    # 2. Verify data/thesis.py save --draft --auto-lineage injects SHA256 hashes
    rep_dir = tmp_path / "earnings" / "reports" / "NVDA"
    rep_dir.mkdir(parents=True)
    (rep_dir / "NVDA_FY2027Q3.md").write_text("# NVDA Q3\n", encoding="utf-8")

    nar_dir = tmp_path / "research" / "narratives" / "NVDA"
    nar_dir.mkdir(parents=True)
    (nar_dir / "latest.json").write_text(
        json.dumps({"as_of_date": "2026-12-21", "content_sha256": "deadbeef1234"}),
        encoding="utf-8",
    )

    thesis_draft_input = tmp_path / "input_thesis.json"
    thesis_draft_input.write_text(
        json.dumps(
            {
                "schema_version": "v3",
                "symbol": "NVDA",
                "company_name": "NVIDIA Corp.",
                "fiscal_period": "FY2027Q3",
                "calendar_quarter": "2026Q3",
                "as_of_date": str(date(2026, 12, 21)),
                "status": "draft",
                "overall_summary": {
                    "composite_tier": "S",
                    "composite_trend": "stable",
                    "badge": "S",
                    "one_liner": "Test one-liner",
                    "key_metrics_snapshot": {"Revenue": "$60B"},
                },
                "theses": [
                    {
                        "id": "nvda_dc",
                        "name": "Data Center",
                        "thesis_key": "ai_infra",
                        "keywords": ["gpu"],
                        "tier": "S",
                        "trend": "accelerating",
                        "tier_history_path": "S -> S",
                        "core_hypothesis": "Compute demand persists",
                        "business_metrics": {
                            "revenue_share_pct": 85.0,
                            "expected_growth_pct": 40.0,
                            "growth_contribution_pct": 34.0,
                        },
                    }
                ],
                "variant_perception": {
                    "status": "edge",
                    "consensus_view": "Consensus view",
                    "first_principles_reality": "Reality",
                    "mismatch_mechanism": "Supply mismatch",
                },
                "kill_switches": [
                    {
                        "id": "ks1",
                        "metric": "Gross Margin",
                        "condition": "GM < 65% for 2 quarters",
                        "threshold": "65%",
                        "current_reading": "75%",
                        "status": "safe",
                        "action": "Re-underwrite",
                    }
                ],
            }
        ),
        encoding="utf-8",
    )

    save_proc = subprocess.run(
        [
            sys.executable,
            "data/thesis.py",
            "save",
            str(thesis_draft_input),
            "--draft",
            "--auto-lineage",
            "--data-dir",
            str(tmp_path),
        ],
        cwd=str(repo_root),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert save_proc.returncode == 0, save_proc.stderr

    saved_draft = json.loads((tmp_path / "thesis" / "NVDA" / "draft.json").read_text(encoding="utf-8"))
    assert saved_draft["lineage"]["earnings_period"] == "FY2027Q3"
    assert len(saved_draft["lineage"]["earnings_hash"]) == 64
    assert saved_draft["lineage"]["narrative_hash"] == "deadbeef1234"


def test_build_research_bundle_filters_non_finite_prices_preserves_failures_and_rejects_traversal(
    tmp_path: Path,
) -> None:
    with pytest.raises(ValueError, match="Invalid ticker symbol"):
        build_research_bundle("../EVIL", data_dir=tmp_path, provider=_BundleFakeProvider())  # type: ignore[arg-type]

    # 1. Provider without get_company_snapshot + None/NaN/negative bars -> falls back cleanly to latest valid close
    class _FallbackNoSnapshotProvider:
        def get_daily_bars(
            self, symbol: str, start_date: str, end_date: str
        ) -> ProviderEnvelope[list[DailyBar]]:
            del symbol, start_date, end_date
            return ProviderEnvelope(
                status=ProviderStatus.OK,
                data=[
                    DailyBar(date="2026-12-16", high=102.0, close=101.5),
                    DailyBar(date="2026-12-17", high=103.0, close=float("nan")),
                    DailyBar(date="2026-12-18", high=104.0, close=None),
                    DailyBar(date="2026-12-19", high=105.0, close=-5.0),
                ],
                source="fake",
            )

        def get_fundamentals(self, symbol: str) -> ProviderEnvelope[FundamentalsSnapshot]:
            return ProviderEnvelope(
                status=ProviderStatus.TRANSIENT_FAILURE,
                data=None,
                error="503 OMDO timeout",
                source="fake",
            )

        def get_sec_canonical_quarter(self, symbol: str) -> ProviderEnvelope[SecCanonicalQuarter]:
            return ProviderEnvelope(
                status=ProviderStatus.MISSING,
                data=None,
                error="No SEC filing",
                source="fake",
            )

    res = build_research_bundle(
        "MSFT",
        data_dir=tmp_path,
        provider=_FallbackNoSnapshotProvider(),  # type: ignore[arg-type]
    )
    assert res["status"] == "OK"
    assert res["omdo_status"] == "MISSING"
    assert res["stage0_status"] == "TRANSIENT_FAILURE"

    bundle = json.loads(Path(res["bundle_path"]).read_text(encoding="utf-8"))
    assert bundle["market_price"]["spot_price_usd"] == 101.5
    assert bundle["market_price"]["latest_bar_date"] == "2026-12-16"
    assert bundle["omdo_snapshot"]["status"] == "MISSING"
    assert bundle["stage0_reverse_dcf"]["status"] == "TRANSIENT_FAILURE"


def test_build_research_bundle_persists_bars_and_preserves_older_cache(tmp_path: Path) -> None:
    bars_dir = tmp_path / "screener" / "bars"
    bars_dir.mkdir(parents=True, exist_ok=True)
    (bars_dir / "NVDA.json").write_text(
        json.dumps(
            {
                "symbol": "NVDA",
                "bars": [
                    {"date": "2024-01-03", "open": 48.0, "high": 49.5, "low": 47.5, "close": 49.0},
                ],
            }
        ),
        encoding="utf-8",
    )

    class _OhlcBundleProvider(_BundleFakeProvider):
        def get_daily_bars(
            self, symbol: str, start_date: str, end_date: str
        ) -> ProviderEnvelope[list[DailyBar]]:
            del symbol, start_date, end_date
            return ProviderEnvelope(
                status=ProviderStatus.OK,
                data=[
                    DailyBar(date="2026-12-17", open=138.0, high=142.0, low=137.0, close=140.0),
                    DailyBar(date="2026-12-18", open=140.5, high=144.0, low=139.5, close=141.22),
                ],
                source="fake",
            )

    res = build_research_bundle(
        "NVDA",
        data_dir=tmp_path,
        provider=_OhlcBundleProvider(),  # type: ignore[arg-type]
    )
    assert res["status"] == "OK"
    cached = json.loads((bars_dir / "NVDA.json").read_text(encoding="utf-8"))
    assert [b["date"] for b in cached["bars"]] == ["2024-01-03", "2026-12-17", "2026-12-18"]


def test_build_research_bundle_solves_stage0_from_snapshot_and_supports_fast_local_refresh(
    tmp_path: Path,
) -> None:
    calls = {"bars": 0, "snap": 0, "sec": 0, "fund": 0, "events": 0}

    class _CountingSnapshotProvider(_BundleFakeProvider):
        def get_daily_bars(self, symbol: str, start_date: str, end_date: str):
            calls["bars"] += 1
            return super().get_daily_bars(symbol, start_date, end_date)

        def get_company_snapshot(self, symbol: str, *, as_of=None, view="compact", share_price=None):
            calls["snap"] += 1
            del as_of, view
            return ProviderEnvelope(
                status=ProviderStatus.OK,
                data=OmdoCompanySnapshot(
                    cik="0000002488",
                    symbol=symbol,
                    ttm=OmdoTtmSummary(
                        complete_4q=True,
                        quarters_used=["FY2026Q3", "FY2026Q2", "FY2026Q1", "FY2025Q4"],
                        values={
                            "revenue_usd": "45436000000",
                            "operating_income_usd": "8050000000",
                            "ocf_usd": "10200000000",
                            "capex_usd": "2067000000",
                            "depreciation_and_amortization_usd": "2232000000",
                        },
                    ),
                    ratios={"revenue_yoy": "0.4468"},
                    valuation=OmdoValuationSummary(
                        price_input_usd=str(share_price or "141.22"),
                        ttm_complete_4q=True,
                        market_cap_usd="828145660524",
                        enterprise_value_usd="827820660524",
                    ),
                ),
                source="fake",
            )

        def get_sec_canonical_quarter(self, symbol: str):
            calls["sec"] += 1
            return super().get_sec_canonical_quarter(symbol)

        def get_fundamentals(self, symbol: str):
            calls["fund"] += 1
            return super().get_fundamentals(symbol)

        def get_company_events_8k(self, symbol: str, limit: int = 5):
            calls["events"] += 1
            return ProviderEnvelope(
                status=ProviderStatus.OK,
                data=OmdoCompanyEventsResponse(cik="0000002488", symbol=symbol, count=0, events=[]),
                source="fake",
            )

    provider = _CountingSnapshotProvider()
    res = build_research_bundle("AMD", data_dir=tmp_path, provider=provider)  # type: ignore[arg-type]
    assert res["status"] == "OK"
    assert res["stage0_status"] == "OK"
    # Stage 0 must be solved from the already-fetched snapshot without extra SEC/fundamentals/bars fetches
    assert calls == {"bars": 1, "snap": 1, "sec": 0, "fund": 0, "events": 1}

    # Now create an upstream earnings file and call refresh_local_only=True -> zero network provider calls!
    reports_dir = tmp_path / "earnings" / "reports" / "AMD"
    reports_dir.mkdir(parents=True, exist_ok=True)
    (reports_dir / "AMD_FY2026Q3.md").write_text("# AMD FY2026Q3\n", encoding="utf-8")

    fast_res = build_research_bundle(
        "AMD",
        data_dir=tmp_path,
        provider=provider,  # type: ignore[arg-type]
        refresh_local_only=True,
    )
    assert fast_res["refreshed_local_only"] is True
    assert calls == {"bars": 1, "snap": 1, "sec": 0, "fund": 0, "events": 1}
    bundle = json.loads(Path(fast_res["bundle_path"]).read_text(encoding="utf-8"))
    assert bundle["local_artifacts"]["earnings_period"] == "FY2026Q3"
    assert len(bundle["local_artifacts"]["earnings_hash"]) == 64
    assert bundle["omdo_snapshot"]["ttm_derived_decimal"]["operating_cash_flow_usd"] == "10200000000"
    assert bundle["omdo_snapshot"]["ttm_derived_decimal"]["da_usd"] == "2232000000"
    assert bundle["omdo_snapshot"]["ttm_derived_decimal"]["da_to_rev_pct"] == 4.91
    orig_generated_at = bundle["generated_at_utc"]
    assert isinstance(bundle.get("local_refreshed_at_utc"), str)

    # Stale generated_at_utc (>6h old) must fall back to a full provider rebuild
    bundle["generated_at_utc"] = "2020-01-01T00:00:00+00:00"
    Path(fast_res["bundle_path"]).write_text(json.dumps(bundle), encoding="utf-8")
    stale_res = build_research_bundle(
        "AMD",
        data_dir=tmp_path,
        provider=provider,  # type: ignore[arg-type]
        refresh_local_only=True,
    )
    assert stale_res.get("refreshed_local_only") is not True
    assert calls == {"bars": 2, "snap": 2, "sec": 0, "fund": 0, "events": 2}
    rebuilt_bundle = json.loads(Path(stale_res["bundle_path"]).read_text(encoding="utf-8"))
    assert rebuilt_bundle["generated_at_utc"] != "2020-01-01T00:00:00+00:00"
    assert orig_generated_at  # non-empty original timestamp preserved on valid fast-refresh

    # Corrupt NaN JSON cache must also fall back to full rebuild cleanly
    Path(stale_res["bundle_path"]).write_text('{"schema_version": "research-bundle/v1", "symbol": "AMD", "x": NaN}', encoding="utf-8")
    corrupt_res = build_research_bundle(
        "AMD",
        data_dir=tmp_path,
        provider=provider,  # type: ignore[arg-type]
        refresh_local_only=True,
    )
    assert corrupt_res.get("refreshed_local_only") is not True
    assert calls == {"bars": 3, "snap": 3, "sec": 0, "fund": 0, "events": 3}
