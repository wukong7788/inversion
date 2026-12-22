#!/usr/bin/env python3
"""Seed a complete, gate-verified GOOGL (and peer NVDA) research graph dataset.

Populates:
1. Earnings transcripts + SHA256 provenance + source-linked summaries (earnings_context)
2. Earnings Markdown report + earnings-facts/v1 SEC reconciliation payload
3. Analyst Big Tech v2 peer report covering GOOGL, MSFT, AMZN, NVDA
4. Narrative/v1 snapshot (Agy Gemini 4 Hydrogen web search + 8-K/13F, isolated from Stage 0-1)
5. Published 2026Q2 thesis-contract/v3 + logic-chain/v1 + exported GOOGL_THESIS.md
6. Auto-cascaded 2026Q3 draft thesis (draft.json) + draft logic chain for review/promotion in /graph
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sys

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from data.logic_chain import (
    EvidenceRef,
    LogicChainContract,
    LogicEdge,
    LogicNode,
    PostMortemItem,
    save_logic_chain,
)
from data.narrative import (
    LeadingSignalReading,
    NarrativeCollector,
    NarrativeContract,
    NarrativeEvent,
    NarrativePoint,
    save_narrative,
)
from data.reverse_expectations import compute_implied_expectations
from data.thesis import (
    BusinessMetrics,
    EvidenceItem,
    HurdleItem,
    HurdleTrajectoryItem,
    ImpliedExpectations,
    KillSwitchItem,
    OverallSummary,
    RedTeamSummary,
    ThesisContract,
    ThesisItem,
    ThesisLineage,
    VariantPerception,
    save_thesis,
    tier_to_badge,
)

DEFAULT_FIXTURE_DIR = PROJECT_ROOT / "tests" / "fixtures" / "omdo"


def _sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def seed_googl_workspace(data_dir: Path, fixture_dir: Path = DEFAULT_FIXTURE_DIR) -> dict[str, str]:
    data_dir = data_dir.expanduser().resolve()
    data_dir.mkdir(parents=True, exist_ok=True)

    # 1. Transcript + .source.json + summary (earnings_context)
    transcript_dir = data_dir / "earnings" / "transcripts" / "GOOGL"
    transcript_dir.mkdir(parents=True, exist_ok=True)
    transcript_path = transcript_dir / "GOOGL_2026Q3.md"

    quote_ai_search = (
        "AI Overviews now reach over 1.5 billion monthly users globally, and monetization rates "
        "on commercial queries with AI Overviews are now comparable to traditional Search results."
    )
    quote_cloud_opm = (
        "Google Cloud revenue grew 35% year-over-year to $13.6 billion in Q3, with operating "
        "margin expanding to 20.7% driven by enterprise AI infrastructure and Vertex AI adoption."
    )
    quote_tpu_capex = (
        "More than 65% of our Q3 technical infrastructure CapEx went to servers and custom TPU "
        "deployments, which lowered internal Gemini inference unit costs by over 55% year-over-year."
    )
    transcript_body = "\n\n".join(
        [
            "# Alphabet Inc. (GOOGL) 2026Q3 Earnings Call Transcript Excerpt",
            "## Prepared Remarks — CEO & CFO",
            quote_ai_search,
            quote_cloud_opm,
            quote_tpu_capex,
        ]
    ) + "\n"
    transcript_path.write_text(transcript_body, encoding="utf-8")
    transcript_sha = _sha256_file(transcript_path)

    transcript_meta = {
        "symbol": "GOOGL",
        "fiscal_period": "2026Q3",
        "source_url": "https://abc.xyz/investor/events/q3-2026-earnings-call",
        "capture_method": "http_trafilatura",
        "captured_at_utc": "2026-10-29T22:15:00Z",
        "sha256": transcript_sha,
    }
    transcript_path.with_suffix(".source.json").write_text(
        json.dumps(transcript_meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    summary_dir = data_dir / "earnings" / "summaries" / "GOOGL"
    summary_dir.mkdir(parents=True, exist_ok=True)
    summary_path = summary_dir / "GOOGL_2026Q3.json"
    summary_payload = {
        "symbol": "GOOGL",
        "fiscal_period": "2026Q3",
        "source_kind": "transcript",
        "source_path": "earnings/transcripts/GOOGL/GOOGL_2026Q3.md",
        "source_sha256": transcript_sha,
        "claims": [
            {
                "id": "googl-2026q3-search-aio",
                "locator": "Prepared Remarks #1",
                "summary": "AI Overviews 商业查询变现率已追平传统搜索，缓解流量分流与广告单价下沉担忧",
                "quote": quote_ai_search,
            },
            {
                "id": "googl-2026q3-cloud-opm",
                "locator": "Prepared Remarks #2",
                "summary": "Google Cloud 单季增速 35% 且 OPM 扩至 20.7%，规模效应开始对冲高 CapEx 折旧",
                "quote": quote_cloud_opm,
            },
            {
                "id": "googl-2026q3-tpu-cost",
                "locator": "Prepared Remarks #3",
                "summary": "自研 TPU 集群使 Gemini 单位推理成本同比降逾 55%，支撑内部搜索与云端双线毛利",
                "quote": quote_tpu_capex,
            },
        ],
    }
    summary_path.write_text(json.dumps(summary_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # 2. Single-quarter Earnings Report + earnings-facts/v1
    report_dir = data_dir / "earnings" / "reports" / "GOOGL"
    report_dir.mkdir(parents=True, exist_ok=True)
    earnings_report_path = report_dir / "GOOGL_2026Q3.md"
    rev_excerpt = "| GAAP 总营收 (Revenue) | \\$102.34 B | \\$88.27 B | +15.9% |"
    gp_excerpt = "| GAAP 毛利 (Gross Profit) | \\$60.59 B | \\$51.95 B | +16.6% |"
    op_excerpt = "| GAAP 营业利润 (Operating Income) | \\$33.16 B | \\$28.52 B | +16.3% |"
    earnings_md = f"""# 谷歌母公司 (GOOGL) 2026Q3 业绩与指引分析报告

**会议日期**：2026-10-29  
**来源边界**：SEC 10-Q 权威实际值 + [电话会原文](https://abc.xyz/investor/events/q3-2026-earnings-call)

## 重大五星事件全景速览
- 🚀【五星·突破】Google Cloud 营收同比增速加速至 +35%（\\$13.6 B），营业利润率跃升至 20.7%，开始以经营杠杆吸收算力 CapEx 折旧压力。

## 实际业绩对前次指引与财务表现
| 核心指标 (GAAP) | 2026Q3 实际 | 2025Q3 同期 | 同比变化 |
| :--- | :---: | :---: | :---: |
{rev_excerpt}
{gp_excerpt}
{op_excerpt}

## 正面信息与亮点
1. **Cloud AI 盈利拐点确立**：企业级 Vertex AI 与自研 TPU 集群驱动 Cloud OPM 突破 20%。
2. **Search AI 商业化持平**：AI Overviews 在 15 亿月活下实现与传统搜索相当的商业化变现率。
3. **TPU 自研成本护城河**：单位推理成本同比下降逾 55%，显著优于纯外购 GPU 云厂商的边际成本曲线。

## 负面信息与潜在风险
1. **CapEx 折旧滞后压力**：服务器与数据中心资本开支持续高企，未来 4–8 季折旧摊销将考验集团毛利率。
2. **DOJ 反垄断救济不确定性**：浏览器/默认分发协议仍存在司法不确定性，短期压制估值倍数扩张。

## 修订历史
| 修订时间（ISO 8601，含时区） | 负责模型 | 标识来源 | 修订内容与核验 |
| :--- | :--- | :--- | :--- |
| 2026-10-30T09:00:00+08:00 | Gemini 4 Hydrogen | 系统自动流水线 | 依据 10-Q 与电话会原文生成并完成 SEC 对账 |
"""
    earnings_report_path.write_text(earnings_md, encoding="utf-8")
    earnings_hash = _sha256_file(earnings_report_path)

    ev_dir = data_dir / "earnings" / "evidence" / "GOOGL_2026Q3"
    ev_dir.mkdir(parents=True, exist_ok=True)
    facts_path = ev_dir / "financial-facts.json"
    facts_payload = {
        "schema_version": "earnings-facts/v1",
        "symbol": "GOOGL",
        "fiscal_period": "2026Q3",
        "period_end": "2026-09-30",
        "scope": "quarter",
        "accession_number": "0001652044-26-000079",
        "claims": [
            {
                "metric": "revenue",
                "basis": "GAAP",
                "value": "102.34",
                "unit": "USD_B",
                "report_excerpt": rev_excerpt,
            },
            {
                "metric": "revenue_yoy_pct",
                "basis": "GAAP",
                "value": "15.9",
                "unit": "PCT",
                "report_excerpt": rev_excerpt,
            },
            {
                "metric": "gross_profit",
                "basis": "GAAP",
                "value": "60.59",
                "unit": "USD_B",
                "report_excerpt": gp_excerpt,
            },
            {
                "metric": "operating_income",
                "basis": "GAAP",
                "value": "33.16",
                "unit": "USD_B",
                "report_excerpt": op_excerpt,
            },
        ],
    }
    facts_path.write_text(json.dumps(facts_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # 3. Analyst Big Tech v2 peer benchmark report
    analyst_dir = data_dir / "earnings" / "reports" / "analyst"
    analyst_dir.mkdir(parents=True, exist_ok=True)
    analyst_path = analyst_dir / "BIGTECH_V2_CLOUD_AI_2026Q3.md"
    analyst_md = """---
symbols: [GOOGL, MSFT, AMZN, NVDA]
---
# 🚀 Big Tech v2：云与 AI 资本开支回报横向对决 (2026Q3)

**基准时间**：2026-10-30  
**分析标的**：**GOOGL**、**MSFT**、**AMZN**、**NVDA**  
**framework_version**：`bigtech/v2`

## 核心业务重点摘要 (Executive Summary)
- **GOOGL 在四大云厂中具备最低隐含期望与最强自研硅基杠杆**：21.4x TTM P/E 计入了“Search AI 被颠覆 + 高 CapEx 侵蚀 FCF”的悲观折价，但 Q3 Cloud 35% 增速与 20.7% OPM 证明 TPU 全栈正在兑现成本剪刀差。
- **同业取舍**：MSFT/AMZN 云规模更大但对第三方加速器依赖度更高；GOOGL 的风险集中于 DOJ 救济窗口与搜索商业化防守，一旦 Cloud 贡献率持续爬坡，估值修复弹性显著。
"""
    analyst_path.write_text(analyst_md, encoding="utf-8")
    analyst_hash = _sha256_file(analyst_path)

    # 4. Narrative/v1 (Agy Gemini 4 Hydrogen web search + 8-K/13F)
    narrative_contract = NarrativeContract(
        symbol="GOOGL",
        as_of_date="2026-10-30",
        collector=NarrativeCollector(
            engine="agy",
            model="gemini-4-hydrogen",
            sources=["agy_web_search", "omdo_8k", "omdo_13f"],
        ),
        dominant_bull_narratives=[
            NarrativePoint(
                headline="Google Cloud 利润率突破 20% 成为第二增长极",
                summary="卖方与买方讨论聚焦 Cloud 35% 加速及 Vertex AI 订单积压，认为 TPU v6 集群显著拉低推理成本。",
                heat="rising",
                source_url="https://abc.xyz/investor/",
                published_at="2026-10-30",
            ),
            NarrativePoint(
                headline="AI Overviews 商业化持平缓解搜索见顶担忧",
                summary="管理层披露 AI 摘要查询变现率追平传统蓝链搜索，短期安抚广告业务担忧。",
                heat="steady",
                source_url="https://abc.xyz/investor/",
                published_at="2026-10-29",
            ),
        ],
        dominant_bear_narratives=[
            NarrativePoint(
                headline="巨额 AI CapEx 将在 2027 年推高折旧吞噬 FCF",
                summary="市场空头认为年化 CapEx 飙升将压缩自由现金流转化率，且生成式 AI 对长尾搜索流量的长期分流未结束。",
                heat="rising",
                source_url="https://www.sec.gov/edgar/browse/?CIK=0001652044",
                published_at="2026-10-28",
            ),
            NarrativePoint(
                headline="DOJ 搜索默认分发救济方案压制估值中枢",
                summary="反垄断救济措施裁决悬而未决，导致 GOOGL 相对大型科技同业长期存在 4-6x PE 折价。",
                heat="steady",
                source_url="https://www.justice.gov/atr",
                published_at="2026-10-22",
            ),
        ],
        recent_events=[
            NarrativeEvent(
                date="2026-10-29",
                kind="8k",
                title="Form 8-K Item 2.02: 2026Q3 营收 $102.34B (+15.9% YoY)，Cloud OPM 升至 20.7%",
                impact="positive",
                source_url="https://www.sec.gov/Archives/edgar/data/1652044/000165204426000079",
            ),
            NarrativeEvent(
                date="2026-10-18",
                kind="news",
                title="公开新闻检索：多头部大模型实验室评估租赁 TPU Trillium 算力集群",
                impact="positive",
                source_url="https://cloud.google.com/tpu",
            ),
            NarrativeEvent(
                date="2026-09-25",
                kind="regulatory",
                title="DOJ 救济方案听证排期与 Chrome/默认分发争议持续发酵",
                impact="negative",
                source_url="https://www.justice.gov/atr",
            ),
            NarrativeEvent(
                date="2026-08-14",
                kind="13f",
                title="OMDO 13F 汇总：机构前 20 大持仓对 GOOGL Q2 净增持 +1.8%，对冲 AI 估值折价",
                impact="positive",
                source_url="https://www.sec.gov/edgar/searchedgar/13f",
            ),
        ],
        leading_signal_readings=[
            LeadingSignalReading(
                signal_id="sig_cloud_backlog",
                label="GCP 积压订单与 AI 客户增速",
                reading="Cloud +35% YoY / OPM 20.7%",
                status="bullish",
                source="SEC 10-Q & 电话会原文",
                observed_at="2026-10-29",
            ),
            LeadingSignalReading(
                signal_id="sig_capex_intensity",
                label="季度 CapEx / 营收强度比",
                reading="15.8%（高位但经营现金流覆盖）",
                status="warning",
                source="SEC 10-Q 现金流量表",
                observed_at="2026-10-29",
            ),
            LeadingSignalReading(
                signal_id="sig_doj_remedy",
                label="DOJ 分发救济司法节点",
                reading="进入救济意见提交期，无强制立即剥离令",
                status="warning",
                source="公开新闻检索",
                observed_at="2026-10-25",
            ),
        ],
    )
    save_narrative(narrative_contract, data_dir=data_dir)
    narrative_hash = narrative_contract.content_sha256

    # Deterministic Stage 0 Implied Bar using GOOGL Q3 fixture inputs
    rev_res = compute_implied_expectations(
        symbol="GOOGL",
        price_usd=191.5,
        market_cap_usd=2_320_000_000_000.0,
        enterprise_value_usd=2_245_000_000_000.0,
        revenue_ttm_usd=385_400_000_000.0,
        operating_income_ttm_usd=124_800_000_000.0,
        capex_ttm_usd=54_000_000_000.0,
        historical_rev_yoy_pct=15.9,
        as_of_quote_time="2026-10-30T20:00:00Z",
        wacc_pct=8.5,
        terminal_growth_pct=3.5,
    )

    # 5. Published 2026Q2 baseline Thesis + Logic Chain
    hurdles_q2 = [
        HurdleTrajectoryItem(
            challenge="Search AI 防颠覆：AI Overviews 是否稀释搜索广告商业化与份额？",
            quarterly_progress={
                "2025Q3": "🟧 AI摘要初期引发变现率担忧",
                "2025Q4": "🟨 商业化测试覆盖主要英文市场",
                "2026Q1": "🟨 搜索营收稳健但流量口径分歧",
                "2026Q2": "🟨 AI Overviews 变现率接近传统搜索",
            },
            final_status="in_progress",
            market_implication="决定搜索现金牛是否维持 >10% 复合增长锚点",
        ),
        HurdleTrajectoryItem(
            challenge="Cloud 高 CapEx 剪刀差：GCP 利润率能否跑赢服务器折旧潮？",
            quarterly_progress={
                "2025Q3": "🟧 市场担忧 CapEx 飙升压垮 FCF",
                "2025Q4": "🟨 Cloud OPM 站稳 17.5%",
                "2026Q1": "🟨 Vertex AI 企业合同放量",
                "2026Q2": "🟩 Cloud OPM 达 19.1%，验证经营杠杆",
            },
            final_status="cleared",
            market_implication="推动 Cloud 从 B 级估值逻辑迈向 A 级利润支柱",
        ),
        HurdleTrajectoryItem(
            challenge="TPU 自研护城河：自研芯片能否显著拉开与纯 GPU 云的成本差？",
            quarterly_progress={
                "2025Q3": "🟨 内部 Gemini 迁移至 TPU v5p",
                "2025Q4": "🟨 单位推理成本持续下探",
                "2026Q1": "🟩 Trillium 部署规模放量",
                "2026Q2": "🟩 推理成本降幅超预期，外部模型试用增加",
            },
            final_status="cleared",
            market_implication="构建 Big Tech 中少有的全栈自研算力成本护城河",
        ),
        HurdleTrajectoryItem(
            challenge="DOJ 反垄断救济：是否触发默认分发协议重创或强制剥离？",
            quarterly_progress={
                "2025Q3": "🟧 垄断裁决引发估值折价",
                "2025Q4": "🟧 救济听证方案不确定性高",
                "2026Q1": "🟨 提出非剥离替代性竞价方案",
                "2026Q2": "🟨 等待救济终裁，折价仍未完全修复",
            },
            final_status="in_progress",
            market_implication="短期制约 P/E 修复，需绑定 8-K 与司法时间表跟踪",
        ),
    ]

    q2_thesis = ThesisContract(
        schema_version="v3",
        symbol="GOOGL",
        company_name="Alphabet Inc.",
        fiscal_period="2026Q2",
        calendar_quarter="2026Q2",
        as_of_date="2026-07-29",
        status="published",
        source_report="earnings/reports/GOOGL/GOOGL_2026Q2.md",
        overall_summary=OverallSummary(
            composite_tier="A",
            composite_trend="stable",
            badge=tier_to_badge("A", "stable"),
            one_liner="Cloud OPM 抬升与 TPU 成本剪刀差逐步兑现，但市场仍以搜索 AI 与反垄断折价定价",
            key_metrics_snapshot={
                "revenue": "$96.42B (+13.8% YoY)",
                "operating_margin": "32.0%",
                "cloud_growth": "+31% YoY",
            },
        ),
        hurdle_trajectories=hurdles_q2,
        theses=[
            ThesisItem(
                id="googl_cloud_ai",
                name="Google Cloud AI 基础设施与利润率扩张",
                thesis_key="cloud_capex",
                keywords=["cloud", "gcp", "vertex", "capex"],
                tier="A",
                trend="accelerating",
                tier_history_path="B (2025Q3) ➔ B+ (2025Q4) ➔ A (2026Q1) ➔ A (2026Q2)",
                core_hypothesis="Vertex AI 与企业算力上量带来高毛利经营杠杆，使 Cloud OPM 扩张速度高于数据中心折旧爬坡",
                business_metrics=BusinessMetrics(
                    revenue_share_pct=13.0,
                    expected_growth_pct=31.0,
                    growth_contribution_pct=4.0,
                ),
                hurdles=[
                    HurdleItem(
                        challenge="高 CapEx 折旧反噬云业务经营利润率",
                        status="cleared",
                        impact_type="long_term_valuation",
                        resolution_progress="2026Q2 Cloud OPM 达 19.1%，验证经营杠杆",
                        market_implication="消除“烧钱换规模”质疑",
                    )
                ],
                strengthening_evidence=[
                    EvidenceItem(
                        period="2026Q2",
                        as_of_date="2026-07-29",
                        point="Cloud 增速保持 31%，营业利润率环比继续抬升",
                        metrics="OPM 19.1%",
                        significance="high",
                    )
                ],
                weakening_evidence=[],
                next_catalysts_to_watch=[
                    "2026Q3 Google Cloud OPM 能否正式站上 20% 整数关口",
                    "AI Overviews 商业查询变现率是否实现与传统搜索持平",
                ],
            ),
            ThesisItem(
                id="googl_custom_tpu",
                name="TPU 全栈自研硅基与 Agentic AI 成本护城河",
                thesis_key="custom_silicon",
                keywords=["tpu", "gemini", "agentic_ai"],
                tier="A",
                trend="stable",
                tier_history_path="B (2025Q4) ➔ A (2026Q1) ➔ A (2026Q2)",
                core_hypothesis="自研 TPU 绕过外购 GPU 溢价税，同时压低搜索 AI 摘要与 Cloud 外部租赁的推理成本",
                business_metrics=BusinessMetrics(
                    revenue_share_pct=14.0,
                    expected_growth_pct=28.0,
                    growth_contribution_pct=3.9,
                ),
                hurdles=[],
                strengthening_evidence=[
                    EvidenceItem(
                        period="2026Q2",
                        as_of_date="2026-07-29",
                        point="Trillium TPU 大规模部署支持 Gemini 推理降本",
                        significance="high",
                    )
                ],
                weakening_evidence=[],
                next_catalysts_to_watch=["头部外部 AI 实验室对 TPU 的商业采购披露"],
            ),
            ThesisItem(
                id="googl_search_youtube",
                name="Search & YouTube 商业化现金牛基石",
                thesis_key="agentic_ai",
                keywords=["search", "youtube", "ads"],
                tier="B",
                trend="stable",
                tier_history_path="B (2025Q3) ➔ B (2026Q2)",
                core_hypothesis="AI Overviews 扩大查询复杂度且维持商业变现率，稳住 11%–13% 现金流底座",
                business_metrics=BusinessMetrics(
                    revenue_share_pct=72.0,
                    expected_growth_pct=12.0,
                    growth_contribution_pct=8.6,
                ),
                hurdles=[],
                strengthening_evidence=[],
                weakening_evidence=[],
                next_catalysts_to_watch=["Search 增速维持双位数且不出现商业查询份额滑坡"],
            ),
        ],
        non_thesis_context=[
            "Waymo 自动驾驶与 Other Bets 营收占比 <1%，属于高波动期权资产，已按防忽悠红线从主线能级中剥离",
        ],
        implied_expectations=ImpliedExpectations(
            as_of_quote_time="2026-07-29T20:00:00Z",
            price_usd=172.8,
            ev_usd_b=2040.0,
            implied_5y_rev_cagr_pct=8.4,
            implied_steady_opm_pct=27.5,
            historical_rev_yoy_pct=13.8,
            historical_opm_pct=32.0,
            first_principles_cagr_band=(11.5, 14.5),
            first_principles_opm_band=(30.0, 33.5),
            valuation_verdict="undervalued",
            verdict_summary="现价仅隐含 8.4% 5Y CAGR 与 27.5% OPM，显著低于 13.8% 历史增速与第一性原理下限",
        ),
        variant_perception=VariantPerception(
            status="edge",
            consensus_view="市场担忧 AI 搜索吞噬广告单价及 DOJ 反垄断分拆，给予显著估值折价",
            first_principles_reality="Cloud OPM 升至 19.1% 且自研 TPU 压低推理成本，搜索商业化保持双位数韧性",
            mismatch_mechanism="传统搜索与新兴 Cloud 的利润结构重塑被反垄断尾部叙事掩盖",
        ),
        kill_switches=[
            KillSwitchItem(
                id="ks_search_decel",
                condition="Search & Other 营收连续 2 个季度 YoY < 6% 且商业查询份额下滑",
                metric="Search YoY 增速",
                threshold="< 6.0% (连续2季)",
                current_reading="+12.2% YoY",
                status="safe",
                target_node_id="n_prem_search",
                action="触发 Search 护城河证伪复盘并降级综合评级至 B/C",
                red_team_model="gemini-4-neon",
            ),
            KillSwitchItem(
                id="ks_capex_drag",
                condition="集团折旧扩张导致季度 GAAP OPM 跌破 28.0% 且 Cloud 增速 < 22%",
                metric="集团 OPM / Cloud 增速",
                threshold="OPM < 28.0% & Cloud < 22%",
                current_reading="OPM 32.0% / Cloud +31%",
                status="safe",
                target_node_id="n_lag_opm",
                action="重估 CapEx ROI，下调估值倍数假设",
                red_team_model="gemini-4-neon",
            ),
        ],
        red_team_summary=RedTeamSummary(
            isolated_context=True,
            runner_mode="agy_dual_subagent",
            model="gemini-4-neon",
            horizon_months=24,
            fatal_scenario="24个月后生成式问答引擎分流 20% 高意图书签与商业查询，同时高额 TPU/服务器折旧在 Cloud 放缓期反噬利润率",
            top_attacks=[
                "CapEx 资本开支的折旧滞后 6-8 个季度才充分体现在 COGS 中",
                "DOJ 若强制取消浏览器默认预装，获客成本 TAC 将阶段性跳升",
            ],
            reviewed_at_utc="2026-07-30T01:00:00Z",
        ),
        logic_chain_ref="research/logic_chains/GOOGL/latest.json",
        lineage=ThesisLineage(
            earnings_period="2026Q2",
            analyst_report_id="BIGTECH_V2_CLOUD_AI_2026Q3.md",
            price_anchor_usd=172.8,
            compiled_at_utc="2026-07-30T02:00:00Z",
            compiler_mode="dual_subagent",
        ),
    )
    save_thesis(q2_thesis, data_dir=data_dir, draft=False)

    # Published Logic Chain for 2026Q2
    q2_chain = LogicChainContract(
        symbol="GOOGL",
        fiscal_period="2026Q2",
        as_of_date="2026-07-29",
        status="published",
        evidence_refs=[
            EvidenceRef(
                id="ev_q2_sec",
                claim_type="fact",
                source_kind="sec_10q",
                locator="2026Q2 10-Q 0001652044-26-000048",
                sec_status="passed",
                url="https://www.sec.gov/Archives/edgar/data/1652044/000165204426000048",
            ),
            EvidenceRef(
                id="ev_q2_calc",
                claim_type="calculation",
                source_kind="calculation",
                locator="reverse_expectations.py (2026Q2)",
            ),
            EvidenceRef(
                id="ev_q2_mgmt",
                claim_type="management_statement",
                source_kind="transcript",
                locator="2026Q2 Call Remarks",
            ),
        ],
        nodes=[
            LogicNode(
                id="n_prem_tpu",
                column="premise",
                title="自研 TPU 集群算力成本优势",
                detail="TPU v5p/Trillium 全栈替代部分高溢价外购 GPU，锁定推理与训练单位成本曲线",
                claim_type="fact",
                evidence_ids=["ev_q2_sec"],
            ),
            LogicNode(
                id="n_prem_search",
                column="premise",
                title="Search 商业意图护城河韧性",
                detail="72% 营收底座保持 12% 稳健增长，支撑全集团 CapEx 内部造血",
                claim_type="fact",
                evidence_ids=["ev_q2_sec"],
            ),
            LogicNode(
                id="n_mech_leverage",
                column="mechanism",
                title="推理降本 + Cloud 规模经营杠杆",
                detail="Gemini 推理单价下行同时撬动 AI Overviews 毛利守护与 Vertex AI 企业上量",
                claim_type="management_statement",
                evidence_ids=["ev_q2_mgmt"],
            ),
            LogicNode(
                id="n_sig_cloud",
                column="leading_signal",
                title="Cloud 增速与 OPM 爬坡",
                detail="追踪 GCP 季度增速及 OPM 是否越过 20% 门槛",
                claim_type="fact",
                evidence_ids=["ev_q2_sec"],
                signal_status="bullish",
                current_reading="+31% YoY / OPM 19.1%",
                threshold="OPM >= 20%",
                cadence="季度",
            ),
            LogicNode(
                id="n_sig_capex",
                column="leading_signal",
                title="CapEx / 营收强度",
                detail="监控高资本开支对后续折旧曲线的滞后压力",
                claim_type="calculation",
                evidence_ids=["ev_q2_calc"],
                signal_status="warning",
                current_reading="14.5% of Rev",
                threshold="< 18% 且 FCF>0",
                cadence="季度",
            ),
            LogicNode(
                id="n_lag_opm",
                column="financial_lag",
                title="集团 OPM 稳居 30%+ 吸收折旧",
                detail="2–6 季维度检验 Cloud 增量利润能否完全对冲服务器折旧抬升",
                claim_type="calculation",
                evidence_ids=["ev_q2_calc"],
            ),
            LogicNode(
                id="n_rerate_pe",
                column="rerating",
                title="消除 AI 颠覆折价 · 估值修复",
                detail="隐含 CAGR 仅 8.4%，若稳住 12%+ 增长则向同业 25x+ 中枢回归",
                claim_type="inference",
                evidence_ids=["ev_q2_calc"],
            ),
        ],
        edges=[
            LogicEdge(source="n_prem_tpu", target="n_mech_leverage", sensitivity="high"),
            LogicEdge(source="n_prem_search", target="n_mech_leverage", sensitivity="medium"),
            LogicEdge(source="n_mech_leverage", target="n_sig_cloud", lag_quarters="0-1Q", sensitivity="high"),
            LogicEdge(source="n_mech_leverage", target="n_sig_capex", lag_quarters="1-2Q", sensitivity="high"),
            LogicEdge(source="n_sig_cloud", target="n_lag_opm", lag_quarters="2-4Q", sensitivity="high"),
            LogicEdge(source="n_sig_capex", target="n_lag_opm", lag_quarters="4-8Q", sensitivity="high"),
            LogicEdge(source="n_lag_opm", target="n_rerate_pe", lag_quarters="2-4Q", sensitivity="high"),
        ],
        kill_switch_node_links={"ks_search_decel": "n_prem_search", "ks_capex_drag": "n_lag_opm"},
        post_mortem_history=[
            PostMortemItem(
                quarter="2026Q2",
                catalyst="Cloud OPM 从 17.5% 扩张至 >19%",
                outcome="hit",
                evidence_note="2026Q2 Cloud OPM 实绩 19.1%",
            ),
        ],
    )
    save_logic_chain(q2_chain, data_dir=data_dir, draft=False)

    # 6. Auto-cascaded 2026Q3 Draft Thesis + Draft Logic Chain
    hurdles_q3 = [
        HurdleTrajectoryItem(
            challenge="Search AI 防颠覆：AI Overviews 是否稀释搜索广告商业化与份额？",
            quarterly_progress={
                "2025Q3": "🟧 AI摘要初期引发变现率担忧",
                "2025Q4": "🟨 商业化测试覆盖主要英文市场",
                "2026Q1": "🟨 搜索营收稳健但流量口径分歧",
                "2026Q2": "🟨 AI Overviews 变现率接近传统搜索",
                "2026Q3": "🟩 15亿MAU下商业变现率已追平传统搜索",
            },
            final_status="cleared",
            market_implication="正式击碎“AI 搜索摧毁广告毛利”最大空头假设，支撑长期估值底",
        ),
        HurdleTrajectoryItem(
            challenge="Cloud 高 CapEx 剪刀差：GCP 利润率能否跑赢服务器折旧潮？",
            quarterly_progress={
                "2025Q3": "🟧 市场担忧 CapEx 飙升压垮 FCF",
                "2025Q4": "🟨 Cloud OPM 站稳 17.5%",
                "2026Q1": "🟨 Vertex AI 企业合同放量",
                "2026Q2": "🟩 Cloud OPM 达 19.1%，验证经营杠杆",
                "2026Q3": "🟩 增速加速至 +35%，OPM 突破 20.7%",
            },
            final_status="cleared",
            market_implication="Cloud 迈向准 S 级增量引擎，利润率爬坡完全覆盖折旧增量",
        ),
        HurdleTrajectoryItem(
            challenge="TPU 自研护城河：自研芯片能否显著拉开与纯 GPU 云的成本差？",
            quarterly_progress={
                "2025Q3": "🟨 内部 Gemini 迁移至 TPU v5p",
                "2025Q4": "🟨 单位推理成本持续下探",
                "2026Q1": "🟩 Trillium 部署规模放量",
                "2026Q2": "🟩 推理成本降幅超预期，外部模型试用增加",
                "2026Q3": "🟩 Gemini 单位推理成本同比降逾 55%",
            },
            final_status="cleared",
            market_implication="巩固全栈自研硅基壁垒，扩大相对于租赁第三方 GPU 厂商的毛利差",
        ),
        HurdleTrajectoryItem(
            challenge="DOJ 反垄断救济：是否触发默认分发协议重创或强制剥离？",
            quarterly_progress={
                "2025Q3": "🟧 垄断裁决引发估值折价",
                "2025Q4": "🟧 救济听证方案不确定性高",
                "2026Q1": "🟨 提出非剥离替代性竞价方案",
                "2026Q2": "🟨 等待救济终裁，折价仍未完全修复",
                "2026Q3": "🟨 进入救济意见提交期，无强制立即剥离令",
            },
            final_status="in_progress",
            market_implication="仍是短期估值倍数的核心压制项，决定何时完全向同业估值回归",
        ),
    ]

    q3_draft = ThesisContract(
        schema_version="v3",
        symbol="GOOGL",
        company_name="Alphabet Inc.",
        fiscal_period="2026Q3",
        calendar_quarter="2026Q3",
        as_of_date="2026-10-30",
        status="draft",
        source_report="earnings/reports/GOOGL/GOOGL_2026Q3.md",
        overall_summary=OverallSummary(
            composite_tier="A",
            composite_trend="accelerating",
            badge=tier_to_badge("A", "accelerating"),
            one_liner="Q3 Cloud 提速至 +35% 且 OPM 破 20.7%，AI Overviews 变现追平传统搜索，预期差继续扩大",
            key_metrics_snapshot={
                "revenue": "$102.34B (+15.9% YoY)",
                "operating_margin": "32.4%",
                "cloud_growth": "+35% YoY (OPM 20.7%)",
                "implied_5y_cagr": f"{rev_res.implied_5y_rev_cagr_pct}%",
            },
        ),
        hurdle_trajectories=hurdles_q3,
        theses=[
            ThesisItem(
                id="googl_cloud_ai",
                name="Google Cloud AI 基础设施与利润率扩张",
                thesis_key="cloud_capex",
                keywords=["cloud", "gcp", "vertex", "capex"],
                tier="A",
                trend="accelerating",
                tier_history_path="B (2025Q3) ➔ A (2026Q1) ➔ A (2026Q2) ➔ A+ (2026Q3)",
                core_hypothesis="Vertex AI 与企业算力上量带来高毛利经营杠杆，使 Cloud OPM 扩张速度高于数据中心折旧爬坡",
                business_metrics=BusinessMetrics(
                    revenue_share_pct=13.3,
                    expected_growth_pct=35.0,
                    growth_contribution_pct=4.7,
                ),
                hurdles=[
                    HurdleItem(
                        challenge="高 CapEx 折旧反噬云业务经营利润率",
                        status="cleared",
                        impact_type="long_term_valuation",
                        resolution_progress="2026Q3 Cloud 单季 $13.6B (+35% YoY)，OPM 跃升至 20.7%",
                        market_implication="正式兑现规模拐点，开始拉动集团整体营业利润加速",
                    )
                ],
                strengthening_evidence=[
                    EvidenceItem(
                        period="2026Q3",
                        as_of_date="2026-10-29",
                        point="Cloud 营收同比加速至 +35%（$13.6B），营业利润率首破 20.7%",
                        metrics="Rev $13.6B (+35%) | OPM 20.7%",
                        significance="critical",
                    ),
                    EvidenceItem(
                        period="2026Q2",
                        as_of_date="2026-07-29",
                        point="Cloud 增速保持 31%，营业利润率达到 19.1%",
                        metrics="OPM 19.1%",
                        significance="high",
                    ),
                ],
                weakening_evidence=[],
                next_catalysts_to_watch=[
                    "2026Q4 Cloud 年化运行率突破 $60B 且 OPM 维持 20%+",
                    "外部大模型客户租赁 TPU 集群的增量订单披露",
                ],
            ),
            ThesisItem(
                id="googl_custom_tpu",
                name="TPU 全栈自研硅基与 Agentic AI 成本护城河",
                thesis_key="custom_silicon",
                keywords=["tpu", "gemini", "agentic_ai"],
                tier="A",
                trend="accelerating",
                tier_history_path="B (2025Q4) ➔ A (2026Q1) ➔ A (2026Q2) ➔ A+ (2026Q3)",
                core_hypothesis="自研 TPU 绕过外购 GPU 溢价税，将 Gemini 单位推理成本下压 55% 以上，同时惠及搜索与云利润",
                business_metrics=BusinessMetrics(
                    revenue_share_pct=15.0,
                    expected_growth_pct=34.0,
                    growth_contribution_pct=5.1,
                ),
                hurdles=[
                    HurdleItem(
                        challenge="外部推理规模扩张是否触发外购算力成本挤压",
                        status="cleared",
                        impact_type="long_term_valuation",
                        resolution_progress="超 65% 服务器 CapEx 投向自定义 TPU，Gemini 推理成本同比降逾 55%",
                        market_implication="筑牢全行业最低单位 Token 成本壁垒",
                    )
                ],
                strengthening_evidence=[
                    EvidenceItem(
                        period="2026Q3",
                        as_of_date="2026-10-29",
                        point="自研 TPU 部署推动 Gemini 单位推理成本同比降逾 55%",
                        metrics="Inference cost -55% YoY",
                        significance="critical",
                    )
                ],
                weakening_evidence=[],
                next_catalysts_to_watch=["TPU v6/Trillium 对外商用的毛利率贡献拆分"],
            ),
            ThesisItem(
                id="googl_search_youtube",
                name="Search & YouTube 商业化现金牛基石",
                thesis_key="agentic_ai",
                keywords=["search", "youtube", "ads"],
                tier="B",
                trend="stable",
                tier_history_path="B (2025Q3) ➔ B (2026Q2) ➔ B+ (2026Q3)",
                core_hypothesis="AI Overviews 扩大查询复杂度且商业化持平，保障集团充沛自由现金流供给 AI CapEx",
                business_metrics=BusinessMetrics(
                    revenue_share_pct=71.2,
                    expected_growth_pct=13.5,
                    growth_contribution_pct=9.6,
                ),
                hurdles=[
                    HurdleItem(
                        challenge="AI Overviews 是否稀释商业搜索广告变现率",
                        status="cleared",
                        impact_type="long_term_valuation",
                        resolution_progress="2026Q3 15 亿 MAU 下 AI 摘要查询变现率追平传统搜索",
                        market_implication="击碎空头核心叙事，奠定估值修复基础",
                    ),
                    HurdleItem(
                        challenge="DOJ 反垄断救济措施对默认分发渠道的潜在冲击",
                        status="in_progress",
                        impact_type="short_term_volatility",
                        resolution_progress="已进入救济方案意见提交期，尚未出现强制立即剥离令",
                        market_implication="造成短期事件性回撤，但提供长线预期差买点",
                    ),
                ],
                strengthening_evidence=[
                    EvidenceItem(
                        period="2026Q3",
                        as_of_date="2026-10-29",
                        point="AI Overviews 在 15 亿月活下变现率追平传统搜索",
                        metrics="1.5B MAU | Parity monetization",
                        significance="critical",
                    )
                ],
                weakening_evidence=[
                    EvidenceItem(
                        period="2026Q3",
                        as_of_date="2026-10-28",
                        point="DOJ 救济程序仍悬而未决，短期估值倍数受压",
                        significance="medium",
                    )
                ],
                next_catalysts_to_watch=["DOJ 救济听证结果与默认搜索协议替代方案落地"],
            ),
        ],
        non_thesis_context=[
            "Waymo 自动驾驶与 Other Bets 营收占比 <1%，属于高波动期权资产，已按防忽悠红线从主线能级中剥离",
        ],
        implied_expectations=ImpliedExpectations(
            as_of_quote_time=rev_res.as_of_quote_time or "2026-10-30T20:00:00Z",
            price_usd=rev_res.price_usd or 191.5,
            ev_usd_b=rev_res.enterprise_value_usd_b or 2245.0,
            implied_5y_rev_cagr_pct=rev_res.implied_5y_rev_cagr_pct or 9.1,
            implied_steady_opm_pct=rev_res.implied_steady_opm_pct or 28.1,
            historical_rev_yoy_pct=15.9,
            historical_opm_pct=32.4,
            first_principles_cagr_band=(12.0, 15.5),
            first_principles_opm_band=(31.0, 34.5),
            valuation_verdict="undervalued",
            verdict_summary=(
                f"现价 $191.50 隐含 5Y CAGR 仅 {rev_res.implied_5y_rev_cagr_pct}%、稳态 OPM {rev_res.implied_steady_opm_pct}%，"
                "显著低于 Q3 15.9% 实际增速与 32.4% 营业利润率"
            ),
        ),
        variant_perception=VariantPerception(
            status="edge",
            consensus_view="近期市场叙事汇总显示市场仍担忧 2027 年 CapEx 折旧反噬 FCF 与 DOJ 救济压制搜索分发",
            first_principles_reality="Q3 集团营收 +15.9% 加速、Cloud OPM 突破 20.7%、自研 TPU 使单位推理成本降逾 55% 且 AI 搜索变现追平",
            mismatch_mechanism="市场按“高投入期现金流折旧惩罚 + 司法折价”线性贴现，低估了自研硅基与 Cloud 利润率扩张的双重对冲",
        ),
        kill_switches=[
            KillSwitchItem(
                id="ks_search_decel",
                condition="Search & Other 营收连续 2 个季度 YoY < 6% 且商业查询份额下滑",
                metric="Search YoY 增速",
                threshold="< 6.0% (连续2季)",
                current_reading="+13.5% YoY (安全裕度 +7.5pct)",
                status="safe",
                target_node_id="n_prem_search",
                action="立即重估搜索底座护城河并下调综合评级至 B/C",
                red_team_model="gemini-4-neon",
            ),
            KillSwitchItem(
                id="ks_capex_drag",
                condition="折旧爬坡导致集团 GAAP OPM 跌破 28.5% 且 Cloud 增速回落至 < 22%",
                metric="集团 OPM & Cloud 增速",
                threshold="OPM < 28.5% & Cloud < 22%",
                current_reading="OPM 32.4% / Cloud +35%",
                status="warning",
                target_node_id="n_lag_opm",
                action="收紧资本开支 ROI 假设，触发仓位再平衡复核",
                red_team_model="gemini-4-neon",
            ),
            KillSwitchItem(
                id="ks_doj_split",
                condition="DOJ 终裁强制剥离 Chrome 或完全禁止默认搜索分润协议且 TAC 跳升 > 300bps",
                metric="TAC 占比变化 & 司法救济令",
                threshold="TAC 跳升 > 300bps / 强制剥离",
                current_reading="救济意见提交期（无剥离令）",
                status="warning",
                target_node_id="n_sig_doj",
                action="触发反垄断尾部场景模型重算与估值上限下修",
                red_team_model="gemini-4-neon",
            ),
        ],
        red_team_summary=RedTeamSummary(
            isolated_context=True,
            runner_mode="agy_dual_subagent",
            model="gemini-4-neon",
            horizon_months=24,
            fatal_scenario="24 个月后若 AI 原生智能体绕过传统搜索引擎直接完成商业交易，同时巨额服务器折旧在 Cloud 增速见顶时全面压低集团毛利率至 54% 以下，GOOGL 将出现“收入放缓 + 折旧刚性”戴维斯双杀",
            top_attacks=[
                "Stage 1 对 TPU 降本 55% 的测算依赖管理层口径，需绑定后续 4 季毛利率实际表现核验",
                "Q3 CapEx/营收强度升至 15.8%，其折旧峰值将在 2027H2–2028H1 集中兑现",
                "DOJ 司法救济的时间拖延可能令估值修复周期拉长超过 12 个月",
            ],
            reviewed_at_utc="2026-10-30T09:15:00Z",
        ),
        logic_chain_ref="research/logic_chains/GOOGL/draft.json",
        lineage=ThesisLineage(
            earnings_period="2026Q3",
            earnings_hash=earnings_hash,
            analyst_report_id="BIGTECH_V2_CLOUD_AI_2026Q3.md",
            analyst_hash=analyst_hash,
            narrative_date="2026-10-30",
            narrative_hash=narrative_hash,
            price_anchor_usd=191.5,
            compiled_at_utc=datetime.now(timezone.utc).isoformat(),
            compiler_mode="auto_draft",
        ),
    )
    save_thesis(q3_draft, data_dir=data_dir, draft=True)

    # Draft Logic Chain for 2026Q3
    q3_chain = LogicChainContract(
        symbol="GOOGL",
        fiscal_period="2026Q3",
        as_of_date="2026-10-30",
        status="draft",
        evidence_refs=[
            EvidenceRef(
                id="ev_q3_sec",
                claim_type="fact",
                source_kind="sec_10q",
                locator="2026Q3 10-Q 0001652044-26-000079",
                sec_status="passed",
                report_id="GOOGL/GOOGL_2026Q3.md",
                url="https://www.sec.gov/Archives/edgar/data/1652044/000165204426000079",
            ),
            EvidenceRef(
                id="ev_q3_call_aio",
                claim_type="management_statement",
                source_kind="transcript",
                locator="GOOGL_2026Q3 Prepared Remarks #1",
                quote=quote_ai_search,
                sha256=transcript_sha,
                url=transcript_meta["source_url"],
            ),
            EvidenceRef(
                id="ev_q3_call_tpu",
                claim_type="management_statement",
                source_kind="transcript",
                locator="GOOGL_2026Q3 Prepared Remarks #3",
                quote=quote_tpu_capex,
                sha256=transcript_sha,
                url=transcript_meta["source_url"],
            ),
            EvidenceRef(
                id="ev_q3_calc",
                claim_type="calculation",
                source_kind="calculation",
                locator="reverse_expectations.py (GOOGL @ $191.50)",
                report_id="analyst/BIGTECH_V2_CLOUD_AI_2026Q3.md",
            ),
        ],
        nodes=[
            LogicNode(
                id="n_prem_tpu",
                column="premise",
                title="TPU 全栈自研降本 55%",
                detail="超 65% 服务器 CapEx 投向自研 TPU，绕开外购算力溢价并压低单位推理成本",
                claim_type="management_statement",
                evidence_ids=["ev_q3_call_tpu"],
            ),
            LogicNode(
                id="n_prem_search",
                column="premise",
                title="Search 底座 +15.9% 集团增速",
                detail="15 亿 MAU 下 AI Overviews 变现追平传统搜索，稳住集团现金牛造血",
                claim_type="fact",
                evidence_ids=["ev_q3_sec", "ev_q3_call_aio"],
            ),
            LogicNode(
                id="n_mech_leverage",
                column="mechanism",
                title="低推理成本 × Cloud 高经营杠杆",
                detail="自研硅基释放的毛利空间直接转化为 Cloud 20.7% OPM 与 Vertex AI 价格竞争力",
                claim_type="calculation",
                evidence_ids=["ev_q3_calc", "ev_q3_sec"],
            ),
            LogicNode(
                id="n_sig_cloud",
                column="leading_signal",
                title="Cloud 增速 & OPM",
                detail="Q3 增速跳升至 +35%，OPM 首破 20.7%",
                claim_type="fact",
                evidence_ids=["ev_q3_sec"],
                signal_status="bullish",
                current_reading="+35% YoY / OPM 20.7%",
                threshold="OPM >= 20%",
                cadence="季度",
            ),
            LogicNode(
                id="n_sig_capex",
                column="leading_signal",
                title="CapEx / 营收强度比",
                detail="季度 CapEx 强度 15.8%，跟踪未来 4–8 季折旧爬坡速率",
                claim_type="calculation",
                evidence_ids=["ev_q3_calc"],
                signal_status="warning",
                current_reading="15.8% of Rev",
                threshold="< 18.0%",
                cadence="季度",
            ),
            LogicNode(
                id="n_sig_doj",
                column="leading_signal",
                title="DOJ 救济听证进展",
                detail="持续追踪司法救济方案提交进展，暂无强制剥离指令",
                claim_type="inference",
                evidence_ids=[],
                signal_status="warning",
                current_reading="救济意见提交期",
                threshold="无强制剥离令",
                cadence="周度",
            ),
            LogicNode(
                id="n_lag_opm",
                column="financial_lag",
                title="集团 OPM 32.4% 对冲折旧潮",
                detail="Cloud 增量利润率持续抬升，验证 2–6 季维度净利润韧性",
                claim_type="calculation",
                evidence_ids=["ev_q3_calc", "ev_q3_sec"],
            ),
            LogicNode(
                id="n_rerate_pe",
                column="rerating",
                title=f"{rev_res.implied_5y_rev_cagr_pct:.1f}% 隐含门槛估值修复",
                detail=f"现价仅定价 {rev_res.implied_5y_rev_cagr_pct:.1f}% 5Y CAGR，业绩与拆弹兑现驱动向同业倍数回归",
                claim_type="inference",
                evidence_ids=["ev_q3_calc"],
            ),
        ],
        edges=[
            LogicEdge(source="n_prem_tpu", target="n_mech_leverage", sensitivity="high"),
            LogicEdge(source="n_prem_search", target="n_mech_leverage", sensitivity="medium"),
            LogicEdge(source="n_mech_leverage", target="n_sig_cloud", lag_quarters="0-1Q", sensitivity="high"),
            LogicEdge(source="n_mech_leverage", target="n_sig_capex", lag_quarters="1-2Q", sensitivity="high"),
            LogicEdge(source="n_prem_search", target="n_sig_doj", lag_quarters="0-2Q", sensitivity="medium"),
            LogicEdge(source="n_sig_cloud", target="n_lag_opm", lag_quarters="2-4Q", sensitivity="high"),
            LogicEdge(source="n_sig_capex", target="n_lag_opm", lag_quarters="4-8Q", sensitivity="high"),
            LogicEdge(source="n_sig_doj", target="n_rerate_pe", lag_quarters="2-4Q", sensitivity="medium"),
            LogicEdge(source="n_lag_opm", target="n_rerate_pe", lag_quarters="2-4Q", sensitivity="high"),
        ],
        kill_switch_node_links={
            "ks_search_decel": "n_prem_search",
            "ks_capex_drag": "n_lag_opm",
            "ks_doj_split": "n_sig_doj",
        },
        post_mortem_history=[
            PostMortemItem(
                quarter="2026Q2",
                catalyst="Cloud OPM 突破 20% 整数关口",
                outcome="hit",
                evidence_note="2026Q3 实绩 20.7%，提前兑现",
            ),
            PostMortemItem(
                quarter="2026Q2",
                catalyst="AI Overviews 商业查询变现率追平传统搜索",
                outcome="hit",
                evidence_note="2026Q3 电话会原文明确确认 1.5B MAU 下已追平",
            ),
            PostMortemItem(
                quarter="2026Q2",
                catalyst="头部外部大模型厂商披露采购 TPU 算力",
                outcome="pending",
                evidence_note="公开检索显示多家实验室进入评估阶段，待正式大单公告",
            ),
        ],
    )
    save_logic_chain(q3_chain, data_dir=data_dir, draft=True)

    # 7. Peer NVDA Thesis (published) so Theme Compare tab works out of the box
    nvda_thesis = ThesisContract(
        schema_version="v3",
        symbol="NVDA",
        company_name="NVIDIA Corp.",
        fiscal_period="FY2027Q2",
        calendar_quarter="2026Q2",
        as_of_date="2026-08-26",
        status="published",
        overall_summary=OverallSummary(
            composite_tier="S",
            composite_trend="stable",
            badge=tier_to_badge("S", "stable"),
            one_liner="Blackwell/Rubin 全栈机架交付巩固算力霸权，云大厂自研 ASIC 仅形成结构互补",
            key_metrics_snapshot={"revenue": "$46.74B (+55.6% YoY)", "operating_margin": "60.8%"},
        ),
        theses=[
            ThesisItem(
                id="nvda_cloud_capex",
                name="超大规模云厂商 AI 资本开支核心受益",
                thesis_key="cloud_capex",
                keywords=["gpu", "blackwell", "cloud"],
                tier="S",
                trend="stable",
                tier_history_path="S (FY2026Q3) ➔ S (FY2027Q2)",
                core_hypothesis="云大厂军备竞赛下 CUDA + NVLink 机架仍占据训练与高复杂度推理绝对份额",
                business_metrics=BusinessMetrics(
                    revenue_share_pct=78.0,
                    expected_growth_pct=55.0,
                    growth_contribution_pct=42.9,
                ),
                hurdles=[],
            ),
            ThesisItem(
                id="nvda_custom_silicon_defense",
                name="应对云大厂自研 ASIC/TPU 分流",
                thesis_key="custom_silicon",
                keywords=["asic", "tpu", "cuda"],
                tier="A",
                trend="stable",
                tier_history_path="A (FY2027Q2)",
                core_hypothesis="年度级迭代节奏保持软件生态与互联带宽代差",
                business_metrics=BusinessMetrics(
                    revenue_share_pct=16.0,
                    expected_growth_pct=45.0,
                    growth_contribution_pct=7.2,
                ),
                hurdles=[],
            ),
        ],
        variant_perception=VariantPerception(
            status="edge",
            consensus_view="市场担心云厂自研芯片挤压 GPU 份额导致增速陡降",
            first_principles_reality="训练集群带宽与推理生态需求同步扩张，总盘放大覆盖单点替代",
            mismatch_mechanism="算力需求弹性大于替代弹性",
        ),
        kill_switches=[
            KillSwitchItem(
                id="ks_nvda_gm",
                condition="数据中心毛利率连续 2 季跌破 70.0% 且环比营收增速 < 5%",
                metric="毛利率 & QoQ 增速",
                threshold="GM < 70.0% & QoQ < 5%",
                current_reading="GM 72.4%",
                status="safe",
                action="重估全栈定价权护城河",
            )
        ],
    )
    save_thesis(nvda_thesis, data_dir=data_dir, draft=False)

    # Ensure GOOGL is in starred.json if missing so scheduler detects it seamlessly
    starred_path = data_dir / "starred.json"
    if not starred_path.exists():
        starred_path.write_text(json.dumps(["GOOGL", "NVDA"], indent=2) + "\n", encoding="utf-8")

    return {
        "data_dir": str(data_dir),
        "earnings_report": str(earnings_report_path),
        "facts_json": str(facts_path),
        "summary_json": str(summary_path),
        "narrative_json": str(data_dir / "research" / "narratives" / "GOOGL" / "latest.json"),
        "thesis_published": str(data_dir / "thesis" / "GOOGL" / "latest.json"),
        "thesis_draft": str(data_dir / "thesis" / "GOOGL" / "draft.json"),
        "logic_chain_draft": str(data_dir / "research" / "logic_chains" / "GOOGL" / "draft.json"),
        "fixture_dir": str(fixture_dir),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=PROJECT_ROOT / "data")
    parser.add_argument("--fixture-dir", type=Path, default=DEFAULT_FIXTURE_DIR)
    args = parser.parse_args(argv)
    paths = seed_googl_workspace(args.data_dir, fixture_dir=args.fixture_dir)
    print(json.dumps(paths, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
