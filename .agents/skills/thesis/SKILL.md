---
name: thesis
description: 提炼与追踪标的投资主线 (Investment Thesis)；输出结构化 JSON 数据契约，供前端标的页面展示与量化主线强度评分（加强/减弱原因、动量评级）。
---

# Investment Thesis Skill (v3 Evolvable Framework)

提炼并追踪美股标的的**投资主线与核心挑战通关进程（Thesis & Challenge Clearance）**。从财报电话会深度纪要（`earnings`）、公司业绩公告与行业多因子研究中，抽取核心假定、关键挑战与财报拆弹解决证据，建立以**“业务营收占比 + 预期增速 = 增量拉动贡献”**为锚点的 S/A/B/C/D 严谨能级体系。

---

## 1. 核心投资哲学 (Core Philosophy)

1. **主线与挑战并存（动态进化，非死板打分）**：
   - 任何伟大的投资主线都伴随着市场的致命质疑（如“客户是否单一”、“能否交付整机架”）；
   - 财报的核心价值不是盯梢当季几分钱的 EPS，而是检验**“管理层这期财报有没有把卡脖子的核心挑战逐个攻克（拆弹）”**；
   - **挑战影响短期股价波动（提供买点），攻克挑战驱动长期股价戴维斯双击（推动业务从 A 级推向 S 级）**。
2. **防忽悠红线（增速必须结合体量占比）**：
   - 抛弃主观无锚点的 `+1/+2` 打分，采用客观的 **S / A / B / C / D 能级**；
   - **增量拉动贡献率 (Growth Contribution)** = 业务预期增速 $\times$ 业务占总营收比例；
   - **红线约束**：占总营收 $< 10\%$ 的业务，无论增速几倍，严禁评为 S 级！必须对公司总营收具备实质性拉动（贡献 $\ge 25\%$）方可获评 S 级。
3. **坚决剥离非主线边缘业务（反稀释原则）**：
   - 游戏主机第 7 年生命周期衰退等已知边缘旧业务，放入 `non_thesis_context` 作为背景注脚，绝不立为主线打负分稀释核心逻辑。

---

## 2. 增长能级划分标准 (Tier Framework)

| 评级 | 业务预期增速 | 营收占比门槛 | 增量拉动贡献率门槛 | 定位描述与实战案例 |
| :---: | :---: | :---: | :---: | :--- |
| **S 级** | **$\ge$ 70% ~ 80%** | 通常 $\ge$ 25% | **拉动总营收增量 $\ge$ 25%** | **公司级核动力擎天柱**（缺它大盘失速）。<br>• NVDA Compute GPU（占 78%，拉动 ~80%）<br>• AMD 数据中心 AI GPU（占 28%，翻倍增长，拉动 ~30%） |
| **A 级** | **40% ~ 80%** | 通常 15% ~ 30% | **拉动总营收增量 10% ~ 25%** | **主力高景气增长极**。<br>• AMD EPYC 服务器 CPU（占 ~30%，增 >70%）<br>• NVDA 网络业务（占 ~14.5%，增 160%，拉动 ~23%） |
| **B 级** | **15% ~ 40%** | 任意体量 | 拉动总营收增量 5% ~ 10% | **稳健基石 / 卫星补充业务**。<br>• 成熟企业级上量、常规商业 PC 渗透 |
| **C/D 级** | 0% ~ 15% 或负增长 | 任意体量 | 拉动增量 $\le$ 0% | **非核心 / 边缘周期衰退业务**。<br>• AMD 游戏主机半定制业务（占 <7%，负增长） |

- **动态动能标识 (Trend)**：`⬆️ accelerating` (升水/提级) | `➡️ stable` (高位巩固) | `⬇️ decelerating` (贴水/降级)
- **跃迁路径追踪 (`tier_history_path`)**：记录多季度演进，如 `A (2025Q3) ➔ A+ (2025Q4) ➔ S (2026Q2)`。

---

## 3. 标准主线关键字体系 (Standardized `thesis_key`)

| `thesis_key` | 适用场景与核心命题 | 典型标的 |
| :--- | :--- | :--- |
| `ai_accelerator` | AI 训练与推理芯片、GPU/ASIC 市场份额、吉瓦级集群与整机架交付 | AMD, NVDA, TSM, AVGO |
| `agentic_ai` | Agentic AI（智能体）爆发驱动的复杂调度算力、高性能通用 CPU/网络 | AMD, NVDA, MSFT, GOOGL |
| `cloud_capex` | 超大规模云厂商基础设施投资规模与 ROI 商业化兑现 | MSFT, GOOGL, AMZN, META |
| `custom_silicon` | 云厂商自研 ASIC/定制芯片对通用算力芯片的替代与共存 | AVGO, MRVL, AMZN, GOOGL |
| `sovereign_ai` | 主权国家与区域级 NeoCloud 本地化算力采购与独立生态 | NVDA, AMD |
| `enterprise_saas_agent` | 企业级软件从席位制向 AI 智能体计费转变的商业化落地 | PLTR, CRM, NOW, MDB |

---

## 4. 数据契约规范 (`thesis-contract/v3` & `logic-chain/v1`)

> ⏱️ **直接套用本节标准骨架**：严禁浪费轮次去翻看其他标的的 `draft.json` 逆向字段名；`--draft --auto-lineage` 保存时会自动回填 `lineage` SHA256。注意 `implied_expectations.valuation_verdict` 在 `v3` 契约中为必填字段（`undervalued | attractive | fair | stretched | overvalued`）。

### 4.1 `thesis-contract/v3` 最小完整骨架

```json
{
  "schema_version": "v3",
  "symbol": "AMD",
  "company_name": "超威半导体",
  "fiscal_period": "2026Q2",
  "calendar_quarter": "2026Q2",
  "as_of_date": "2026-08-04",
  "status": "draft",
  "source_report": "earnings/reports/AMD/AMD_2026Q2.md",
  "overall_summary": {
    "composite_tier": "S",
    "composite_trend": "accelerating",
    "badge": "🚀【S级·断层式爆发】 ⬆️",
    "one_liner": "一句话核心战略定调",
    "key_metrics_snapshot": {
      "revenue": "$11.54B (+50.0% YoY)",
      "data_center_rev": "$6.70B (+107.0% YoY, 58% of total)"
    }
  },
  "hurdle_trajectories": [
    {
      "challenge": "客户单一性：是否摆脱单一客户依赖并进驻更多前沿模型？",
      "quarterly_progress": {
        "2025Q3": "🟨 OpenAI 6GW 破冰初解疑虑",
        "2026Q2": "🟩 Anthropic 2GW 加入，Top10 中占 8 家"
      },
      "final_status": "cleared",
      "market_implication": "彻底打消单一客户疑虑，驱动业务从 A 级跃升为 S 级"
    }
  ],
  "theses": [
    {
      "id": "gpu_ai_accelerator_share",
      "name": "GPU AI 加速器抢占 NVIDIA 市场份额",
      "thesis_key": "ai_accelerator",
      "keywords": ["gpu", "anthropic", "helios", "instinct"],
      "tier": "S",
      "trend": "stable",
      "tier_history_path": "A (2025Q3) ➔ A+ (2025Q4) ➔ S (2026Q2)",
      "core_hypothesis": "打破 CUDA 软件与万卡集群交付壁垒，确立顶级云商第二供货源地位",
      "business_metrics": {
        "revenue_share_pct": 28.0,
        "expected_growth_pct": 105.0,
        "growth_contribution_pct": 29.4
      },
      "hurdles": [
        {
          "challenge": "客户多元化：是否摆脱单一客户依赖？",
          "status": "cleared",
          "impact_type": "long_term_valuation",
          "resolution_progress": "2025Q3 OpenAI 6GW ➔ 2026Q2 Anthropic 2GW 全面落地",
          "market_implication": "成为推动业务从 A 级跃升为 S 级的关键质变催化"
        }
      ],
      "strengthening_evidence": [
        {
          "period": "2026Q2",
          "as_of_date": "2026-08-04",
          "point": "Anthropic 签署 2GW 采购协议",
          "metrics": "Anthropic 2GW, OpenAI 6GW",
          "significance": "critical"
        }
      ],
      "weakening_evidence": [],
      "next_catalysts_to_watch": [
        "2026Q3 首批 MI450 芯片出货交付"
      ]
    }
  ],
  "non_thesis_context": [
    "游戏半定制主机业务处于周期底部，不计入核心主线打分"
  ],
  "implied_expectations": {
    "as_of_quote_time": "2026-08-04T20:00:00Z",
    "price_usd": 175.0,
    "ev_usd_b": 285.0,
    "implied_5y_rev_cagr_pct": 18.5,
    "implied_steady_opm_pct": 24.0,
    "historical_rev_yoy_pct": 50.0,
    "historical_opm_pct": 19.5,
    "first_principles_cagr_band": [22.0, 28.0],
    "first_principles_opm_band": [24.0, 30.0],
    "fair_price_band_usd": [195.0, 260.0],
    "fair_ev_band_usd_b": [315.0, 420.0],
    "valuation_verdict": "undervalued",
    "terminal_roic_pct": 22.0,
    "verdict_summary": "现价隐含 18.5% 5Y CAGR 低于第一性原理 22%-28% 合理区间。"
  },
  "variant_perception": {
    "status": "edge",
    "consensus_view": "市场担忧机架交付节奏推升短期 OpEx。",
    "first_principles_reality": "28% 营收权重的数据中心 AI GPU 按翻倍增速已足额对冲短期 OpEx。",
    "mismatch_mechanism": "市场仅以当季 OpEx 线性外推，忽略 Helios 机架规模效应下 18.5% 隐含门槛过低。",
    "confidence_note": "高赔率结构性错配，待 Q3 出货后进一步跟踪。"
  },
  "kill_switches": [
    {
      "id": "ks_dc_gpu_growth",
      "condition": "数据中心 AI 加速器同比增速跌破基准轨道",
      "metric": "Data Center GPU YoY %",
      "threshold": "< 50.0%",
      "current_reading": "+107.0% YoY",
      "status": "safe",
      "target_node_id": "n_sig_gpu_ramp",
      "action": "立即将核心主线由 S 级下调至 B 级并复核仓位",
      "red_team_model": "gemini-4-neon"
    }
  ],
  "red_team_summary": {
    "isolated_context": true,
    "runner_mode": "agy_dual_subagent",
    "model": "gemini-4-neon",
    "horizon_months": 24,
    "fatal_scenario": "未来 24 个月若 MI450 整机架良率爬坡延期 2 季，客户回流竞品引发估值杀跌。",
    "top_attacks": [
      "机架良率与 HBM 供给约束导致的毛利压缩风险"
    ],
    "reviewed_at_utc": "2026-08-04T21:00:00Z"
  },
  "peer_benchmarks": [
    {
      "id": "ai-accelerator-peers",
      "segment_name": "AI 加速器竞争格局",
      "linked_thesis_id": "gpu_ai_accelerator_share",
      "relative_position": "lagging",
      "metric_columns": ["数据中心增速 YoY", "OPM %"],
      "rows": [
        {
          "symbol": "AMD",
          "company_name": "AMD",
          "is_subject": true,
          "fiscal_period": "2026Q2",
          "metrics": {"数据中心增速 YoY": "+107.0%", "OPM %": "26.0%"},
          "highlight_note": "MI450 + Helios 切入头部云商"
        }
      ],
      "takeaway": "高基数下仍居行业前二。",
      "source_note": "公司 2026Q2 财报"
    }
  ],
  "logic_chain_ref": "research/logic_chains/AMD/draft.json"
}
```

### 4.2 `logic-chain/v1` 最小完整骨架（DAG 必须含至少 1 个 `leading_signal` 节点；`fact`/`calculation`/`management_statement` 节点须引用 `evidence_refs`）

```json
{
  "schema_version": "logic-chain/v1",
  "symbol": "AMD",
  "fiscal_period": "2026Q2",
  "as_of_date": "2026-08-04",
  "status": "draft",
  "evidence_refs": [
    {
      "id": "ev_10q_dc",
      "claim_type": "fact",
      "source_kind": "sec_10q",
      "locator": "AMD_2026Q2 Form 10-Q Segment Note"
    }
  ],
  "nodes": [
    {
      "id": "n_premise_dc_mix",
      "column": "premise",
      "title": "数据中心收入占比突破 58%",
      "detail": "Q2 数据中心营收 $6.70B（+107% YoY）跨越规模临界点",
      "claim_type": "fact",
      "evidence_ids": ["ev_10q_dc"]
    },
    {
      "id": "n_sig_gpu_ramp",
      "column": "leading_signal",
      "title": "MI450 整机架交付斜率",
      "detail": "跟踪头部云厂商单季机架交付与采购框架兑现",
      "claim_type": "inference",
      "evidence_ids": [],
      "signal_status": "bullish",
      "current_reading": "+107% YoY",
      "threshold": "< 50% YoY 触发下调",
      "cadence": "quarterly"
    },
    {
      "id": "n_rerating",
      "column": "rerating",
      "title": "业绩兑现推动向 22%-28% CAGR 中枢重估",
      "detail": "击败 Stage 0 隐含 18.5% CAGR 门槛",
      "claim_type": "inference",
      "evidence_ids": []
    }
  ],
  "edges": [
    {"source": "n_premise_dc_mix", "target": "n_sig_gpu_ramp", "lag_quarters": "1Q", "sensitivity": "high"},
    {"source": "n_sig_gpu_ramp", "target": "n_rerating", "lag_quarters": "2Q", "sensitivity": "high"}
  ],
  "kill_switch_node_links": {
    "ks_dc_gpu_growth": "n_sig_gpu_ramp"
  },
  "post_mortem_history": []
}
```

---

## 5. 命令行工具与使用

从项目根目录执行：

```bash
# 1. 终端查看某标的的投资主线全景报告（含关卡攻克雷达与业务指标）
uv run python data/thesis.py show AMD
uv run python data/thesis.py show NVDA

# 2. 跨标的横向能级与挑战对决（如对比 AMD 与 NVDA 在 ai_accelerator 上的成色）
uv run python data/thesis.py compare ai_accelerator
uv run python data/thesis.py compare agentic_ai

# 3. 查看标的主线能级演进历史轨迹 (A ➔ S 跃迁路径)
uv run python data/thesis.py history AMD

# 4. 校验与保存（保存时自动同步导出更新汇总 Markdown 研报）
uv run python data/thesis.py validate path/to/thesis.json
uv run python data/thesis.py save path/to/thesis.json

# 4b. 自动草稿生命周期 (thesis-contract/v3 & logic-chain/v1)
uv run python data/thesis.py save path/to/thesis_v3.json --draft
uv run python data/thesis.py promote-draft GOOGL
uv run python data/thesis.py discard-draft GOOGL
uv run python data/logic_chain.py validate path/to/logic_chain.json
uv run python data/logic_chain.py save path/to/logic_chain.json --draft

# 5. 手动导出/刷新标的主线汇总研报
# 每个标的仅保留一份最新的全景汇总报告（如 AMD_THESIS.md），内含最新季度解构与完整历史演进表
uv run python data/thesis.py export-markdown AMD
uv run python data/thesis.py export-markdown
```

> 💡 **报告组织结构与防膨胀原则 (Rolling 4 Quarters TTM)**：
> 1. **单标的单文件全景维护**：每个标的在 `data/earnings/reports/<SYMBOL>/` 下仅保留一份统一的 `<SYMBOL>_THESIS.md`。每个季度财报后输出或刷新一次，报告篇幅永久收敛在 120~150 行以内。
> 2. **核心挑战矩阵严格滚动 4 季**：顶部的【核心挑战突破轨迹矩阵】横向列宽严格锁定为滚动最近 4 季（如 `2025Q3 ➔ 2025Q4 ➔ 2026Q1 ➔ 2026Q2`），杜绝横向列无限蔓延导致表格挤压崩塌。
> 3. **主线内部按时间降序展开**：按核心主线划分章节，主线内部的强化证据（`Strengthening Drivers`）与减弱风险（`Weakening Factors`）严格收录滚动 4 季内的关键事实，最新财季在最上方，每条证据前统一配带 `**【季度 · 年月】**` 时间标签。
> 4. **文末历史轨迹表滚动 4 季**：底部的能级演进历史表锁定最近 4 个财季记录，最老的季度随新季发布自动平滑移出。
> 5. **底层数据永久全量保存**：底层 JSON 数据仓库（`data/thesis/<SYMBOL>/`）永久追加保留所有历史季度文件与 `history.json`，确保量化回溯与 API 的全量完整性。
