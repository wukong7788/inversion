---
name: weekly-income-options
description: 面向每周稳健收租 $50–$200 目标的 7–14 DTE 纯定义风险卖方期权工作流；优先宽基/避险 ETF（SPY/QQQ/IWM/GLD/TLT）+ 1–2 只无财报高流动星标，调用 Python CLI 收租模式筛查 0.10–0.20 Delta、Put/Call Wall 外侧、单笔最大亏 ≤ $600 的 S/A/B 分级卖方价差与铁鹰组合（含节假日少交易日 Theta 红利与逆极值择时），结合 IBKR MCP 复核后提交 REVIEW_AND_APPROVE。
---

# Weekly Income Options（每周稳健收租 $50–$200 · S/A/B 择时与节假日红利版）

用于在 **7–14 DTE** 窗口内围绕「**逆极值顺风择时 + 节假日短周 Theta 红利 + 定义风险分散拼盘 + 50%–60% 提前落袋**」执行每周稳健卖方收租：通过 **2–4 笔低相关轻仓**实现每周 `$50–$200`，绝不追低强卖 Call、不接飞刀强卖 Put、不做“给券商打工”的低权利金单。

## 严格安全边界与加速约定（STRICT RULES）

1. **只读与定义风险铁律**：
   - `data/short_term_options/` 仅使用 Python 3.12 标准库，不读写本地外部数据库或仓库状态。
   - Moomoo CLI 仅允许白名单查询及受控账户/交易命令（`account`、`position`、`order` 含两步 `--execute` 确认、`sim`）；**严禁**修改认证/配置的命令。
   - **严禁裸卖 Put / 裸卖 Call**：每笔收租单必须带保护腿锁定最大亏损；**严禁以“长期看好”为由扛成接货单**。
2. **本技能已完全自包含（提速核心）**：
   - **无需额外读取** `short-term-options` 或 `moomoo-options` 技能文档；
   - `income` 模式默认优先选择**周五标准周度到期日（`--prefer-friday`）**、高价 ETF（如 `SPY/QQQ`）自动覆盖 `\$5` 整数档行权价、精扫自动跳过收租不需要的 `60m/option-event/oi-dist`，且 `income_candidates` 与 stdout 摘要**已直接内嵌 S/A/B 分级、择时标签、节假日红利与各腿 `bid/ask/delta/oi`**：**扫描完成后严禁再手写临时 Python 脚本翻查 JSON 或二次重扫期权链**。
   - 新闻与宏观预期核验直接使用 **`search_web`**（禁止调用易报参数错的 `moomoo news-by-security`）。
   - 执行工具前**不要输出“正在扫描/正在等待”等过程播报**，等工具全部返回后直接输出最终结构化报告。
3. **券商下单复核**：
   - 严禁把 Moomoo 合约代码当作 IBKR `conId`。经 IBKR MCP 下单前须核对持仓、购买力、逐腿参数与实时双边盘口后提交 `create_order_instruction`；若用户明确指定 Moomoo CLI / Longbridge MCP / Robinhood MCP，须在对应渠道核对盘口并确认后再下单。

## 两段式极速只读扫描工作流

在仓库根目录通过 `uv run` 执行（始终使用 `--out` 原子落盘 JSON，严禁 `> file.json` 重定向）：

```bash
# 第一阶段：全池快筛（ETF 核心池 + 星标，查看 IVP / 1D-5D 涨跌极值 / 财报 / 美股节假日与带时间戳的宏观日程）
uv run python -m data.short_term_options scan --symbols SPY,QQQ,IWM,GLD,TLT,<STARRED_EXTRAS> --profile income --mode quick --out /tmp/sto_income_quick.json

# 第二阶段：严格只对 Top 4–6 活跃且无财报候选运行收租深度精扫（自动优先周五 7–14 DTE，单笔最大亏 <= $600）
uv run python -m data.short_term_options scan --symbols SPY,QQQ,IWM,GLD,TLT,<TOP_1_TO_2> --profile income --min-dte 7 --max-dte 14 --max-loss 600 --mode full --out /tmp/sto_income_full.json
```

快速关注输出字段：
- `event_risk_radar.{earnings, us_holidays, macro_events}`：`us_holidays` 自动列出窗口内 **NYSE 全天休市**（如感恩节、圣诞节、耶稣受难日等）与 **13:00 ET 提前收盘**；`macro_events` 已带精确美东日期与 `HH:MM ET` 时间。
- `income_candidates`：已按 **`grade (S > A > B)` → Put/Call Wall 外侧 → 择时与节假日顺风 → 扣佣周化 RoR → PoP** 排序，已自动剔除财报、流动性不足、`natural_price <= 0` 与佣金磨损超 `25%`（如单手 `< $0.25`）的标的，直接附带 `legs_detail` 与 `net_tp50_after_fee_usd`。

## S / A / B 三级收租筛选标准（核心）

1. **🏆 S 级（最稳首选 · 优先重质量配置，可在单笔 `≤ $600` 下优先选中）**——需同时满足：
   - **择时顺风或节假日短周红利（至少占其一且无逆风）**：
     - **大涨后卖 Call 收租**：标的刚出现单日或短期显著上涨/反抽阻力（`ret_1d >= +1.2%` 或 `>= +0.7×ATR`，或 `ret_5d >= +2.5%` / `RSI14 >= 60`），趁 Call 权利金肥厚在压力上方收租；
     - **急跌回踩支撑卖 Put 收租**：大盘/个股未破长期多头趋势（`trend != bearish`）前提下急跌回踩强支撑（`ret_1d <= -1.2%` 或 `<= -0.7×ATR`、`RSI14 >= 32` 缩量企稳），趁 Put 溢价抬升在支撑下方收租；
     - **美股节假日短周红利（`holiday_theta_tailwind == true`）**：到期日前包含休市日或提前收盘（`holiday_theta_bonus_days >= 1.0` 天，本周有效交易日变少），在相同权利金下承受的市场波动交易日更少，Theta 时间衰减性价比显著提高（注意：仍需严格保留保护腿防节假期间突发隔夜跳空新闻，并核对节前点差）。
   - **硬结构防线**：卖出腿严格位于 **GEX Wall 外侧**（`outside_put_wall` / `outside_call_wall`）且距离现货 **`≥ 1.0× Expected Move`**；
   - **高胜率高性价**：`PoP ≥ 82%`（约 `0.10–0.18 Delta`）、`Credit/Width ≥ 14%`、`IVP ≥ 55%`（铁鹰需 `outside_both_walls`、`PoP ≥ 72%`、`C/W ≥ 20%`、`Mid ≥ $0.60`）；
   - **扣佣真划算**：`liquidity_ok == true`、`natural_price > 0`、单手净收租 **`≥ $0.30`**（`fee_to_tp50_pct <= 25%`）、单笔最大亏 **`≤ $600`**、0 财报避开宏观；
   - **组合加分**：若同时能反向对冲账户现有持仓 Beta（如账户重仓科技多头时，大涨后卖 `SPY/QQQ/IWM` Call 价差），直接锁定本周最稳 S 级头号机会。
2. **🟢 A 级（优质可执行）**：
   - 全风控与扣佣门禁达标（0 财报、流动 OK、单笔亏 `≤ $600`、`PoP ≥ 80%`、单手 `≥ $0.25`、铁鹰 `PoP ≥ 68%`），无显著逆风，但点位处于平盘均值附近、或尚未触发明显“大涨后/急跌后”极值。
3. **🟡 B 级（挂单观察 / 等触发升级）**：
   - 例如标的刚连续大跌进入超卖区却想卖 Call（`bear_call_oversold_bounce_risk`），或略低于 A 级胜率底线：**严禁追着开仓**，只列明**升级触发条件**（如“等反弹 `+1.0%–1.5%` 或反抽阻力后再卖出升级 S/A 级”）。
4. **🚫 剔除标准**：
   - 单手净收租 `< $0.25` 或往返估算佣金占 `TP50 > 25%`（如微利 `$0.08` 债基单）、下跌破位趋势接飞刀（`bull_put_falling_knife_risk`）、未来 14 天有财报、点差 `> 10%` 或 `OI < 100`。

## 预算、术语与机械三路退出

- **轻量定义风险池**：单笔最大亏 `$300–$600`；周内同时 **2–4 笔**低相关收租单，周总风险 **`≤ $2,500`**，同板块 `≤ 1–2` 笔；低波/事件密集无合格机会时宁空仓收 `$0` 不硬凑。
- **通俗措辞（禁用“借方 / 贷方”）**：统一用 **`卖 Put 收租价差（守支撑）`**、**`卖 Call 收租价差（压阻力）`**、**`双向收租（铁鹰区间）`**，价格标签用 **`参考净收租`**，`option-card` 支持 `"grade": "S" | "A" | "B"`（`S` 仅用于最稳首选）。
- **盘前跳空校准**：盘前/盘后最新价偏离收盘 `> 0.5%`（参考 `extended_gap_pct`）时，围绕最新价重新锚定 Delta 档位并标明待 09:30 ET IBKR 实盘盘口终审。
- **三路退出**：(1) 盈利达初始收租 **50%–60%**（扣佣净落袋 `net_tp50_after_fee_usd`）设 GTC 止盈；(2) 买回浮亏达初始收租 **1.5–2.0 倍**或正股放量突破/跌破卖出腿行权价立即止损；(3) 进入 **`≤ 2–3 DTE`** 或高星宏观/财报前 `days_away <= 1` 主动平仓撤离。
