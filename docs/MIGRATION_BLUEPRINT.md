# Inversion 架构与设计蓝图

> **定位**：开源的 Agent 时代专业投研 Harness（**Agent Alpha** 工作台 × **Ticker Graph** 活体可证伪投研图谱 × **第一性原理 × 逆向红队**引擎），对接 `omdo` API 权威数据底座。

---

## 1. 核心定位与设计支柱

### 1.1 架构分层（Open-Core Harness × `omdo` API）

| 组件 | 职责定位 |
| --- | --- |
| **Inversion Harness（开源端侧）** | 致敬查理·芒格 *"Invert, always invert"*。聚焦 **Agent Alpha** 多智能体编排、本地确定性财务复算与原文指纹校验、第一性原理拆解、独立上下文逆向红队证伪、活体图谱渲染与可选本地连接器（IBKR MCP / Moomoo CLI）。 |
| **`omdo` API（权威结构化数据底座）** | 统一承担 SEC XBRL/20-F 规范化财报、8-K 事件流、13F 机构持仓、FX 汇率与 BYOK 估值计算；客户端无需维护重型本地爬虫、本地数据库或代际同步 GC。 |
| **端侧按需辅助模块** | 通过隔离的 `YFinanceMarketProvider` 按需获取美股日线与实时报价（喂给 `omdo` 无状态 BYOK 估值），并通过纯 stdlib `xnys_calendar.py` 计算 NYSE 交易日历与半日市。 |

### 1.2 两大不可妥协的核心思想支柱

1. **Agent 时代的活体可证伪投研图谱（Living Verifiable Research Graph）**
   - 传统研究报告的基本单元是“一次性主观长文”，存在四大结构性缺陷：**数字不可自动对账、跨季度不追责、观点同质化、外部 AI Agent 无法直接作为结构化状态消费**。
   - **Inversion** 的基本单元是每个标的与产业主线的 **活体可证伪投研图谱**：由「原文指纹化电话会增量摘录 + 跨季主线与拆弹矩阵（`Hurdles`）+ 四元证据图谱（`evidence-index/v2`）+ 逆向因果逻辑链（`logic-chain/v1`）」构成。既能渲染为人类高密度阅读视图，也能被 Agent 结构化消费与跨季演进。
2. **打破「工作流结构决定只能算出市场共识平均值」的 Deep Research 陷阱**
   - 常规 Deep Research 往往「先全网搜索 → 整理近几季表现 → 总结共识利好 + 常规风险」，在结构上只能输出**已被股价计价的后视镜共识**。
   - **Inversion** 通过工程化流程（**信息隔离 → 逆向估值门槛反推 → 第一性原理原子方程 → 共识剥离预期差闸门 → 独立上下文红队事前验尸 → 财报前高频领先信号绑定**），强制系统先算清“股价已经要求什么”，再判断“现实与共识的结构性裂口在哪里”，最后用独立上下文红队对自身逻辑做事前验尸。

---

## 2. 系统模块与信息架构

### 2.1 Open-Core 分层图

```mermaid
flowchart LR
  subgraph OSS["开源 Inversion Harness（桌面端 Electron / CLI / Web）"]
    UI["Agent Alpha 首页 + Ticker Graph 图谱\n（结构化卡片：Implied Bar / Hurdle / Logic Chain / Red-Team）"]
    RT["Multi-Agent Runtime\n默认 Agy 双 Subagent 对抗（可选 Agy vs Codex 跨 CLI）\n（Stage 0-5 编排 + 独立红队上下文隔离）"]
    Gate["本地确定性计算 & 校验器\nReverse-DCF / 行业计算 / 证据链与原文指纹校验"]
    Exec["可选私有执行层（永不出本地）\nIBKR MCP / Moomoo CLI / 个人持仓"]
    Client["薄 DataProvider 抽象接口\n默认 OmdoProvider（HTTP/MCP）+ 本地 Fixture 降级"]
    UI <--> RT
    RT <--> Gate
    RT <--> Exec
    RT <--> Client
  end

  subgraph Cloud["omdo API 数据平台（HTTP API + MCP）"]
    API["omdo API Gateway\nSEC XBRL / 20-F / 8-K / 13F / FX / BYOK 估值"]
    Ingest["结构化校验与图谱发布闸门\nSEC 对账 + 原文指纹 + 拓扑校验 + 红队完备度"]
    KG[("Verified Research Graph\n（Opt-in 公共研究图谱）")]
    API <--> KG
    Ingest --> KG
  end

  Client -- "1. 拉取权威 SEC 财务 / 事件 / 13F" --> API
  Gate -- "2. Opt-in 回传脱敏且通过校验的公开图谱" --> Ingest
```

### 2.2 核心视图（收敛至 6 个视图）

| 路由 | 视图名称 | 核心职责 |
| --- | --- | --- |
| `/` | **Agent Alpha** | 主工作台：左侧 Project 剧本与历史会话 + 中间多模型推演流、步骤进度与结构化卡片 + 右侧可滑出 **Ticker Graph 抽屉**（轻量 K 线、当前主线能级、拆弹进度、关键证据与 Kill-Switch）。 |
| `/screener` | **Screener & Watchlist** | 自定义 Watchlist 分组与 `★ Starred` 监控面板：按需 `YFinanceMarketProvider` 日线动量 + `omdo` 批量 BYOK 估值快照 + 内置 **Starred Earnings 定时调度器**（增量检测新财报与 8-K）。 |
| `/graph` | **Ticker Graph** | 活体投研图谱驾驶舱：按标的或跨标的 `thesis_key` 查看 Stage 0 定价结论标尺、分部同业对标矩阵、跨季 `Hurdle` 拆弹热力泳道、可展开的四元证据溯源与因果 DAG。 |
| `/schedule` | **Schedule & Pipelines** | 多流水线自动化调度面板：支持并发控制、分轨手动触发、实时日志与草稿批量发布审核。 |
| `/skills` | **Playbooks & Skills** | 管理第一性原理分析模板、行业专家方法论（SaaS / Big Tech 等）、逆向红队提示词与可选期权/券商技能开关。 |
| `/settings` | **Settings & Connectors** | `OMDO_API_KEY` 配置、Agent CLI / 模型切换、本地可选连接器（IBKR OAuth / Moomoo CLI）状态检测与安全凭据管理（`0600` + `safeStorage`）。 |

### 2.3 `DataProvider` 抽象接口边界

`Inversion` 内部确定性 Python 模块与前端 Server Loader 统一通过薄接口 `DataProvider` 获取标准 Pydantic/JSON 模型，并显式保留 `OK` / `EMPTY` / `MISSING` / `UNSUPPORTED_FORM` / `TRANSIENT_FAILURE` / `PERMANENT_FAILURE` 状态：

- **`OmdoProvider`（默认一等公民）**：通过 `OMDO_API_KEY` 调用 `omdo` HTTP API（`https://omdo.dev`），支持本地短周期缓存。
- **`FixtureProvider`（离线测试与无网单测）**：用于 CI/CD 与开源开发者的确定性测试，使用脱敏 JSON 快照运行全部检验门禁。
- **可选社区 BYOK 适配器（扩展接口）**：开放 `DataProvider` Protocol，允许开发者实现自定义本地数据源适配器。

---

## 3. `omdo` API 与端侧能力矩阵（对齐 `OMDO v0.10.7`）

> **边界原则**：`omdo` 服务端提供公域 SEC/FX/13F 结构化数据与 **BYOK `share_price`/`prices` 无状态估值**；Inversion 端侧通过隔离的 `YFinanceMarketProvider` 按需获取美股日线与现价（喂给 `omdo` BYOK），通过纯 stdlib `xnys_calendar.py` 计算 NYSE 交易日历，并保留可选 Moomoo CLI / IBKR MCP 负责实盘期权链与账户快照。

### 3.1 核心结构化数据与端侧职责

| 能力域 | 路由 / 端侧归属 | 契约要求 | 状态 |
| --- | --- | --- | --- |
| 美股/ETF 复权与未复权日线 | **端侧按需 `YFinanceMarketProvider`** | 仅按需拉取；保留 `adj_close`、`source_timestamp`、有限数校验，空序列返回 `EMPTY` | `[x]` 已就绪 |
| 外汇汇率日线 | **`omdo`** `GET /v1/fx/rates` | PIT 历史汇率（`as_of`、`available_at_utc`） | `[x]` 已就绪 |
| BYOK 估值分母、比率与现价倍数 | **`omdo`** `GET /v1/companies/{symbol}/snapshot`、`GET /v1/companies/{symbol}/ratios`、`GET /v1/peers/compare`、`POST /v1/batch/snapshots` | 最新年报 + 近 4 季 + strict 4Q TTM + 27 项纯 SEC 比率 + BYOK `valuation` 及 20-F ADR 熔断 | `[x]` 已就绪 |
| Ticker ↔ CIK 检索 | **`omdo`** `GET /v1/companies/search?q=...` | 返回 `(symbol, cik, entity_name)` | `[x]` 已就绪 |
| 财报、修正申报与 8-K 事件流 | **`omdo`** `GET /v1/filings/recent`、`GET /v1/companies/{symbol}/restatements`、`GET /v1/companies/{symbol}/events`、`GET /v1/events/8k` | 支持 `10-K/A` `10-Q/A` `Decimal` Diff、QC 告警及 8-K（`Item 2.02`/`4.02`/`5.02`） | `[x]` 已就绪 |
| 标准化季度核心损益（Canonical） | **`omdo`** `GET /v1/companies/{symbol}/financials`（`period=quarterly`, `view=verifiable`） | 返回 `revenue_usd`、`gross_profit_usd`、`operating_income_usd`、`eps_diluted_usd`、20-F `/adr`、strict 4Q TTM 及 `FilingProvenance` / `xbrl_tag` | `[x]` 已就绪 |
| 全口径 10-K/10-Q 三表原始与衍生明细 | **`omdo`** `GET /v1/companies/{symbol}/income-statements`、`/balance-sheets`、`/cash-flows` | 覆盖 `ocf_usd`、`capex_usd`、`fcf_usd`、`sbc_usd`、`cash_and_equivalents_usd`、`total_debt_usd`、`diluted_shares` 等，支撑 ROIC、FCF 与 Stage 0 Reverse-DCF | `[x]` 已就绪 |
| 确定性财报事实对账 | **`omdo`** `POST /v1/audit/claim` + `POST /v1/qc/fundamentals` | 精确 `Decimal` 返回 `MATCH` / `SCALE_MISMATCH` / `SIGN_MISMATCH` / `MISMATCH` + `FilingProvenance` | `[x]` 已就绪 |
| 美股 NYSE 交易日历与 DTE 计算 | **本地确定性 `src/data_provider/xnys_calendar.py`** | 返回 `America/New_York` 交易日序列及 13:00 ET 半日市/全天休市标记，零网络依赖 | `[x]` 已就绪 |
| 精选 13F 机构持仓聚合 & ETF N-PORT 穿透 | **`omdo`** `GET /v1/institutions/search`、`/holdings`、`/institutional-holders` | 含 QoQ 股数变动（`NEW`/`INCREASED`/`DECREASED`/`UNCHANGED`）与权重，直接服务 Stage 1/4 | `[x]` 已就绪 |

### 3.2 扩展研究能力规划

| 增强能力 | 规划端点 / 承接方式 | 投研价值 | 状态 |
| --- | --- | --- | --- |
| **事件聚类新闻** | `GET /v1/news/clusters?symbol=...`（当前先以 `omdo` `8-K` + Stage 2 搜索承接） | 与标的 Thesis/Hurdle 关联的事件聚类 | `[ ]` 规划中 |
| **台湾产业链高频月度营收** | `GET /v1/supply-chain/taiwan-monthly` | 半导体/AI 算力链财报前高频领先信号 | `[ ]` 规划中 |
| **历史估值分位与波动率摘要** | `GET /v1/market/us/valuation-history` | 历史分位与期限结构上下文 | `[ ]` 规划中 |

### 3.3 非结构化投研数据反哺与四道校验闸门

任何用户从 `Inversion` 选择 Opt-in 公开提交的研究产物，在入库前必须通过以下四道确定性校验，且个人持仓、账户资金与私有笔记永远隔离在本地 `userData`：

1. **原文指纹摘录校验**（`earnings_context.py`）：所有引用必须连续匹配已抓取文本的原始字节 SHA256 指纹；
2. **SEC 事实自动核账**（`earnings_fact_check.py` + `omdo` Canonical）：声明的 GAAP 数字与期间若与 `omdo` SEC 权威事实冲突，直接拒收；
3. **证据引用拓扑校验**（`evidence_index.py`）：不允许无 `source_ids` 支撑的 `fact`，不允许无 `input_ids` 的 `calculation`；
4. **反忽悠与逆向完备度校验**：营收占比 `< 10%` 严禁评为 S 级；必须存在具体可证伪的 `kill_switches` 与量化阈值，严禁泛泛套话。

---

## 4. 核心投研引擎设计 —— 第一性原理 × 逆向红队 6 阶段流水线

### 4.1 为什么常规 Deep Research 工作流容易流于共识

1. **检索回音壁**：第一步就全网搜索研报/博客/新闻 → 读入的 90% 是已被价格充分计价的二三手共识；
2. **后视镜陷阱**：用大量篇幅复述过去几个季度为什么 Beat，却不反算“当前市值已经透支了未来几年多少增长”；
3. **顺从式论证**：预设看多方向后只找支持证据，结尾敷衍三条“宏观经济、行业竞争、估值波动”套话风险；
4. **缺失物理与会计守恒**：轻信宏大 TAM 故事，不核算产能约束、客户 ROI 回本周期以及 CapEx 对应的未来折旧压力。

### 4.2 6 阶段工程化分析流水线

```mermaid
flowchart TD
  S0["Stage 0: 逆向估值拆解\nPython 确定性反推当前股价 Implied Bar\n（本阶段禁用网络搜索）"]
  S1["Stage 1: 第一性原理原子拆解\n仅喂 omdo 一手 SEC / 电话会原文 / 供应链\n物理量 × ASP × 产能瓶颈 × 客户 ROI"]
  S2["Stage 2: 共识剥离 & 预期差闸门\n对照：市场叙事 vs 底层现实 vs 预期差\n无显著预期差 -> 强制 NO_EDGE"]
  S3["Stage 3: 独立上下文红队事前验尸\n默认 Agy 双 Subagent 对抗（可选跨 CLI）\n假设 24 个月后腰斩，定位断裂原子方程"]
  S4["Stage 4: 编译活体逻辑链 logic-chain/v1\n绑定财报前高频领先信号 + 定量 Kill-Switch"]
  S5["Stage 5: 跨季自动 Diff 复盘 & 决策表达\n新财报/信号触发自动记分 + 同业赔率比较"]

  S0 --> S1 --> S2
  S2 -- "通过预期差闸门" --> S3 --> S4 --> S5
  S2 -- "共识已充分计价" --> EndNoEdge["输出：NO_EDGE / 观望（归档观察阈值）"]
```

- **Stage 0 — 逆向估值拆解（`reverse_expectations.py` · 禁止先搜新闻）**
  - 先拉取 `omdo` 权威财务与当前市值/EV，用确定性 Python 脚本反推：**以当前股价买入，市场隐含了未来 3–5 年怎样的营收 CAGR、稳态营业利润率、CapEx/营收强度与 ROIC**（Implied Bar）。
  - **两阶段再投资稳态收敛模型与护栏**：显式预测期净再投资率 `(CapEx - D&A) / Rev` 线性收敛至永续稳态 `g / ROIC_terminal`（默认 `terminal_roic_pct = 22.0`），严禁将峰期 CapEx 剪刀差永久冻结带入终值；通过 4 角点组合计算第一性原理 `fair_ev_band_usd_b` / `fair_price_band_usd` 与五档定价定位 `valuation_verdict`。
- **Stage 1 — 第一性原理原子拆解（信息隔离，仅输入一手原料）**
  - 本阶段严禁检索卖方观点与财经评论，只输入 `omdo` 一手数据（SEC 财报、分部数据、应收/存货/递延收入、原文电话会、供应链月度数据）。
  - 拆解至物理与单位经济方程：需求方程（`出货量/席位数 × 渗透率/稼动率 × ASP`）、供给瓶颈校验、二阶客户 ROI 经济学、会计守恒校验（SBC 稀释、折旧滞后潮等）。
- **Stage 2 — 共识剥离与预期差闸门（Variant Perception Gate）**
  - 仅在此时引入市场一致预期与舆论叙事，强制对照：主流叙事（Consensus）、底层现实（First-Principles Reality）与结构性预期差机制（Variant Perception）。
  - **反水货闸门**：无法给出有据可查的结构性预期差时，**强制输出 `NO_EDGE / 观望`**。
- **Stage 3 — 独立上下文逆向事前验尸红队（Inversion Pre-Mortem）**
  - 默认采用 Agy 双独立 Subagent（**Builder Subagent** vs 完全隔离上下文的 **Red-Team Subagent**），可选 Agy vs Codex 跨 CLI 对抗，禁止同上下文自我批判。
  - 要求精确定位原子方程断裂变量与定量触发阈值，直接写入 `kill_switches` 与 `hurdles`。
- **Stage 4 — 编译活体可证伪逻辑链（`logic-chain/v1`）与前瞻信号**
  - 绑定下一次财报前可观测的高频领先指标与定量 `kill_switches`。
- **Stage 5 — 跨季自动 Diff 复盘与机会成本排序**
  - 新财报或信号到达时自动比对历史主线与逻辑链，追踪拆弹进展与胜率记分。

### 4.3 数据契约与 Agent Alpha 卡片

1. **`thesis-contract/v3`**：保留 `hurdle_trajectories`、`revenue_share_pct < 10%` 禁止 S 级红线、`non_thesis_context`、`thesis_key`；新增 `implied_expectations`、`variant_perception`、`kill_switches`、`peer_benchmarks`、`logic_chain_ref`。
2. **`logic-chain/v1`**：`nodes`、`edges`、`leading_signals`、`kill_switches`、`post_mortem_history`。
3. **Agent Alpha 结构化卡片**：`implied-bar-card`、`hurdle-matrix-card`、`logic-chain-card`、`redteam-card`、`option-card`。

---

## 5. 演进路线与验收基线

- [x] **Phase 0–1（基建与数据通道 — 已完成）**：完成 `Inversion` Electron + **Agent Alpha** 骨架、`OmdoProvider`（对齐 `https://omdo.dev`）与端侧 `YFinanceMarketProvider` + 本地 `xnys_calendar.py`；完成收敛版 `reverse_expectations.py`、`thesis-contract/v3`、`logic-chain/v1`、`narrative/v1`、`pipeline_detector.py` 与 `GOOGL` 标杆数据。
- [x] **Phase 2（UI 收敛与卫生门禁 — 已完成）**：收口核心视图、完善开源卫生脱敏检查及全量非浏览器测试（`v0.1.0`）。
- [ ] **Phase 3（图谱驾驶舱与生态协同 — 推进中）**：`/graph`、`/screener`、`/schedule` 持续完善，待打通 `omdo` Opt-in 公共图谱同步接口与更多标的实战覆盖。
