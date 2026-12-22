from __future__ import annotations

from datetime import date, timedelta
import json
import math
from pathlib import Path

from src.data_provider.protocol import (
    DailyBar,
    OmdoBatchSnapshotsResponse,
    OmdoCompanySnapshot,
    OmdoFilingProvenance,
    OmdoPeriodRecord,
    OmdoTtmSummary,
    OmdoValuationSummary,
    ProviderEnvelope,
    ProviderStatus,
)
from src.screener.snapshot import (
    build_screener_snapshot,
    compute_price_indicators,
    load_all_screener_symbols,
    persist_daily_bars_cache,
)


def _provenance(accession: str, period_end: str) -> OmdoFilingProvenance:
    return OmdoFilingProvenance(
        accession_number=accession,
        form="10-Q",
        is_amendment=False,
        filing_date=period_end,
        report_date=period_end,
        accepted_at_utc=f"{period_end}T21:00:00Z",
        taxonomy="us-gaap",
        fx_status="USD",
        sec_edgar_url="https://www.sec.gov/Archives/edgar/data/0000320193/example.htm",
    )


def test_compute_price_indicators_empty_and_filtering() -> None:
    empty = compute_price_indicators([])
    assert empty["price"] is None
    assert empty["rsi_14"] is None

    # Non-positive or non-finite closes/highs are handled cleanly without raising.
    bars = [
        DailyBar(date="2025-12-30", high=102.0, close=100.0),
        DailyBar(date="2025-12-31", high=100.0, close=-5.0),
        DailyBar(date="2025-12-31", high=float("inf"), close=float("nan")),
        DailyBar(date="2026-01-01", high=float("inf"), close=105.0),
        DailyBar(date="2026-01-02", high=110.0, close=110.0),
        DailyBar(date="2026-01-05", high=120.0, close=99.0),
    ]
    res = compute_price_indicators(bars)
    assert res["price"] == 99.0
    assert res["price_date"] == "2026-01-05"
    assert res["chg_1d_pct"] == -10.0
    assert res["chg_ytd_pct"] == -1.0
    assert res["drawdown_pct"] == -17.5
    assert res["drawdown_3y_pctile"] == 100.0


def test_compute_price_indicators_wilder_rsi_and_1m() -> None:
    # 25 monotonically increasing daily bars => Wilder RSI(14) = 100.0, chg_1m defined
    bars = [
        DailyBar(
            date=f"2026-01-{idx + 1:02d}",
            high=100.0 + idx * 2.0,
            close=100.0 + idx * 2.0,
        )
        for idx in range(25)
    ]
    res = compute_price_indicators(bars)
    assert res["rsi_14"] == 100.0
    assert res["chg_1m_pct"] is not None
    # 25 bars: closes[-1] = 148.0, closes[-22] = closes[3] = 106.0 -> +39.62%
    assert res["chg_1m_pct"] == round((148.0 / 106.0 - 1.0) * 100.0, 2)
    assert res["drawdown_pct"] == 0.0
    assert math.copysign(1.0, res["drawdown_pct"]) > 0
    assert res["drawdown_3y_pctile"] == 0.0


def test_compute_price_indicators_drawdown_3y_pctile_direction_and_window() -> None:
    # Monotonic direction: deeper drawdown yields a higher percentile; zero-drawdown peak is 0.0%.
    seq = [
        DailyBar(date="2026-01-02", high=100.0, close=100.0),  # 0%
        DailyBar(date="2026-01-05", high=90.0, close=80.0),    # -20% (deepest -> 100%)
        DailyBar(date="2026-01-06", high=92.0, close=90.0),    # -10% (2/3 -> 66.7%)
        DailyBar(date="2026-01-07", high=96.0, close=95.0),    # -5%  (2/4 -> 50.0%)
        DailyBar(date="2026-01-08", high=105.0, close=105.0),  # 0%   (new ATH -> 0.0%)
    ]
    assert compute_price_indicators(seq[:2])["drawdown_3y_pctile"] == 100.0
    assert compute_price_indicators(seq[:3])["drawdown_3y_pctile"] == 66.7
    assert compute_price_indicators(seq[:4])["drawdown_3y_pctile"] == 50.0
    assert compute_price_indicators(seq)["drawdown_3y_pctile"] == 0.0

    # Regression: 749 zero-drawdown days plus 1 small dip must not report 99.9% at a new peak.
    start = date(2023, 1, 1)
    ath_bars: list[DailyBar] = []
    for idx in range(750):
        d_str = (start + timedelta(days=idx)).isoformat()
        if idx == 300:
            ath_bars.append(DailyBar(date=d_str, high=100.0 + idx, close=99.0 + idx))
        else:
            ath_bars.append(DailyBar(date=d_str, high=100.0 + idx, close=100.0 + idx))
    ath_res = compute_price_indicators(ath_bars)
    assert ath_res["drawdown_pct"] == 0.0
    assert math.copysign(1.0, ath_res["drawdown_pct"]) > 0
    assert ath_res["drawdown_3y_pctile"] == 0.0

    # Tiny drawdown that rounds to 0.00% must normalize -0.0 to +0.0.
    tiny_res = compute_price_indicators(
        [DailyBar(date="2026-01-02", high=10000.0, close=9999.9)]
    )
    assert tiny_res["drawdown_pct"] == 0.0
    assert math.copysign(1.0, tiny_res["drawdown_pct"]) > 0

    # Trailing 750-bar window excludes an earlier -50% drawdown outside the 3Y window.
    window_bars: list[DailyBar] = []
    for idx in range(800):
        d_str = (start + timedelta(days=idx)).isoformat()
        if idx == 0:
            window_bars.append(DailyBar(date=d_str, high=200.0, close=200.0))
        elif idx < 50:
            window_bars.append(DailyBar(date=d_str, high=100.0, close=100.0))  # -50% outside window
        elif idx == 50:
            window_bars.append(DailyBar(date=d_str, high=200.0, close=200.0))  # 0%
        elif idx < 799:
            window_bars.append(DailyBar(date=d_str, high=200.0, close=190.0))  # -5%
        else:
            window_bars.append(DailyBar(date=d_str, high=200.0, close=180.0))  # -10% deepest in 750d

    window_res = compute_price_indicators(window_bars)
    assert window_res["drawdown_pct"] == -10.0
    assert window_res["drawdown_3y_pctile"] == 100.0


def test_load_all_screener_symbols_deduplicates_ordered(tmp_path: Path) -> None:
    (tmp_path / "starred.json").write_text('["nvda", "AAPL", ""]', encoding="utf-8")
    (tmp_path / "watchlist.json").write_text(
        json.dumps(
            {
                "groups": [
                    {"name": "Semis", "symbols": ["NVDA", "TSM", "AMD"]},
                    {"name": "ETFs", "symbols": ["SPY", "aapl"]},
                ]
            }
        ),
        encoding="utf-8",
    )
    assert load_all_screener_symbols(tmp_path) == ["NVDA", "AAPL", "TSM", "AMD", "SPY"]


class _FakeScreenerProvider:
    def __init__(self) -> None:
        self.received_prices: dict[str, str] | None = None

    def get_daily_bars(self, symbol: str, start_date: str, end_date: str) -> ProviderEnvelope[list[DailyBar]]:
        if symbol == "NVDA":
            return ProviderEnvelope(
                status=ProviderStatus.OK,
                data=[
                    DailyBar(date="2025-12-31", high=100.0, close=100.0),
                    DailyBar(date="2026-04-01", high=130.0, close=125.0),
                ],
                source="fake",
            )
        return ProviderEnvelope(status=ProviderStatus.MISSING, data=None, error="No bars", source="fake")

    def batch_snapshots(
        self,
        symbols: list[str],
        *,
        as_of: date | None = None,
        view: str = "compact",
        prices: dict[str, str] | None = None,
    ) -> ProviderEnvelope[OmdoBatchSnapshotsResponse]:
        self.received_prices = prices
        nvda_snap = OmdoCompanySnapshot(
            cik="0001045810",
            symbol="NVDA",
            symbols=["NVDA"],
            entity_name="NVIDIA CORP",
            latest_quarters=[
                OmdoPeriodRecord(
                    fiscal_year=2026,
                    fiscal_period="Q4",
                    period_kind="quarterly",
                    period_end="2026-01-25",
                    provenance=_provenance("0001045810-26-000010", "2026-01-25"),
                    values={"revenue_usd": "40000000000"},
                ),
                OmdoPeriodRecord(
                    fiscal_year=2025,
                    fiscal_period="Q4",
                    period_kind="quarterly",
                    period_end="2025-01-26",
                    provenance=_provenance("0001045810-25-000010", "2025-01-26"),
                    values={"revenue_usd": "20000000000"},
                ),
            ],
            ttm=OmdoTtmSummary(quarters_used=["2025Q1", "2025Q2", "2025Q3", "2026Q4"], complete_4q=True),
            ratios={"gross_margin": "0.7500", "operating_margin": "0.6200", "fcf_yield": "0.032"},
            valuation=OmdoValuationSummary(
                price_input_usd="125.0",
                ttm_complete_4q=True,
                market_cap_usd="3000000000000",
                enterprise_value_usd="2950000000000",
                pe_ttm="42.5",
                ps_ttm="24.0",
                p_fcf_ttm="45.0",
                fcf_yield="0.0222",
            ),
        )
        return ProviderEnvelope(
            status=ProviderStatus.OK,
            data=OmdoBatchSnapshotsResponse(
                count=1,
                snapshots=[nvda_snap],
                unresolved_symbols=[s for s in symbols if s != "NVDA"],
            ),
            source="fake",
        )


def test_build_screener_snapshot_writes_atomic_json_with_byok_prices(tmp_path: Path) -> None:
    provider = _FakeScreenerProvider()
    result = build_screener_snapshot(
        ["NVDA", "NOPE"],
        data_dir=tmp_path,
        provider=provider,  # type: ignore[arg-type]
        as_of_date=date(2026, 4, 2),
    )
    assert provider.received_prices == {"NVDA": "125.0"}
    assert result["latest_price_date"] == "2026-04-01"
    assert result["symbol_count"] == 2
    assert result["priced_count"] == 1
    assert result["price_error"] is None

    out_path = tmp_path / "screener" / "snapshot.json"
    assert out_path.is_file()
    saved = json.loads(out_path.read_text(encoding="utf-8"))
    assert saved["priced_count"] == 1
    assert saved["price_error"] is None
    nvda = saved["items"]["NVDA"]
    assert nvda["price"] == 125.0
    assert nvda["pe_ttm"] == 42.5
    assert nvda["gross_margin_pct"] == 75.0
    assert nvda["operating_margin_pct"] == 62.0
    assert nvda["fcf_yield_pct"] == 2.22
    assert nvda["revenue_yoy_pct"] == 100.0
    assert nvda["latest_fiscal_period"] == "FY2026Q4"
    assert nvda["omdo_status"] == "OK"

    nope = saved["items"]["NOPE"]
    assert nope["price_status"] == "MISSING"
    assert nope["omdo_status"] == "MISSING"


def test_build_screener_snapshot_surfaces_price_failure_summary(tmp_path: Path) -> None:
    class _FailingPriceProvider(_FakeScreenerProvider):
        def get_daily_bars(
            self, symbol: str, start_date: str, end_date: str
        ) -> ProviderEnvelope[list[DailyBar]]:
            return ProviderEnvelope(
                status=ProviderStatus.PERMANENT_FAILURE,
                data=None,
                error="market price client unavailable",
                source="fake",
            )

    provider = _FailingPriceProvider()
    result = build_screener_snapshot(
        ["AAPL"],
        data_dir=tmp_path,
        provider=provider,  # type: ignore[arg-type]
        as_of_date=date(2026, 4, 2),
    )
    assert result["priced_count"] == 0
    assert result["price_error"] == "1/1 symbols failed price fetch: market price client unavailable"


def test_build_screener_snapshot_prefers_omdo_server_yoy_and_eps_yoy(tmp_path: Path) -> None:
    class _OmdoYoyProvider(_FakeScreenerProvider):
        def batch_snapshots(
            self,
            symbols: list[str],
            *,
            as_of: date | None = None,
            view: str = "compact",
            prices: dict[str, str] | None = None,
        ) -> ProviderEnvelope[OmdoBatchSnapshotsResponse]:
            base = super().batch_snapshots(symbols, as_of=as_of, view=view, prices=prices)
            assert base.data is not None
            base.data.snapshots[0].ratios.update(
                {
                    "revenue_yoy": "0.1842",
                    "eps_diluted_yoy": "0.2450",
                    "net_income_yoy": "0.2210",
                    "yoy_basis": "FY2026Q4_VS_FY2025Q4",
                }
            )
            return base

    provider = _OmdoYoyProvider()
    build_screener_snapshot(
        ["NVDA"],
        data_dir=tmp_path,
        provider=provider,  # type: ignore[arg-type]
        as_of_date=date(2026, 4, 2),
    )
    saved = json.loads((tmp_path / "screener" / "snapshot.json").read_text(encoding="utf-8"))
    nvda = saved["items"]["NVDA"]
    assert nvda["revenue_yoy_pct"] == 18.42
    assert nvda["eps_yoy_pct"] == 24.5
    assert nvda["net_income_yoy_pct"] == 22.1
    assert nvda["yoy_basis"] == "FY2026Q4_VS_FY2025Q4"
    assert nvda["ttm_complete_4q"] is True


def test_build_screener_snapshot_preserves_fy_annual_fallback_for_20f_adr(tmp_path: Path) -> None:
    class _AdrFyProvider(_FakeScreenerProvider):
        def get_daily_bars(
            self, symbol: str, start_date: str, end_date: str
        ) -> ProviderEnvelope[list[DailyBar]]:
            return ProviderEnvelope(
                status=ProviderStatus.OK,
                data=[DailyBar(date="2026-12-18", high=205.0, close=200.0)],
                source="fake",
            )

        def batch_snapshots(
            self,
            symbols: list[str],
            *,
            as_of: date | None = None,
            view: str = "compact",
            prices: dict[str, str] | None = None,
        ) -> ProviderEnvelope[OmdoBatchSnapshotsResponse]:
            tsm_snap = OmdoCompanySnapshot(
                cik="0001046179",
                symbol="TSM",
                symbols=["TSM"],
                entity_name="TAIWAN SEMICONDUCTOR MANUFACTURING CO LTD",
                latest_annual=OmdoPeriodRecord(
                    fiscal_year=2025,
                    fiscal_period="FY",
                    period_kind="FY",
                    period_end="2025-12-31",
                    provenance=_provenance("0001046179-26-000010", "2026-04-17"),
                ),
                latest_quarters=[],
                ttm=OmdoTtmSummary(quarters_used=[], complete_4q=False),
                ratios={
                    "basis": "FY_ANNUAL_FALLBACK",
                    "gross_margin": "0.5600",
                    "operating_margin": "0.4500",
                    "revenue_yoy": "0.3100",
                    "eps_diluted_yoy": "0.3500",
                    "net_income_yoy": "0.3600",
                    "yoy_basis": "FY2025_VS_FY2024",
                    "eps_yoy_basis": "REPORTED",
                },
                valuation=OmdoValuationSummary(
                    price_input_usd="200.0",
                    valuation_basis="FY_ANNUAL_FALLBACK",
                    fy_period_end="2025-12-31",
                    ttm_complete_4q=False,
                    market_cap_usd="1000000000000",
                    pe_fy="24.5",
                    ps_fy="10.2",
                    p_fcf_fy="40.0",
                    fcf_yield_fy="0.0250",
                ),
            )
            return ProviderEnvelope(
                status=ProviderStatus.OK,
                data=OmdoBatchSnapshotsResponse(count=1, snapshots=[tsm_snap]),
                source="fake",
            )

    provider = _AdrFyProvider()
    build_screener_snapshot(
        ["TSM"],
        data_dir=tmp_path,
        provider=provider,  # type: ignore[arg-type]
        as_of_date=date(2026, 12, 21),
    )
    saved = json.loads((tmp_path / "screener" / "snapshot.json").read_text(encoding="utf-8"))
    tsm = saved["items"]["TSM"]
    assert tsm["latest_fiscal_period"] == "FY2025"
    assert tsm["latest_period_end"] == "2025-12-31"
    assert tsm["ttm_complete_4q"] is False
    assert tsm["valuation_basis"] == "FY_ANNUAL_FALLBACK"
    assert tsm["ratios_basis"] == "FY_ANNUAL_FALLBACK"
    assert tsm["eps_yoy_basis"] == "REPORTED"
    assert tsm["pe_ttm"] is None
    assert tsm["pe_fy"] == 24.5
    assert tsm["ps_fy"] == 10.2
    assert tsm["p_fcf_fy"] == 40.0
    assert tsm["fcf_yield_fy_pct"] == 2.5
    assert tsm["gross_margin_pct"] == 56.0
    assert tsm["operating_margin_pct"] == 45.0
    assert tsm["revenue_yoy_pct"] == 31.0
    assert tsm["eps_yoy_pct"] == 35.0


def test_load_all_screener_symbols_falls_back_to_default_groups_when_watchlist_missing(
    tmp_path: Path,
) -> None:
    (tmp_path / "starred.json").write_text('["googl", "nvda"]', encoding="utf-8")
    symbols = load_all_screener_symbols(tmp_path)
    assert symbols[0] == "GOOGL"
    assert symbols[1] == "NVDA"
    for expected in ("AAPL", "MSFT", "PLTR", "TSM", "SPY", "QQQ"):
        assert expected in symbols


def test_build_screener_snapshot_partial_symbols_preserves_existing_items(tmp_path: Path) -> None:
    provider = _FakeScreenerProvider()
    build_screener_snapshot(
        ["NVDA"],
        data_dir=tmp_path,
        provider=provider,  # type: ignore[arg-type]
        as_of_date=date(2026, 4, 2),
    )

    partial = build_screener_snapshot(
        ["AAPL"],
        data_dir=tmp_path,
        provider=provider,  # type: ignore[arg-type]
        as_of_date=date(2026, 4, 2),
    )
    assert partial["symbol_count"] == 2
    assert partial["priced_count"] == 1
    assert partial["latest_price_date"] == "2026-04-01"
    saved = json.loads((tmp_path / "screener" / "snapshot.json").read_text(encoding="utf-8"))
    assert "NVDA" in saved["items"]
    assert saved["items"]["NVDA"]["price"] == 125.0
    assert "AAPL" in saved["items"]


def test_load_all_screener_symbols_respects_explicit_empty_watchlist_groups(tmp_path: Path) -> None:
    (tmp_path / "starred.json").write_text('["NVDA"]', encoding="utf-8")
    (tmp_path / "watchlist.json").write_text('{"groups": []}', encoding="utf-8")
    assert load_all_screener_symbols(tmp_path) == ["NVDA"]


def test_persist_daily_bars_cache_merges_history_and_guards_invalid_inputs(tmp_path: Path) -> None:
    assert persist_daily_bars_cache(tmp_path, "../etc", [DailyBar(date="2026-12-18", open=100.0, high=105.0, low=99.0, close=104.0)]) is None

    first_path = persist_daily_bars_cache(
        tmp_path,
        "nvda",
        [
            DailyBar(date="2024-01-02", open=49.0, high=50.5, low=48.5, close=49.8, qc_status="CLIENT_YFINANCE_EOD"),
            DailyBar(date="2026-12-18", open=138.0, high=140.0, low=137.0, close=139.0, qc_status="CLIENT_YFINANCE_EOD"),
        ],
    )
    assert first_path == tmp_path / "screener" / "bars" / "NVDA.json"

    # Empty or OHLC-incomplete fetch must NOT overwrite existing cache
    assert persist_daily_bars_cache(tmp_path, "NVDA", []) is None
    assert persist_daily_bars_cache(tmp_path, "NVDA", [DailyBar(date="2026-12-21", high=143.0, close=142.0)]) is None
    saved_unchanged = json.loads(first_path.read_text(encoding="utf-8"))
    assert [b["date"] for b in saved_unchanged["bars"]] == ["2024-01-02", "2026-12-18"]

    # Narrower newer window merges without truncating 2024 history and updates overlapping date
    persist_daily_bars_cache(
        tmp_path,
        "NVDA",
        [
            DailyBar(date="2026-12-18", open=138.5, high=141.0, low=137.5, close=140.25),
            DailyBar(date="2026-12-21", open=140.5, high=143.0, low=139.5, close=141.44),
        ],
    )
    merged = json.loads(first_path.read_text(encoding="utf-8"))
    assert [b["date"] for b in merged["bars"]] == ["2024-01-02", "2026-12-18", "2026-12-21"]
    assert merged["bars"][1]["close"] == 140.25


def test_build_screener_snapshot_persists_full_ohlc_bars_to_cache(tmp_path: Path) -> None:
    class _OhlcProvider(_FakeScreenerProvider):
        def get_daily_bars(
            self, symbol: str, start_date: str, end_date: str
        ) -> ProviderEnvelope[list[DailyBar]]:
            if symbol == "NVDA":
                return ProviderEnvelope(
                    status=ProviderStatus.OK,
                    data=[
                        DailyBar(date="2026-12-18", open=138.0, high=141.0, low=137.0, close=140.0),
                        DailyBar(date="2026-12-21", open=140.5, high=143.0, low=139.5, close=141.44),
                    ],
                    source="fake",
                )
            return super().get_daily_bars(symbol, start_date, end_date)

    build_screener_snapshot(
        ["NVDA"],
        data_dir=tmp_path,
        provider=_OhlcProvider(),  # type: ignore[arg-type]
        as_of_date=date(2026, 12, 22),
    )
    bars_file = tmp_path / "screener" / "bars" / "NVDA.json"
    assert bars_file.is_file()
    cached = json.loads(bars_file.read_text(encoding="utf-8"))
    assert cached["symbol"] == "NVDA"
    assert len(cached["bars"]) == 2
    assert cached["bars"][-1]["date"] == "2026-12-21"
    assert cached["bars"][-1]["close"] == 141.44


def test_persist_daily_bars_cache_filters_invalid_ohlc_dates_and_symlinks(tmp_path: Path) -> None:
    valid_bar = DailyBar(
        date="2026-12-18",
        open=138.0,
        high=141.0,
        low=137.0,
        close=140.0,
        adj_close=-1.0,
        volume=-500.0,
    )
    inverted_ohlc = DailyBar(date="2026-12-17", open=140.0, high=136.0, low=139.0, close=138.0)
    bad_calendar_date = DailyBar(date="2026-02-30", open=140.0, high=142.0, low=139.0, close=141.0)
    non_positive = DailyBar(date="2026-12-16", open=140.0, high=142.0, low=0.0, close=141.0)

    out_path = persist_daily_bars_cache(
        tmp_path,
        "NVDA",
        [inverted_ohlc, bad_calendar_date, non_positive, valid_bar],
    )
    assert out_path is not None
    saved = json.loads(out_path.read_text(encoding="utf-8"))
    assert len(saved["bars"]) == 1
    assert saved["bars"][0]["date"] == "2026-12-18"
    assert saved["bars"][0]["adj_close"] is None
    assert saved["bars"][0]["volume"] is None

    # Directory-at-target collision must return None cleanly
    bars_dir = tmp_path / "screener" / "bars"
    (bars_dir / "AAPL.json").mkdir()
    assert persist_daily_bars_cache(tmp_path, "AAPL", [valid_bar]) is None

    # Symlink target must return None cleanly
    outside_file = tmp_path / "outside.json"
    outside_file.write_text("{}", encoding="utf-8")
    (bars_dir / "MSFT.json").symlink_to(outside_file)
    assert persist_daily_bars_cache(tmp_path, "MSFT", [valid_bar]) is None

    # Symlink bars directory must return None cleanly
    sym_root = tmp_path / "sym_data"
    (sym_root / "screener").mkdir(parents=True)
    real_outside_dir = tmp_path / "real_bars"
    real_outside_dir.mkdir()
    (sym_root / "screener" / "bars").symlink_to(real_outside_dir)
    assert persist_daily_bars_cache(sym_root, "NVDA", [valid_bar]) is None


def test_build_screener_snapshot_reports_requested_status_and_date_separately(tmp_path: Path) -> None:
    class _PartialDateProvider(_FakeScreenerProvider):
        def get_daily_bars(
            self, symbol: str, start_date: str, end_date: str
        ) -> ProviderEnvelope[list[DailyBar]]:
            if symbol == "NVDA":
                return ProviderEnvelope(
                    status=ProviderStatus.OK,
                    data=[DailyBar(date="2026-12-15", open=130.0, high=132.0, low=129.0, close=131.0)],
                    source="fake",
                )
            if symbol == "GOOGL":
                return ProviderEnvelope(
                    status=ProviderStatus.OK,
                    data=[DailyBar(date="2026-12-21", open=280.0, high=285.0, low=279.0, close=284.0)],
                    source="fake",
                )
            return ProviderEnvelope(status=ProviderStatus.EMPTY, data=[], source="fake")

    provider = _PartialDateProvider()
    build_screener_snapshot(["GOOGL"], data_dir=tmp_path, provider=provider, as_of_date=date(2026, 12, 22))  # type: ignore[arg-type]

    nvda_res = build_screener_snapshot(["NVDA"], data_dir=tmp_path, provider=provider, as_of_date=date(2026, 12, 22))  # type: ignore[arg-type]
    assert nvda_res["latest_price_date"] == "2026-12-21"
    assert nvda_res["requested_latest_price_date"] == "2026-12-15"
    assert nvda_res["requested_priced_count"] == 1
    assert nvda_res["bars_persisted_count"] == 1
    assert nvda_res["requested_price_statuses"] == {"NVDA": "OK"}

    empty_res = build_screener_snapshot(["TSLA"], data_dir=tmp_path, provider=provider, as_of_date=date(2026, 12, 22))  # type: ignore[arg-type]
    assert empty_res["latest_price_date"] == "2026-12-21"
    assert empty_res["requested_latest_price_date"] is None
    assert empty_res["requested_priced_count"] == 0
    assert empty_res["bars_persisted_count"] == 0
    assert empty_res["requested_price_statuses"] == {"TSLA": "EMPTY"}

