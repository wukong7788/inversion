# Inversion

> **Open-source AI equity research workbench ("Agent Alpha" × Living Verifiable Research Graph × First-Principles & Red-Team Engine) — powered by [OMDO](https://omdo.dev) Point-in-Time SEC & MCP APIs.**

[![OMDO SEC API & MCP](https://img.shields.io/badge/Data%20API-omdo.dev-2563EB)](https://omdo.dev)
[![Get Free API Key](https://img.shields.io/badge/Sandbox-500%20Free%20req%2Fmo-059669)](https://omdo.dev/dashboard/)
[![Hosted MCP on Glama](https://img.shields.io/badge/MCP-Glama%20Verified-0F172A)](https://glama.ai/mcp/connectors/dev.omdo/omdo)

`Inversion` (named after Charlie Munger's *"Invert, always invert"*) is an open-source research harness for the AI agent era. Structured, Point-in-Time SEC EDGAR financials, 20-F ADR share ratios, ECB FX, Form 8-K events, and 13F/N-PORT holdings are handled cleanly by **[OMDO (`omdo.dev`)](https://omdo.dev)**, while the local workbench focuses on **Agent Alpha multi-agent orchestration**, **deterministic financial verification & transcript SHA-256 fingerprinting**, **first-principles decomposition**, and **isolated adversarial red-teaming**.

![Inversion Ticker Graph — GOOGL SEC Lineage & Thesis Overview](docs/images/ticker-graph-overview.png)

## Quickstart (5 Minutes)

1. **Get a free API key (500 requests/mo, no card required):**
   Sign in with GitHub or Google at **[omdo.dev/dashboard](https://omdo.dev/dashboard/)** to mint an `omdo_live_...` key.
2. **Install & launch locally:**
   ```bash
   git clone https://github.com/wukong7788/inversion.git
   cd inversion
   uv sync --extra dev
   bun install
   export OMDO_API_KEY="omdo_live_your_key_here"
   bun run electron:dev
   ```
   *(You can also enter `OMDO_API_KEY` directly in the app under `/settings`.)*

3. **Run automated checks:**
   ```bash
   bun run check:py
   bun run check:harness
   ```

## Powered by OMDO (`omdo.dev`)

- **Homepage & Live Playground:** [https://omdo.dev](https://omdo.dev)
- **Free Sandbox API Key:** [https://omdo.dev/dashboard/](https://omdo.dev/dashboard/)
- **REST API & Streamable HTTP MCP Docs:** [https://omdo.dev/docs/mcp/](https://omdo.dev/docs/mcp/)
- **Verifiable MCP Case Studies:** [https://omdo.dev/research/](https://omdo.dev/research/)
- **Plans & Pricing:** [https://omdo.dev/pricing/](https://omdo.dev/pricing/)
- **Glama MCP Connector:** [https://glama.ai/mcp/connectors/dev.omdo/omdo](https://glama.ai/mcp/connectors/dev.omdo/omdo)

## Screenshots / 界面预览

| Reverse-DCF & Segment Growth Bubble Map | Peer Benchmark & 4-Quarter Hurdles |
| :---: | :---: |
| ![Reverse-DCF & Segment Growth Bubble Map](docs/images/reverse-dcf-and-bubble.png) | ![Peer Benchmark & 4-Quarter Hurdles](docs/images/peer-matrix-and-hurdles.png) |
| Stage 0 market-implied expectations bar vs. first-principles bands & sub-10% segment guardrail. | Same-quarter peer division benchmark alongside rolling 4Q thesis kill-switches. |

| Watchlist Screener (`Mag 7`) | Playbooks & `SKILL.md` Catalog |
| :---: | :---: |
| ![Watchlist Screener (Mag 7)](docs/images/screener-mag7.png) | ![Playbooks & SKILL.md Catalog](docs/images/playbooks-and-skills.png) |
| Multi-factor momentum, RSI-14, drawdown percentiles & YoY fundamental multiples. | Built-in `SKILL.md` viewer & runtime switches for Agent Alpha research playbooks. |

---

## 中文介绍：Agent 时代的开源投研 Harness

`Inversion`（致敬芒格 *"Invert, always invert"*）是一个面向 Agent 时代的开源专业投研工作台：将结构化权威市场/SEC 数据完全交给 **[OMDO (`omdo.dev`)](https://omdo.dev)** API 与 Hosted MCP 底座（可前往 **[OMDO 控制台](https://omdo.dev/dashboard/)** 免费领取每月 500 次请求 Key），端侧聚焦 **Agent Alpha 编排**、**确定性财务复算与原文指纹校验**、**第一性原理 × 逆向红队分析引擎**，以及**可跨季演进的活体投研图谱**。

### 核心支柱

1. **Agent Alpha 工作台**（默认首页 `/`）
   - 默认以 **Agy 双独立 Subagent 上下文隔离对抗**作为投研主力引擎，同时支持 Agy / Codex 跨 CLI 编排；
   - 自带 Project 分析剧本、系统提示词、工具调用审计回放与结构化投研渲染卡片（`implied-bar-card`、`hurdle-matrix-card`、`logic-chain-card`、`redteam-card`、`option-card`）。

2. **活体可证伪投研图谱（Living Verifiable Research Graph）**
   - 摒弃一次性、不可追溯的主观长文，核心产出为结构化、跨季演进的 **投资主线（`thesis-contract/v3`）**、**因果逻辑链（`logic-chain/v1`）** 与 **四元证据图谱（`evidence-index/v2`）**；
   - 严格隔离事实（`fact`）、管理层陈述（`management_statement`）、确定性复算（`calculation`）与分析推断（`inference`），任何关键结论均绑定 SEC 原文/电话会 SHA256 逐字摘录与 Python 复算公式。

3. **第一性原理 × 逆向红队分析引擎**
   - 打破传统 Deep Research「工作流结构决定只能算出市场共识平均值」的局限；
   - 固化 **6 阶段工程化分析流水线**：逆向估值门槛拆解（禁用新闻先算隐含预期） → 第一性原理原子方程拆解（信息隔离一手数据源） → 共识剥离与预期差闸门（无明显预期差强制 `NO_EDGE`） → 独立上下文逆向事前验尸红队（默认 Agy 双 Subagent 对抗，可选跨 CLI 对抗） → 前瞻高频信号绑定 → 跨季自动 Diff 复盘。

4. **Open-Core 架构与隐私物理隔离（与 [OMDO](https://omdo.dev) API 协同）**
   - **标准化 `DataProvider` 边界**：开源仓库通过 `OmdoProvider`（[https://omdo.dev](https://omdo.dev) HTTP / [MCP](https://omdo.dev/docs/mcp/)）与 `FixtureProvider`（离线确定性测试）获取经过质检的 SEC/市场数据，配合端侧按需 `YFinanceMarketProvider` 与本地 `xnys_calendar.py`；
   - **结构化与非结构化协同**：本地通过四道确定性校验闸门验证电话会增量摘录、跨季拆弹进展、产业链读穿与逆向逻辑链；
   - **个人隐私物理隔离**：IBKR 实时持仓、Moomoo 期权扫描、API Key 与个人交易决策永远留在本地 `userData`，绝不进入 Git 或公共图谱。

### 视图与架构文档

- **6 个核心视图**：`/`（**Agent Alpha** + 右侧 **Ticker Graph** 抽屉）、`/screener`（**Screener & Watchlist**）、`/graph`（**Ticker Graph**）、`/schedule`（**Schedule & Pipelines**）、`/skills`（**Playbooks & Skills**）、`/settings`（**Settings & Connectors**）。
- **架构与设计蓝图**：请参阅 [架构与工程蓝图（MIGRATION_BLUEPRINT.md）](docs/MIGRATION_BLUEPRINT.md)，其中包含：
  - 开源 `Inversion` Harness 与 [OMDO API](https://omdo.dev/docs/rest-api/) 的 Open-Core 边界设计；
  - `DataProvider` 接口契约与 [OMDO 接口文档](https://omdo.dev/docs/) 核验矩阵；
  - 第一性原理 × 逆向红队 6 阶段引擎与 `logic-chain/v1` / `thesis-contract/v3` 数据契约；
  - 视觉规范请参阅 [DESIGN.md](DESIGN.md)，Agent 协作规范请参阅 [AGENTS.md](AGENTS.md)。
