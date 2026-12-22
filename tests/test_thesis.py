"""Tests for data/thesis.py v2 evolvable framework and validation."""

import json
from pathlib import Path
import pytest
from pydantic import ValidationError

from data.thesis import (
    BusinessMetrics,
    HurdleItem,
    EvidenceItem,
    ThesisItem,
    OverallSummary,
    ThesisContract,
    tier_to_badge,
    save_thesis,
    load_thesis,
    compare_thesis_key,
    export_markdown,
    list_symbols,
)


def test_tier_to_badge():
    assert "S级" in tier_to_badge("S", "accelerating")
    assert "A级" in tier_to_badge("A", "stable")
    assert "B级" in tier_to_badge("B", "decelerating")


def test_anti_hype_s_tier_constraint():
    # Business with <10% revenue share cannot be S tier
    with pytest.raises(ValidationError):
        ThesisContract(
            symbol="HYPE",
            company_name="Hype Inc",
            fiscal_period="2026Q2",
            calendar_quarter="2026Q2",
            as_of_date="2026-08-01",
            overall_summary=OverallSummary(
                composite_tier="S",
                composite_trend="stable",
                badge="🚀【S级】",
                one_liner="Hype",
            ),
            theses=[
                ThesisItem(
                    id="t1",
                    name="Tiny Concept",
                    thesis_key="ai_accelerator",
                    tier="S",  # S Tier
                    trend="stable",
                    tier_history_path="S",
                    core_hypothesis="Hyp",
                    business_metrics=BusinessMetrics(
                        revenue_share_pct=3.0,  # Only 3% share! Should raise error
                        expected_growth_pct=300.0,
                        growth_contribution_pct=9.0,
                    ),
                )
            ],
        )


def test_save_load_and_compare_v2(tmp_path: Path):
    contract_amd = ThesisContract(
        symbol="AMD",
        company_name="超威半导体",
        fiscal_period="2026Q2",
        calendar_quarter="2026Q2",
        as_of_date="2026-08-04",
        overall_summary=OverallSummary(
            composite_tier="S",
            composite_trend="accelerating",
            badge="🚀【S级·断层式爆发】 ⬆️",
            one_liner="Anthropic 2GW 推动 GPU 迈入 S 级，双引擎全面爆发",
        ),
        theses=[
            ThesisItem(
                id="amd_ai_gpu",
                name="GPU AI 加速器",
                thesis_key="ai_accelerator",
                keywords=["gpu", "instinct"],
                tier="S",
                trend="stable",
                tier_history_path="A ➔ A+ ➔ S ➔ S",
                core_hypothesis="打破 CUDA 垄断确立第二供货源",
                business_metrics=BusinessMetrics(
                    revenue_share_pct=28.0,
                    expected_growth_pct=105.0,
                    growth_contribution_pct=29.4,
                ),
                hurdles=[
                    HurdleItem(
                        challenge="客户是否多元？",
                        status="cleared",
                        impact_type="long_term_valuation",
                        resolution_progress="OpenAI ➔ Meta ➔ Anthropic",
                        market_implication="推动评级从 A 升至 S",
                    )
                ],
            )
        ],
        non_thesis_context=["游戏业务处于生命周期第 7 年出清期"],
    )

    contract_nvda = ThesisContract(
        symbol="NVDA",
        company_name="英伟达",
        fiscal_period="FY2027Q2",
        calendar_quarter="2026Q2",
        as_of_date="2026-08-26",
        overall_summary=OverallSummary(
            composite_tier="S",
            composite_trend="stable",
            badge="🚀【S级·全栈霸权】 ➡️",
            one_liner="Vera Rubin 交付与 AWS 大单巩固霸权",
        ),
        theses=[
            ThesisItem(
                id="nvda_compute_gpu",
                name="数据中心 Compute GPU",
                thesis_key="ai_accelerator",
                keywords=["gpu", "blackwell", "rubin"],
                tier="S",
                trend="stable",
                tier_history_path="S ➔ S ➔ S",
                core_hypothesis="全栈机架与软硬件生态锁定全球 AI CapEx",
                business_metrics=BusinessMetrics(
                    revenue_share_pct=78.0,
                    expected_growth_pct=100.0,
                    growth_contribution_pct=78.0,
                ),
                hurdles=[
                    HurdleItem(
                        challenge="存储成本上涨吞噬短期毛利",
                        status="open",
                        impact_type="short_term_volatility",
                        resolution_progress="待 Q1 全面提价修复",
                        market_implication="短期毛利探底引发股价洗盘",
                    )
                ],
            )
        ],
    )

    explicit_data_dir = f"{tmp_path}/"
    save_thesis(contract_amd, data_dir=explicit_data_dir)
    save_thesis(contract_nvda, data_dir=explicit_data_dir)

    loaded = load_thesis("AMD", period="2026Q2", data_dir=explicit_data_dir)
    assert loaded is not None
    assert loaded.symbol == "AMD"
    assert loaded.theses[0].tier == "S"
    assert len(loaded.theses[0].hurdles) == 1
    assert loaded.theses[0].hurdles[0].status == "cleared"

    results = compare_thesis_key("ai_accelerator", data_dir=explicit_data_dir)
    assert len(results) == 2
    symbols = {r["symbol"] for r in results}
    assert symbols == {"AMD", "NVDA"}

    # Verify auto-exported consolidated Markdown report exists
    amd_md = tmp_path / "earnings" / "reports" / "AMD" / "AMD_THESIS.md"
    assert amd_md.exists()
    amd_text = amd_md.read_text(encoding="utf-8")
    assert "🎯 标的投资主线全景研报：超威半导体 (AMD) · 2026Q2" in amd_text
    assert "Hurdles & Rerating Radar" in amd_text
    assert list_symbols(explicit_data_dir)["AMD"] == ["2026Q2"]
    assert export_markdown("AMD", data_dir=explicit_data_dir) == amd_md


def test_out_of_order_save_updates_history_without_replacing_latest_or_markdown(tmp_path: Path):
    current = ThesisContract(
        symbol="AAA", company_name="Example", fiscal_period="2026Q2",
        calendar_quarter="2026Q2", as_of_date="2026-08-10",
        overall_summary=OverallSummary(
            composite_tier="A", badge="A", one_liner="Current thesis",
        ),
        theses=[ThesisItem(
            id="main", name="Main", thesis_key="ai_accelerator", tier="A",
            tier_history_path="A", core_hypothesis="Current",
            business_metrics=BusinessMetrics(
                revenue_share_pct=20, expected_growth_pct=30, growth_contribution_pct=6,
            ),
        )],
    )
    older = current.model_copy(deep=True, update={
        "fiscal_period": "2026Q1", "calendar_quarter": "2026Q1",
        "as_of_date": "2026-05-01",
        "overall_summary": current.overall_summary.model_copy(update={"one_liner": "Older thesis"}),
    })

    save_thesis(current, data_dir=str(tmp_path))
    markdown = tmp_path / "earnings" / "reports" / "AAA" / "AAA_THESIS.md"
    original_markdown = markdown.read_text(encoding="utf-8")
    save_thesis(older, data_dir=str(tmp_path))

    latest = load_thesis("AAA", data_dir=str(tmp_path))
    history = json.loads((tmp_path / "thesis" / "AAA" / "history.json").read_text())
    assert latest is not None and latest.fiscal_period == "2026Q2"
    assert [entry["fiscal_period"] for entry in history] == ["2026Q1", "2026Q2"]
    assert markdown.read_text(encoding="utf-8") == original_markdown


def test_hurdle_trajectories_and_descending_timeline_evidence():
    from data.thesis import HurdleTrajectoryItem, thesis_to_markdown

    contract = ThesisContract(
        symbol="TEST",
        company_name="Test Corp",
        fiscal_period="2026Q2",
        calendar_quarter="2026Q2",
        as_of_date="2026-08-04",
        overall_summary=OverallSummary(
            composite_tier="S",
            badge="🚀【S级】",
            one_liner="Test one liner",
        ),
        hurdle_trajectories=[
            HurdleTrajectoryItem(
                challenge="客户单一性",
                quarterly_progress={
                    "2025Q3": "破冰",
                    "2026Q1": "扩大",
                    "2026Q2": "攻克",
                },
                final_status="cleared",
                market_implication="估值提升",
            )
        ],
        theses=[
            ThesisItem(
                id="t1",
                name="AI 加速器",
                thesis_key="ai_accelerator",
                tier="S",
                tier_history_path="A ➔ S",
                core_hypothesis="Hypothesis",
                business_metrics=BusinessMetrics(
                    revenue_share_pct=30.0,
                    expected_growth_pct=100.0,
                    growth_contribution_pct=30.0,
                ),
                strengthening_evidence=[
                    EvidenceItem(
                        period="2025Q3",
                        as_of_date="2025-11-04",
                        point="早期破冰协议",
                    ),
                    EvidenceItem(
                        period="2026Q2",
                        as_of_date="2026-08-04",
                        point="最新吉瓦级签约",
                    ),
                    EvidenceItem(
                        period="2026Q1",
                        as_of_date="2026-05-05",
                        point="中期大单框架",
                    ),
                ],
            )
        ],
    )

    md = thesis_to_markdown(contract)

    # 1. Hurdle trajectory matrix is at top (before core thesis detail)
    traj_idx = md.find("## 🧭 核心挑战突破轨迹矩阵 (Hurdles Clearance Trajectory)")
    thesis_idx = md.find("## 🧩 核心主线深度解构与演进轨迹")
    assert traj_idx != -1
    assert thesis_idx != -1
    assert traj_idx < thesis_idx

    # Trajectory table contains quarters in chronological order
    assert "| 核心质疑 / 关卡 (Hurdle) | 2025Q3 表现 | 2026Q1 表现 | 2026Q2 表现 (最新) | 最终状态 | 对股价与长期估值定调 |" in md
    assert "🟩 **已攻克**" in md

    # 2. Evidence is ordered chronologically descending (2026Q2 before 2026Q1 before 2025Q3)
    pos_q2 = md.find("【2026Q2 · 2026-08】")
    pos_q1 = md.find("【2026Q1 · 2026-05】")
    pos_q3 = md.find("【2025Q3 · 2025-11】")
    assert pos_q2 != -1 and pos_q1 != -1 and pos_q3 != -1
    assert pos_q2 < pos_q1 < pos_q3


def test_v3_gates_reject_cliche_kill_switch_and_support_draft_lifecycle(tmp_path: Path):
    from data.thesis import (
        ImpliedExpectations,
        KillSwitchItem,
        VariantPerception,
        compute_thesis_diff,
        discard_thesis_draft,
        load_thesis_draft,
        promote_thesis_draft,
    )

    with pytest.raises(ValidationError):
        ThesisContract(
            schema_version="v3",
            symbol="GOOGL",
            company_name="Alphabet Inc.",
            fiscal_period="2026Q3",
            calendar_quarter="2026Q3",
            as_of_date="2026-10-30",
            overall_summary=OverallSummary(composite_tier="A", badge="🔥【A级】", one_liner="Test"),
            theses=[
                ThesisItem(
                    id="cloud",
                    name="Cloud",
                    thesis_key="cloud_capex",
                    tier="A",
                    tier_history_path="A",
                    core_hypothesis="Cloud expands",
                    business_metrics=BusinessMetrics(
                        revenue_share_pct=15.0,
                        expected_growth_pct=35.0,
                        growth_contribution_pct=5.25,
                    ),
                )
            ],
            variant_perception=VariantPerception(
                status="edge",
                consensus_view="Fear",
                first_principles_reality="Strong",
                mismatch_mechanism="Lag",
            ),
            kill_switches=[
                KillSwitchItem(
                    id="ks_cliche",
                    condition="宏观经济下滑和行业竞争加剧",
                    metric="宏观环境",
                    threshold="恶化",
                    action="减仓",
                )
            ],
        )

    base = ThesisContract(
        schema_version="v3",
        symbol="GOOGL",
        company_name="Alphabet Inc.",
        fiscal_period="2026Q2",
        calendar_quarter="2026Q2",
        as_of_date="2026-07-29",
        overall_summary=OverallSummary(composite_tier="A", badge="🔥【A级】", one_liner="Q2"),
        theses=[
            ThesisItem(
                id="cloud",
                name="Cloud",
                thesis_key="cloud_capex",
                tier="A",
                tier_history_path="A",
                core_hypothesis="Cloud expands",
                business_metrics=BusinessMetrics(
                    revenue_share_pct=13.0,
                    expected_growth_pct=31.0,
                    growth_contribution_pct=4.0,
                ),
            )
        ],
        implied_expectations=ImpliedExpectations(
            as_of_quote_time="2026-07-29T20:00:00Z",
            price_usd=172.8,
            ev_usd_b=2040.0,
            implied_5y_rev_cagr_pct=8.4,
            implied_steady_opm_pct=27.5,
            first_principles_cagr_band=(11.5, 14.5),
            first_principles_opm_band=(30.0, 33.5),
            valuation_verdict="undervalued",
            verdict_summary="Undervalued",
        ),
        variant_perception=VariantPerception(
            status="edge",
            consensus_view="Fear",
            first_principles_reality="Strong",
            mismatch_mechanism="Lag",
        ),
        kill_switches=[
            KillSwitchItem(
                id="ks1",
                condition="Cloud YoY 连续 2 季 < 20%",
                metric="Cloud YoY",
                threshold="< 20%",
                action="Reassess",
            )
        ],
    )
    save_thesis(base, data_dir=tmp_path, draft=False)

    draft = base.model_copy(
        deep=True,
        update={
            "fiscal_period": "2026Q3",
            "calendar_quarter": "2026Q3",
            "as_of_date": "2026-10-30",
            "status": "draft",
            "overall_summary": base.overall_summary.model_copy(
                update={"composite_tier": "S", "one_liner": "Q3 draft"}
            ),
        },
    )
    draft.theses[0].business_metrics.revenue_share_pct = 20.0
    draft.implied_expectations.implied_5y_rev_cagr_pct = 9.1

    save_thesis(draft, data_dir=tmp_path, draft=True)
    assert load_thesis("GOOGL", data_dir=tmp_path).fiscal_period == "2026Q2"
    loaded_draft = load_thesis_draft("GOOGL", data_dir=tmp_path)
    assert loaded_draft is not None and loaded_draft.status == "draft"

    diff = compute_thesis_diff(load_thesis("GOOGL", data_dir=tmp_path), loaded_draft)
    assert diff["tier_changed"] is True
    assert diff["implied_cagr_delta_pct"] == pytest.approx(0.7, abs=1e-6)

    promote_thesis_draft("GOOGL", data_dir=tmp_path)
    assert load_thesis_draft("GOOGL", data_dir=tmp_path) is None
    assert load_thesis("GOOGL", data_dir=tmp_path).fiscal_period == "2026Q3"

    save_thesis(draft, data_dir=tmp_path, draft=True)
    assert discard_thesis_draft("GOOGL", data_dir=tmp_path) is True
    assert discard_thesis_draft("GOOGL", data_dir=tmp_path) is False


def test_needs_review_never_publishes_and_invalid_no_edge_draft_cannot_promote(tmp_path: Path):
    from data.thesis import VariantPerception, promote_thesis_draft

    no_edge_draft = ThesisContract(
        schema_version="v3",
        symbol="GOOGL",
        company_name="Alphabet Inc.",
        fiscal_period="2026Q3",
        calendar_quarter="2026Q3",
        as_of_date="2026-10-30",
        status="needs_review",
        overall_summary=OverallSummary(composite_tier="B", badge="⚖️【B级】", one_liner="No edge"),
        theses=[
            ThesisItem(
                id="search",
                name="Search",
                thesis_key="agentic_ai",
                tier="B",
                tier_history_path="B",
                core_hypothesis="Stable",
                business_metrics=BusinessMetrics(
                    revenue_share_pct=70.0,
                    expected_growth_pct=12.0,
                    growth_contribution_pct=8.4,
                ),
            )
        ],
        variant_perception=VariantPerception(
            status="no_edge",
            consensus_view="Fairly priced",
            first_principles_reality="Matches consensus",
        ),
        kill_switches=[],
    )
    out = save_thesis(no_edge_draft, data_dir=tmp_path)
    assert out.name == "draft.json"
    assert load_thesis("GOOGL", data_dir=tmp_path) is None

    with pytest.raises(ValidationError):
        promote_thesis_draft("GOOGL", data_dir=tmp_path)


def test_v3_peer_benchmarks_and_fair_price_round_trip(tmp_path: Path):
    from data.thesis import (
        ImpliedExpectations,
        KillSwitchItem,
        PeerBenchmarkGroup,
        PeerBenchmarkRow,
        VariantPerception,
        thesis_to_markdown,
    )

    contract = ThesisContract(
        schema_version="v3",
        symbol="GOOGL",
        company_name="Alphabet Inc.",
        fiscal_period="2026Q3",
        calendar_quarter="2026Q3",
        as_of_date="2026-10-28",
        overall_summary=OverallSummary(composite_tier="A", badge="⚖️【A级】", one_liner="Cloud booming"),
        theses=[
            ThesisItem(
                id="cloud",
                name="Google Cloud",
                thesis_key="ai_cloud_infrastructure",
                tier="S",
                tier_history_path="A -> S",
                core_hypothesis="Cloud gains share",
                business_metrics=BusinessMetrics(
                    revenue_share_pct=24.1,
                    expected_growth_pct=102.6,
                    growth_contribution_pct=15.2,
                ),
            )
        ],
        implied_expectations=ImpliedExpectations(
            as_of_quote_time="2026-12-18T21:00:02Z",
            price_usd=282.49,
            ev_usd_b=3376.19,
            implied_5y_rev_cagr_pct=20.98,
            implied_steady_opm_pct=35.2,
            first_principles_cagr_band=(16.0, 22.0),
            first_principles_opm_band=(31.0, 36.0),
            fair_price_band_usd=(219.0, 325.0),
            fair_ev_band_usd_b=(2590.0, 3900.0),
            valuation_verdict="stretched",
            terminal_roic_pct=22.0,
            verdict_summary="Stretched near upper fair band",
        ),
        variant_perception=VariantPerception(
            status="no_edge",
            consensus_view="CapEx fear",
            first_principles_reality="Strong Cloud offsets Search deceleration",
        ),
        kill_switches=[
            KillSwitchItem(
                id="ks1",
                condition="Cloud OPM < 28%",
                metric="Cloud OPM",
                threshold="< 28%",
                action="Downgrade tier",
            )
        ],
        peer_benchmarks=[
            PeerBenchmarkGroup(
                id="cloud-peers",
                segment_name="云计算与 AI 基建",
                linked_thesis_id="cloud",
                relative_position="leading",
                metric_columns=["云营收增速 YoY", "云 OPM"],
                rows=[
                    PeerBenchmarkRow(
                        symbol="GOOGL",
                        company_name="Alphabet",
                        is_subject=True,
                        fiscal_period="2026Q3",
                        metrics={"云营收增速 YoY": "+102.6%", "云 OPM": "36.2%"},
                        highlight_note="全栈 TPU 拉高增速与利润率",
                    ),
                    PeerBenchmarkRow(
                        symbol="MSFT",
                        company_name="Microsoft",
                        is_subject=False,
                        fiscal_period="FY27Q1",
                        metrics={"云营收增速 YoY": "+33.0%", "云 OPM": "42.0%"},
                    ),
                ],
                takeaway="Google Cloud 增速显著领跑同业。",
            )
        ],
    )

    save_thesis(contract, data_dir=tmp_path)
    loaded = load_thesis("GOOGL", period="2026Q3", data_dir=tmp_path)
    assert loaded is not None
    assert loaded.implied_expectations is not None
    assert loaded.implied_expectations.fair_price_band_usd == (219.0, 325.0)
    assert loaded.implied_expectations.valuation_verdict == "stretched"
    assert len(loaded.peer_benchmarks) == 1
    assert loaded.peer_benchmarks[0].rows[0].is_subject is True

    md = thesis_to_markdown(loaded)
    assert "第一性原理隐含公允价区间" in md
    assert "行业分部同业对标" in md
    assert "MSFT" in md


def test_v3_peer_and_valuation_validation_and_md_escaping():
    from data.thesis import (
        ImpliedExpectations,
        KillSwitchItem,
        PeerBenchmarkGroup,
        PeerBenchmarkRow,
        VariantPerception,
        thesis_to_markdown,
    )

    with pytest.raises(ValidationError):
        ImpliedExpectations(
            as_of_quote_time="2026-12-18T21:00:00Z",
            price_usd=100.0,
            ev_usd_b=500.0,
            implied_5y_rev_cagr_pct=15.0,
            implied_steady_opm_pct=25.0,
            first_principles_cagr_band=(10.0, 15.0),
            first_principles_opm_band=(20.0, 25.0),
            fair_price_band_usd=(325.0, 219.0),
            verdict_summary="Reversed bounds",
        )

    with pytest.raises(ValidationError):
        ImpliedExpectations(
            as_of_quote_time="2026-12-18T21:00:00Z",
            price_usd=100.0,
            ev_usd_b=500.0,
            implied_5y_rev_cagr_pct=float("nan"),
            implied_steady_opm_pct=25.0,
            first_principles_cagr_band=(10.0, 15.0),
            first_principles_opm_band=(20.0, 25.0),
            verdict_summary="NaN",
        )

    with pytest.raises(ValidationError):
        PeerBenchmarkGroup(
            id="g1",
            segment_name="Cloud",
            metric_columns=["增速", "增速"],
            rows=[PeerBenchmarkRow(symbol="GOOGL")],
            takeaway="Duplicate col",
        )

    contract = ThesisContract(
        schema_version="v3",
        symbol="GOOGL",
        company_name="Alphabet Inc.",
        fiscal_period="2026Q3",
        calendar_quarter="2026Q3",
        as_of_date="2026-12-21",
        overall_summary=OverallSummary(composite_tier="A", badge="A", one_liner="Ok"),
        theses=[
            ThesisItem(
                id="cloud", name="Cloud", thesis_key="cloud", tier="A",
                tier_history_path="A", core_hypothesis="H",
                business_metrics=BusinessMetrics(revenue_share_pct=24.0, expected_growth_pct=50.0, growth_contribution_pct=12.0),
            )
        ],
        variant_perception=VariantPerception(status="no_edge", consensus_view="c", first_principles_reality="r"),
        kill_switches=[KillSwitchItem(id="k1", condition="c", metric="m", threshold="< 10%", action="a")],
        peer_benchmarks=[
            PeerBenchmarkGroup(
                id="cloud",
                segment_name="云计算",
                metric_columns=["增速 | OPM"],
                rows=[
                    PeerBenchmarkRow(
                        symbol="GOOGL",
                        is_subject=True,
                        fiscal_period="2026Q3",
                        metrics={"增速 | OPM": "+102% | 36%"},
                        highlight_note="第一行\n第二行 | 说明",
                    )
                ],
                takeaway="领跑同业",
                source_note="SEC 10-Q 2026Q3 口径",
            )
        ],
    )
    md = thesis_to_markdown(contract)
    assert "增速 \\| OPM" in md
    assert "+102% \\| 36%" in md
    assert "第一行 第二行 \\| 说明" in md
    assert "SEC 10-Q 2026Q3 口径" in md

    # Legacy persisted v3 JSON without valuation_verdict still deserializes via model_validate (read compatibility),
    # while write/validate gates reject missing valuation_verdict.
    legacy_contract = ThesisContract(
        schema_version="v3",
        symbol="AMZN",
        company_name="Amazon.com, Inc.",
        fiscal_period="FY2026Q3",
        calendar_quarter="2026Q3",
        as_of_date="2026-12-22",
        overall_summary=OverallSummary(composite_tier="A", badge="A", one_liner="Ok"),
        theses=[
            ThesisItem(
                id="aws", name="AWS", thesis_key="cloud_capex", tier="A",
                tier_history_path="A", core_hypothesis="H",
                business_metrics=BusinessMetrics(revenue_share_pct=22.0, expected_growth_pct=39.0, growth_contribution_pct=8.5),
            )
        ],
        implied_expectations=ImpliedExpectations(
            as_of_quote_time="2026-12-21T00:00:00-05:00",
            price_usd=269.62,
            ev_usd_b=3040.54,
            implied_5y_rev_cagr_pct=29.97,
            implied_steady_opm_pct=25.05,
            first_principles_cagr_band=(14.5, 18.5),
            first_principles_opm_band=(19.0, 23.0),
            valuation_verdict=None,
            verdict_summary="Overvalued",
        ),
        variant_perception=VariantPerception(status="no_edge", consensus_view="c", first_principles_reality="r"),
        kill_switches=[KillSwitchItem(id="k1", condition="c", metric="m", threshold="< 10%", action="a")],
    )
    from data.thesis import save_thesis

    with pytest.raises(ValueError, match="valuation_verdict"):
        save_thesis(legacy_contract, data_dir=Path("/tmp"), draft=True)


def test_thesis_cli_formats_multiple_validation_errors(tmp_path: Path):
    import subprocess
    import sys

    bad_json = tmp_path / "bad_thesis.json"
    bad_json.write_text('{"schema_version": "v3", "theses": []}', encoding="utf-8")
    proc = subprocess.run(
        [sys.executable, "data/thesis.py", "validate", str(bad_json)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 1
    assert "- symbol:" in proc.stderr
    assert "- theses:" in proc.stderr


def test_thesis_skill_canonical_v3_and_logic_chain_templates_validate():
    import re
    from data.logic_chain import LogicChainContract
    from data.thesis import ThesisContract, _assert_v3_write_gates

    skill_md = Path(".agents/skills/thesis/SKILL.md").read_text(encoding="utf-8")
    blocks = re.findall(r"```json\s*\n(.*?)\n```", skill_md, flags=re.DOTALL)
    assert len(blocks) >= 2
    thesis_template = ThesisContract.model_validate_json(blocks[0])
    _assert_v3_write_gates(thesis_template)
    chain_template = LogicChainContract.model_validate_json(blocks[1])
    assert thesis_template.symbol == chain_template.symbol
