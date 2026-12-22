---
name: moomoo-options
description: 使用只读 Moomoo CLI 高速批量查询美股/ETF 行情快照、IV Rank/Percentile、多周期 HV、历史波动率、期权链、批量合约 Greeks/IV/OI、GEX/Max Pain/IV Smile 及基本面/财报日历/新闻；严格禁止在 Moomoo 下单或改撤单，下单与组合确认统一交由 IBKR MCP。
---

# Moomoo Options（只读研究与批量扫描）

使用本机 `moomoo` CLI 进行高速、批量化的美股/ETF 行情、波动率与期权链只读分析，与 **IBKR MCP** 分工协同。

## 严格安全边界（STRICT SAFETY BOUNDARY）

1. **Moomoo CLI 严格限定只读用途**：
   - 仅用于查询：正股/ETF/期权快照、IV Rank / IV Percentile / 多周期 HV、历史 IV vs HV、期权链、批量期权合约快照（Greeks/IV/OI/Bid/Ask）、期权分析（GEX、Max Pain、IV Smile、筛选器）、基本面、盈利预测（estimates）、财报日历（calendar）与新闻（news）。
   - **严禁**在 Moomoo 执行任何下单、改单、撤单、模拟盘或加密货币交易命令：**绝对禁止**调用 `moomoo order`、`moomoo sim`、`moomoo crypto` 或任何修改账户/认证状态的命令（如 `auth login`、`config init`）。
2. **IBKR MCP 负责全部账户、持仓、组合与下单链路**：
   - 账户实时持仓、购买力/保证金、多腿 Combo 合约构造（核对 `conId` / `underlying` / `expiry` / `right` / `strike` / `currency` / `multiplier` / `tradingClass`）、下单前最终双边 Bid/Ask 实时盘口确认，以及审批指令创建（`REVIEW_AND_APPROVE` via `create_order_instruction`）**必须**在 IBKR MCP 完成。
   - **严禁**把 Moomoo 合约代码直接当作 IBKR `conId`。

## 二进制路径与通用约定

- Electron GUI 与子进程已通过 `buildExpandedEnv()` 将 `~/.moomoo/bin` 注入 `PATH`，优先直接调用 `moomoo`。若当前 shell 未命中 `PATH`，使用绝对路径 `$HOME/.moomoo/bin/moomoo`。
- 所有数据查询统一附加 `--format json`，保留原始来源、合约代码与行情时间戳，禁止把抓取时间当作盘口时间。
- 标的格式使用 `US.<TICKER>`（例如 `US.AAPL`、`US.NVDA`）；期权合约使用 `moomoo option chain` 返回的完整合约代码。

## 高速批量工作流（Speed & Batching）

优先用单次批量命令替代串行循环请求：

1. **批量正股/ETF 快照**（一次覆盖全部星标或候选标的）：

   ```bash
   moomoo snapshot US.AAPL US.NVDA US.MSFT --format json
   ```

2. **批量波动率总览**（一次获取 IV Rank、IV Percentile、30/60/90/120/365/1095d 多周期 HV、Put-Call Volume 与 OI）：

   ```bash
   moomoo option-underlying-overview --codes US.AAPL,US.NVDA,US.MSFT --format json
   ```

3. **历史 IV vs HV 对比**（判定 Cheap Vol / Fair Vol / Rich Vol）：

   ```bash
   moomoo option-underlying-his-volatility US.AAPL --format json
   ```

4. **期权链 + 一次性批量合约快照**（先拉取链与候选合约代码，再把多个合约拼入单次 `snapshot` 请求，一次获取 `bid`/`ask`/`volume`、`delta`/`gamma`/`theta`/`vega`/`rho`、`option_implied_volatility`、`option_open_interest`，避免用 IBKR `get_price_snapshot` 逐腿串行轮询）：

   ```bash
   moomoo option chain US.AAPL --format json
   moomoo snapshot <c1> <c2> <c3> ... --format json
   ```

5. **期权专项分析与 K 线 / 异动 / 事件上下文**（按需调用）：
   - IV Smile / GEX / Max Pain：`moomoo option-iv-smile ... --format json`、`moomoo option-gamma-exposure ... --format json`、`moomoo option-max-pain ... --format json`
   - **K 线与历史 K 线（K-lines）**：
     ```bash
     moomoo kline US.NVDA --ktype 2 --num 120 --autype 1 --format json
     moomoo history-kline US.NVDA --ktype 2 --begin-time YYYY-MM-DD --end-time YYYY-MM-DD --autype 1 --format json
     ```
     说明：`--ktype` 支持 `2`=日线、`3`=周线、`6`=5 分钟、`7`=15 分钟、`9`=60 分钟；美股盘前盘后加 `--extended-time 1`。
   - **OI 分布、历史统计与异动流向（OI / Unusual Flow）**：
     ```bash
     moomoo option-trade-interest-distribution US.NVDA --data-type OPEN_INTEREST --format json
     moomoo option-underlying-his-statistic US.NVDA --begin-time YYYY-MM-DD --end-time YYYY-MM-DD --format json
     moomoo option-event --option-market US_SECURITY --symbol US.NVDA --page-size 50 --format json
     moomoo unusual derivatives-activity US.NVDA --format json
     moomoo unusual technical-signals US.NVDA --format json
     ```
     （亦可按需使用 `moomoo unusual capital-flows US.NVDA --format json`。）
   - **新闻与事件日历（News & Event Calendars）**：
     ```bash
     moomoo news-by-security --symbol US.NVDA --page-size 10 --format json
     moomoo earnings-calendar --market US --begin-date YYYY-MM-DD --end-date YYYY-MM-DD --format json
     moomoo economic-calendar-list --market US --begin-date YYYY-MM-DD --end-date YYYY-MM-DD --only-focus --format json
     ```

## 常见陷阱与限频规则（Pitfalls & Rate Limits）

- **`option-iv-smile` 到期日**：务必传入**未来到期日**，避开 0DTE（当日到期）或已过期日期造成的极端偏度噪音。
- **`option-data --view volatility` 参数**：该命令接收**期权合约代码**，不能传入正股代码（如 `US.AAPL`）。
- **`option-underlying-his-statistic` 末日零 OI**：清算前最新交易日可能返回 `"0"` OI，计算 OI 增量（delta OI）时需跳过末尾零值行。
- **`news-by-security` 参数位置**：必须使用 `--symbol US.NVDA`，不能将标的代码作为位置参数传入。
- **`earnings-calendar` 时间跨度**：单次调用 `--begin-date` 至 `--end-date` 最大仅支持 7 天跨度。
- **限频控制（Rate Limits）**：`snapshot` 等快照接口存在约 `60 req/30s` 限频；必须将多只正股或全部候选期权合约合并为单次批量 `snapshot` 调用，禁止在 `for` 循环中逐个请求。
- **数据缺口处理**：盘前/盘后、停牌、零买价（`bid == 0`）、倒挂或宽价差必须如实报告，不得用昨收或不同时间的 `last` 相减充当可成交组合价。
- **进入下单前**：任何通过 Moomoo 筛选出的候选合约或组合，若要生成交易指令，必须先切换 IBKR MCP 复核当前持仓、最终实时 Bid/Ask 与 Combo 参数后，再通过 `create_order_instruction` 提交 `REVIEW_AND_APPROVE`。
