# Inversion

> **Agent 时代的开源投研 Harness ——「Agent Alpha」工作台 × 活体可证伪投研图谱 × 第一性原理与逆向红队引擎**

`Inversion`（致敬芒格 *"Invert, always invert"*）是一个面向 Agent 时代的开源专业投研工作台：将结构化权威市场/SEC 数据完全交给 `omdo` API 底座，端侧聚焦 **Agent Alpha 编排**、**确定性财务复算与原文指纹校验**、**第一性原理 × 逆向红队分析引擎**，以及**可跨季演进的活体投研图谱**。

---

## 核心支柱

1. **Agent Alpha 工作台**（默认首页 `/`）
   - 默认以 **Agy 双独立 Subagent 上下文隔离对抗**作为投研主力引擎，同时支持 Agy / Codex 跨 CLI 编排；
   - 自带 Project 分析剧本、系统提示词、工具调用审计回放与结构化投研渲染卡片（`implied-bar-card`、`hurdle-matrix-card`、`logic-chain-card`、`redteam-card`、`option-card`）。

2. **活体可证伪投研图谱（Living Verifiable Research Graph）**
   - 摒弃一次性、不可追溯的主观长文，核心产出为结构化、跨季演进的 **投资主线（`thesis-contract/v3`）**、**因果逻辑链（`logic-chain/v1`）** 与 **四元证据图谱（`evidence-index/v2`）**；
   - 严格隔离事实（`fact`）、管理层陈述（`management_statement`）、确定性复算（`calculation`）与分析推断（`inference`），任何关键结论均绑定 SEC 原文/电话会 SHA256 逐字摘录与 Python 复算公式。

3. **第一性原理 × 逆向红队分析引擎**
   - 打破传统 Deep Research「工作流结构决定只能算出市场共识平均值」的局限；
   - 固化 **6 阶段工程化分析流水线**：逆向估值门槛拆解（禁用新闻先算隐含预期） → 第一性原理原子方程拆解（信息隔离一手数据源） → 共识剥离与预期差闸门（无明显预期差强制 `NO_EDGE`） → 独立上下文逆向事前验尸红队（默认 Agy 双 Subagent 对抗，可选跨 CLI 对抗） → 前瞻高频信号绑定 → 跨季自动 Diff 复盘。

4. **Open-Core 架构与隐私物理隔离（与 `omdo` API 协同）**
   - **标准化 `DataProvider` 边界**：开源仓库通过 `OmdoProvider`（`https://omdo.dev` HTTP/MCP）与 `FixtureProvider`（离线确定性测试）获取经过质检的 SEC/市场数据，配合端侧按需 `YFinanceMarketProvider` 与本地 `xnys_calendar.py`；
   - **结构化与非结构化协同**：本地通过四道确定性校验闸门验证电话会增量摘录、跨季拆弹进展、产业链读穿与逆向逻辑链；
   - **个人隐私物理隔离**：IBKR 实时持仓、Moomoo 期权扫描、API Key 与个人交易决策永远留在本地 `userData`，绝不进入 Git 或公共图谱。

---

## 视图与架构文档

- **6 个核心视图**：`/`（**Agent Alpha** + 右侧 **Ticker Graph** 抽屉）、`/screener`（**Screener & Watchlist**）、`/graph`（**Ticker Graph**）、`/schedule`（**Schedule & Pipelines**）、`/skills`（**Playbooks & Skills**）、`/settings`（**Settings & Connectors**）。
- **架构与设计蓝图**：请参阅 [架构与工程蓝图（MIGRATION_BLUEPRINT.md）](docs/MIGRATION_BLUEPRINT.md)，其中包含：
  - 开源 `Inversion` Harness 与 `omdo` API 的 Open-Core 边界设计；
  - `DataProvider` 接口契约与 `omdo` API 端点核验矩阵；
  - 第一性原理 × 逆向红队 6 阶段引擎与 `logic-chain/v1` / `thesis-contract/v3` 数据契约；
  - 视觉规范请参阅 [DESIGN.md](DESIGN.md)，Agent 协作规范请参阅 [AGENTS.md](AGENTS.md)。
