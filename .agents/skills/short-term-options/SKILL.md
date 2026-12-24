---
name: short-term-options
description: 针对 5–14 DTE 美股与 ETF 短周期期权机会的只读扫描与决策工作流；调用 Python CLI 汇总正股 K 线技术面、ATM Expected Move vs ATR、GEX/Max Pain/OI 增量、短周期异动流向、财报与美国宏观事件雷达，并输出定义风险价差候选，结合新闻核验与 IBKR MCP 最终复核后提交 REVIEW_AND_APPROVE。
---

# Short-Term Options（5–14 DTE 短周期期权只读扫描与决策）

用于在 **5–14 DTE** 窗口内快速评估美股/ETF 短周期波动率定价（Expected Move vs ATR）、技术面趋势与关键价位、期权结构（GEX / Max Pain / OI 分布与增量 / 短周期异动流向）、事件风险雷达及四类定义风险价差（Debit / Credit Spreads）。

## 严格安全边界（STRICT SAFETY BOUNDARY）

1. **只读边界**：
   - `data/short_term_options/` 仅使用 Python 3.12 标准库，不读写本地外部数据库或仓库状态。
   - Moomoo CLI 仅允许执行白名单查询及受控账户/交易命令（`account`、`position`、`order` 含两步 `--execute` 确认、`sim`）；**严禁**修改认证/配置的命令（`auth`、`config`）。
2. **报价与数据真实性**：
   - 严禁编造缺失的双边报价（`bid == 0` / `ask == 0` / 倒挂 / 宽价差 > 10% / `oi < 100` 均如实标记并拒绝）。
   - ATM Straddle 优先使用双边盘口中间价（`quote_quality: "live_two_sided"`）；仅在缺失双边盘口时回退 `last_price` 并附带 `quote_quality: "last_trade_fallback"` 与警告，不得将其当作实时可成交价。
3. **券商下单复核**：
   - 严禁把 Moomoo 期权合约代码当作 IBKR `conId`。若通过 IBKR MCP 下单，必须核对账户持仓与购买力、逐腿确认 `conId` 与实时双边 Bid/Ask 后再通过 `create_order_instruction` 提交 `REVIEW_AND_APPROVE`；若用户明确要求通过 Moomoo CLI / Longbridge MCP / Robinhood MCP 下单，须在对应连接器核对最终盘口、合约参数并由用户确认后再执行。

## 运行扫描命令

在仓库根目录使用 `uv run` 执行（默认 `--as-of` 取 `America/New_York` 当日日期，内置多线程并发 `--workers 4`）：

**大于 6 个标的时，强制采用“两段式快筛 → 精扫”工作流（避免一次性对 15–20 个标的全量拉取期权链导致耗时过长），且始终使用 `--out` 原子落盘 JSON，严禁使用 shell 重定向 `> file.json`（以免 stdout 截断或重定向异常破坏 JSON）：**

```bash
# 第一阶段：极速初筛（仅拉取批量快照 + 波动率概览 + 财报/宏观雷达 + 日线技术面，通常 5–15 秒完成 15–20 标的）
uv run python -m data.short_term_options scan --symbols NVDA,QQQ,AMD,TSLA,... --mode quick --out /tmp/sto_quick.json

# 第二阶段：仅对筛选出的 Top 4–6 活跃候选做全量期权深度扫描（通常 15–35 秒完成）
uv run python -m data.short_term_options scan --symbols NVDA,QQQ,AMD,TSLA --min-dte 5 --max-dte 14 --mode full --out /tmp/sto_full.json
```

常用可选参数：
- `--mode quick|full`：`quick` 为极速预筛（跳过期权链/GEX/Max Pain/OI/60m）；`full`（默认）输出完整期权结构与价差候选。
- `--workers 4`：并发 Moomoo CLI 线程数（默认 `4`；设为 `1` 可退回串行）。
- `--out /tmp/sto.json`：原子写入完整 JSON 到指定路径，同时向 stdout 输出紧凑决策摘要表（避免 stdout 截断或重定向破坏 JSON）。
- `--max-expiries 2`：每个标的最多分析前 2 个符合窗口的 `STANDARD` 到期日（若窗口内无合约，自动降级至最近 `>= 1` DTE 到期日并记录警告）。
- `--max-strikes 24`：每个到期日围绕 ATM 保留的执行价数量上限（默认 `24`）。
- `--format text|json`：未传 `--out` 时的标准输出格式（推荐人类/对话直接阅读时用 `--format text`）。
- `--moomoo-bin /path/to/moomoo`：显式指定 Moomoo CLI 路径（默认依次查找 `--moomoo-bin`、`MOOMOO_BIN`、`PATH`、`~/.moomoo/bin/moomoo`）。
- `--as-of YYYY-MM-DD`：覆盖基准日期（默认美东今日）。

快速读取 `--out` JSON 时请直接使用下列准确字段路径（不要猜键名）：
- `event_risk_radar`: `{ window_start, window_end, earnings: [...], macro_events: [...] }`
- `results[SYM]`: `{ spot, volatility_overview, technicals, gex, max_pain, oi_delta, oi_distribution_top, unusual_option_events, technical_signals, expiry_analyses: [{ expiry_date, dte, atm_strike, straddle_em_usd, straddle_em_pct, atr_dte_est_usd, em_to_atr_ratio, vol_pricing, spreads: [...] }], warnings }`

## 结果判读框架

### 1. Expected Move vs Realized Move & IVP（波动率定价与收租定位）
- `straddle_em_usd` / `straddle_em_pct`：目标到期日 ATM 跨式期权隐含预期波动。
- `scaled_em_085_usd = 0.85 * straddle_em_usd`：常规实现边界参考。
- `realized_em_usd`（按 `rv20_close_to_close` 计算同口径 Straddle 等价已实现波动；缺失时使用 `0.50 * atr_dte_est_usd`）：与 `straddle_em_usd` **同量纲**比较。
- `em_to_realized_ratio`、`vol_pricing` 与 `vol_regime`：
  - `rich_vol_seller_favored`（`em_to_realized_ratio > 1.15`）：期权相对已实现波动偏贵；优先考察 **Bull Put / Bear Call Credit Spread** 或 **Iron Condor**，将卖方执行价放在 `scaled_em_085_usd` 之外并贴近 GEX `call_wall_strike` / `put_wall_strike` 外侧（核查 `wall_alignment`、`credit_to_width_pct`、`natural_price > 0` 与 `ror_pct`）。
  - `elevated_ivp_defined_risk_seller_viable`（即使近期剧烈波动推高 RV20 使 `em_to_realized_ratio <= 1.15`，只要 **`iv_percentile >= 70%`**）：绝对权利金仍处于历史高位，**必须同时评估 GEX Wall 外侧的定义风险 Credit Spread（尤其是宏观事件/财报落地或节假日 Theta 衰减窗口的 IV Crush 机会）**，严禁默认只给出买方价差！
  - `cheap_vol_buyer_favored`（`< 0.90` 且 `IVP < 70%`）：若 `trend_alignment` 与 `rvol` 配合，优先考察 **Bull Call / Bear Put Debit Spread**，重点核查 `be_to_em_ratio <= 1.0` 与 `ror_pct`。
  - `fair_vol_balanced`（`0.90 ~ 1.15` 且 `IVP < 70%`）：中性定价，需更强的技术位突破/回踩确认与 OI/GEX 结构共振。

### 2. 双轨输出、通俗命名与盘前跳空校准原则
- **强制双轨评估**：每次扫描必须分别明确给出 **(A) 买方价差（买 Call / 买 Put 价差）** 与 **(B) 卖方收租（卖 Put 收租价差 / 卖 Call 收租价差 / 双向收租铁鹰 / 日历价差）** 两类结论；若当下确实无合适收租机会（如盘前点差过宽、24 小时内有未定价重大二元宏观/财报、或 `Credit/Width` 与 `natural_price` 不达标），必须用具体数据说明否决原因，绝不可静默忽略卖方。
- **用户可读命名规范**：面向用户的分析正文与 `option-card` **禁用“借方 / 贷方”**，买方统一写 **「买 Call 价差（看涨）」 / 「买 Put 价差（看跌）」**，价格标签写 **`参考净支出`**；卖方统一写 **「卖 Put 收租价差（守支撑）」 / 「卖 Call 收租价差（压阻力）」 / 「双向收租（铁鹰区间）」**，价格标签写 **`参考净收租`**。
- **盘前跳空执行价对齐**：若盘前价格相对前收盘跳空幅度 `> 0.5%`，禁止直接照搬前收盘 ATM 行权价构建 `option-card`（否则开盘即深实值/参数失真），应围绕**盘前最新价**重新锚定 Delta 档位与目标执行价，并注明「盘前指示性结构，待 09:30 ET 开盘用 IBKR MCP 实时双边盘口终审」。

### 3. GEX / Max Pain / OI 增量 / `option-event` 资金流
- **GEX & OI 分布**：`gex.call_wall_strike`、`gex.put_wall_strike` 与 `oi_distribution_top`（首个目标到期日近现货 Top 3 Call/Put OI 执行价）用于定位短期磁吸位、支撑/阻力墙及收租防线边界。
- **Max Pain**：`max_pain` 提示 5–14 DTE 临近到期时的钉住风险（Pin Risk），评估买方价差目标价是否受 Max Pain 牵制。
- **OI 增量（`oi_delta`）**：已自动跳过清算前末日全零行，结合 `call_oi_delta`、`put_oi_delta` 与 `pcr_oi` 观察隔夜多空持仓增减。
- **异动流向（`unusual_option_events`）**：重点关注 `is_short_term == true`（`dte <= 14`）且 `is_high_vo == true`（`vo_ratio >= 1.0`）的高成交额单，交叉验证 `technical_signals` 与 `rvol`。

### 4. 流动性门禁（`liquidity_ok` / `liquidity_issues`）
- 任一腿存在 `bid <= 0`、`ask <= 0`、倒挂、宽点差（`spread_pct > 10.0%` 且绝对点差 `> $0.10`）或 `oi < 100`，`liquidity_ok` 为 `false` 并列出具体原因。不得忽略流动性拒绝直接下单。

### 5. 事件风险雷达与外部新闻核验
- 检查 `event_risk_radar` 中的 `earnings`（按 Moomoo <= 7 天分段拉取并匹配目标标的）与美国重点宏观日程（`CPI`、`PPI`、`FOMC`、`Nonfarm/Payrolls`、`PCE`、`GDP`、`Powell/Fed`、`ISM`、`Retail Sales`、`Unemployment` 或 `star >= 3`）。
- 发现 `vol_pricing == "rich"`、高 `rvol` 或大额 `option-event` 时，务必配合以下只读消息源交叉验证催化原因：
  - **Agy 网页搜索**（`search_web`）检索最新公司公告、研报评级、产业链新闻或宏观预期变化；
  - **Moomoo 个股新闻**（注意必须使用 `--symbol` 参数，不可位置传参）：
    ```bash
    moomoo news-by-security --symbol US.NVDA --page-size 10 --format json
    ```

## 三路退出规则（3-Way Exit Rules）

5–14 DTE 期权 Theta 衰减快、Gamma 敏感度高，入场前必须明确三条退出路径：

1. **止盈退出（Profit Target）**：
   - 买方价差（买 Call / 买 Put 价差）：达到理论最大盈利的 `50%–75%` 或标的触及目标 GEX Wall / 关键技术阻力位时分批平仓落袋。
   - 卖方收租价差（卖 Put / 卖 Call 收租价差）：达到初始净收租权利金的 `50%–65%` 时主动止盈，避免持仓进入到期周承受非线性尾部风险。
2. **止损退出（Stop Loss / Thesis Invalidation）**：
   - 买方价差：权利金亏损达入场支出 `40%–50%`，或正股收盘跌破入场依据的 EMA9/EMA20 及 60m 关键结构位时执行止损。
   - 卖方收租价差：正股有效突破/跌破卖出腿行权价（防线失守），或平仓买回成本达到初始收租的 `1.5x–2.0x`（或触发预设最大亏损预算上限）时果断平仓。
3. **时间与事件退出（Time / Event Stop）**：
   - 若持仓跨过未预期的高星级宏观事件或窗口内财报前 `1` 个交易日（`days_away <= 1`），无明确事件策略授权时提前减仓/平仓；
   - 到期前 `DTE <= 2–3` 天时，若价差仍处于虚值/平值附近（Gamma 急剧放大或接近 Max Pain 钉住区），主动平仓或向下一周期展期，避免到期交割风险。

## IBKR MCP 最终复核与下单流程

1. 调用 **IBKR MCP** 只读工具查询账户实时现金/购买力、当前正股与期权持仓（避免重复暴露或未核对已有期权仓位）。
2. 在 IBKR 精确解析两条腿合约参数（`conId`、`symbol`、`lastTradeDateOrContractMonth`、`strike`、`right`、`multiplier`、`currency`）。
3. 在 IBKR 获取两条腿及组合的最终实时双边 Bid/Ask，确认实际滑点与 Natural / Mid 价仍满足风控要求。
4. 经用户明确下单意图后，调用 `create_order_instruction` 生成限价 Combo 审批指令，由用户在 IBKR Mobile / Client Portal 完成 **`REVIEW_AND_APPROVE`** 最终确认。
