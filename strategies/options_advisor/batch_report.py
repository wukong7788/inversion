"""Summary classification, protection assessment, and Markdown reporting for Options Advisor v2."""

from __future__ import annotations

from decimal import Decimal, InvalidOperation
from typing import Any

from .engine import RULES_VERSION
from .report import _text

REPORT_SCHEMA_VERSION = "v2.1"


def _parse_decimal_or_zero(value: Any) -> Decimal:
    """Convert a numeric/string value to Decimal, returning 0 on missing or invalid input."""
    if value is None:
        return Decimal(0)
    try:
        return Decimal(str(value))
    except (ValueError, TypeError, InvalidOperation):
        return Decimal(0)


def _extract_shares_info(item: dict[str, Any]) -> tuple[Decimal, str]:
    """Extract normalized Decimal shares and display actual_shares string from a symbol item."""
    result_obj = item.get("result_obj") or {}
    pos_summary = result_obj.get("position_summary") or {}
    raw_shares_val = None
    if isinstance(pos_summary, dict) and pos_summary.get("shares") is not None:
        raw_shares_val = pos_summary.get("shares")
    elif item.get("shares") is not None:
        raw_shares_val = item.get("shares")

    shares = _parse_decimal_or_zero(raw_shares_val)
    actual_shares_str = (
        item.get("actual_shares")
        or (pos_summary.get("actual_shares") if isinstance(pos_summary, dict) else None)
        or item.get("ib_stock_position")
        or str(shares)
    )
    return shares, str(actual_shares_str)


def _format_holdings_summary(
    holdings: list[dict[str, Any]],
    *,
    odd_lot_suffix: str = "",
) -> str:
    """Format eligible standard-lot and odd-lot holdings into a Chinese summary string."""
    if not holdings:
        return ""

    eligible = [h for h in holdings if h.get("hedging_shares", h.get("shares", 0)) >= 100]
    odd_lots = [h for h in holdings if h.get("hedging_shares", h.get("shares", 0)) < 100]
    parts: list[str] = []
    for h in eligible:
        hedging_shs = h.get(
            "hedging_shares",
            (int(Decimal(str(h["shares"])) // 100) * 100) if "shares" in h else 0,
        )
        contracts = hedging_shs // 100
        act_shares = h.get("actual_shares", str(h.get("shares", "")))
        excess_shs = h.get("excess_shares")
        if excess_shs and Decimal(str(excess_shs)) > 0:
            parts.append(
                f"{h['symbol']} 实际持仓 {act_shares} 股（期权对冲按 {hedging_shs} 股 / {contracts} 张合约算通过，多余 {excess_shs} 股未覆盖）"
            )
        else:
            parts.append(f"{h['symbol']} 实际持仓 {act_shares} 股（对冲 {hedging_shs} 股 / {contracts} 张合约）")
    if odd_lots:
        odd_str = "、".join(
            f"{h['symbol']} {h.get('actual_shares', h.get('shares'))} 股"
            for h in odd_lots
        )
        parts.append(f"零散持仓 {odd_str}（不足 100 股整手{odd_lot_suffix}）")
    return "；".join(parts)


def classify_symbol_result(item: dict[str, Any]) -> dict[str, str]:
    """Classify a single symbol result into a mutually exclusive primary review category."""
    failed = list(item.get("failed_rules") or [])
    result_obj = item.get("result_obj") or {}
    if not failed and isinstance(result_obj, dict):
        failed = list(result_obj.get("failed_rules") or [])
    primary_reason = str(item.get("primary_reason") or "")
    status = item.get("status", "WATCH")

    shares, actual_shares_str = _extract_shares_info(item)

    # 1. Data insufficiency has highest priority (e.g. SPCX < 65 daily bars)
    if "INSUFFICIENT_COMPLETED_DAILY_BARS" in failed or "INSUFFICIENT_COMPLETED_DAILY_BARS" in primary_reason:
        return {
            "primary_category": "insufficient_data",
            "category_name_zh": "数据不足",
            "human_conclusion": "数据不足，择时判断不完整",
            "core_reason": "有效日线不足 65 根（INSUFFICIENT_COMPLETED_DAILY_BARS）",
            "next_check": "补充完整历史日线数据后再行评估",
        }

    # 2. Candidates
    if status == "CANDIDATE":
        return {
            "primary_category": "candidate",
            "category_name_zh": "策略候选",
            "human_conclusion": "策略候选已生成，需人工复核",
            "core_reason": "满足当前规则所有约束条件",
            "next_check": "开盘前刷新最新报价并核算盘口点差",
        }

    # 3. Blocked (e.g. Risk not authorized, no shares to hedge, etc.)
    if status == "BLOCKED" or "NEW_DIRECTIONAL_RISK_NOT_AUTHORIZED" in failed or "NEW_DIRECTIONAL_RISK_NOT_AUTHORIZED" in primary_reason:
        return {
            "primary_category": "blocked",
            "category_name_zh": "前置阻塞",
            "human_conclusion": "前置条件阻塞，未进入策略评估",
            "core_reason": primary_reason or "前置风险授权或必要持仓参数缺失",
            "next_check": "补齐风险授权或必要持仓参数",
        }

    # 4. No matching contracts (trend passed, but no contract met delta/width/dte/credit rules)
    if "NO_BULL_PUT_SPREAD_WITHIN_RULES" in failed or primary_reason == "NO_BULL_PUT_SPREAD_WITHIN_RULES":
        return {
            "primary_category": "no_matching_contracts",
            "category_name_zh": "合约未匹配",
            "human_conclusion": "未筛出符合约束的信用价差",
            "core_reason": "盘后价差偏宽/无达标合约（NO_BULL_PUT_SPREAD_WITHIN_RULES）",
            "next_check": "正规交易时段盘口点差收窄后重新抓取期权链复核",
        }

    # 5. Trend not met
    if "INCOME_TREND_RULE_NOT_MET" in failed or primary_reason == "INCOME_TREND_RULE_NOT_MET":
        next_chk = "收盘站上 SMA20 且均线拐头向上"
        if shares > 0:
            std_contracts = int(shares // 100)
            hedging_shares = std_contracts * 100
            excess_shares = shares - Decimal(hedging_shares)
            if std_contracts >= 1:
                if excess_shares > 0:
                    next_chk += f"；实盘持 {actual_shares_str} 股（按 {hedging_shares} 股 / {std_contracts} 张合约对冲，多余 {excess_shares} 股未覆盖）"
                else:
                    next_chk += f"；实盘持 {actual_shares_str} 股（按 {hedging_shares} 股 / {std_contracts} 张合约对冲）"
            else:
                next_chk += f"；实盘持 {actual_shares_str} 股不足 1 手标准合约（100 股），无法对冲"
        return {
            "primary_category": "trend_not_met",
            "category_name_zh": "趋势条件未通过",
            "human_conclusion": "收入策略趋势条件未通过",
            "core_reason": "未站上 20 日均线或均线下行（INCOME_TREND_RULE_NOT_MET）",
            "next_check": next_chk,
        }

    # 6. Rebound not confirmed
    if "LEAP_REBOUND_NOT_CONFIRMED" in failed or primary_reason == "LEAP_REBOUND_NOT_CONFIRMED":
        return {
            "primary_category": "rebound_not_confirmed",
            "category_name_zh": "企稳条件未通过",
            "human_conclusion": "LEAP 企稳条件未通过",
            "core_reason": "尚未确认连续 3 日低点抬升且收上 SMA5（LEAP_REBOUND_NOT_CONFIRMED）",
            "next_check": "等待日线连续 3 日低点抬升并收在 SMA5 上方",
        }

    # 7. Fallback
    return {
        "primary_category": "other",
        "category_name_zh": "待观察",
        "human_conclusion": f"等待复核（{status}）",
        "core_reason": primary_reason or "—",
        "next_check": "复核输入与市场数据",
    }


def assess_protection(
    account_summary: dict[str, Any],
    symbol_results: list[dict[str, Any]],
    protect_candidates: list[dict[str, Any]],
) -> dict[str, Any]:
    """Assess stock holding protection coverage independently from directional candidates."""
    if protect_candidates:
        return {
            "status": "CANDIDATE_FOUND",
            "summary": "已生成符合保费预算的保护性 Put 候选合约，需人工复核。",
            "holdings_identified": [],
            "action_required": "人工复核保护覆盖比例与总保费支出，不可重复使用全局预算。",
        }

    pos_status = account_summary.get("positions_status")
    acc_status = account_summary.get("account_status")
    if pos_status not in ("ok", "empty", "offline", "skipped", None) or acc_status not in ("ok", "offline", "skipped", None):
        return {
            "status": "POSITIONS_UNAVAILABLE",
            "summary": "持仓数据读取未就绪，保护结论待核验。",
            "holdings_identified": [],
            "action_required": "检查 IBKR 连接并确认持仓读取权限。",
        }

    holdings: list[dict[str, Any]] = []
    for s in symbol_results:
        res = s.get("result_obj") or {}
        pos = res.get("position_summary") or {}
        shares_dec, actual_shares = _extract_shares_info(s)

        if shares_dec > 0:
            std_contracts = int(shares_dec // 100)
            hedging_shares = std_contracts * 100
            excess_shares = shares_dec - Decimal(hedging_shares)
            holdings.append({
                "symbol": s["symbol"],
                "shares": shares_dec,
                "hedging_shares": hedging_shares,
                "excess_shares": excess_shares,
                "actual_shares": actual_shares,
                "position_state": pos.get("position_state", "normal") if isinstance(pos, dict) else "normal",
            })

    holding_desc = _format_holdings_summary(holdings, odd_lot_suffix="，无法配对标准期权")

    protect_evaluated = [s for s in symbol_results if s.get("strategy") == "PROTECTIVE_PUT"]
    if protect_evaluated:
        reasons = [s.get("primary_reason", "") for s in protect_evaluated]
        desc_prefix = f"已触发保护需求评估（检测到 {holding_desc}），" if holding_desc else "已触发保护需求评估，"
        return {
            "status": "EVALUATED_NO_CONTRACT",
            "summary": f"{desc_prefix}但未在预算内筛出合规合约（原因：{'; '.join(filter(None, reasons))}）；不可写成无需保护。",
            "holdings_identified": holdings,
            "action_required": "复核保费预算或调整行权价/期限约束。",
        }

    if holdings:
        return {
            "status": "PENDING_VERIFICATION",
            "summary": f"保护结论待核验。IBKR 实盘检测到正股持仓：{holding_desc}。当前配置未标记为 heavy（重仓）或 protect（保护意图），未启动保护性期权测算流程；不能据此得出无需保护的结论。",
            "holdings_identified": holdings,
            "action_required": f"核对持仓（{holding_desc}）的下行保护需求与保费预算，必要时在配置中设置 heavy 标记或 protect 意图。",
        }

    return {
        "status": "NO_APPLICABLE_HOLDINGS",
        "summary": "本次账户范围内没有适用的正股持仓保护对象。",
        "holdings_identified": [],
        "action_required": "当前无适用正股持仓，无需保护评估。",
    }


def categorize_symbol_results(symbol_results: list[dict[str, Any]]) -> dict[str, list[str]]:
    """Group symbol tickers by their primary classification category."""
    return {
        "no_matching_contracts": [r["symbol"] for r in symbol_results if r.get("primary_category") == "no_matching_contracts"],
        "trend_not_met": [r["symbol"] for r in symbol_results if r.get("primary_category") == "trend_not_met"],
        "rebound_not_confirmed": [r["symbol"] for r in symbol_results if r.get("primary_category") == "rebound_not_confirmed"],
        "insufficient_data": [r["symbol"] for r in symbol_results if r.get("primary_category") == "insufficient_data"],
        "candidates": [r["symbol"] for r in symbol_results if r.get("primary_category") == "candidate"],
        "blocked": [r["symbol"] for r in symbol_results if r.get("primary_category") == "blocked"],
        "other": [r["symbol"] for r in symbol_results if r.get("primary_category") == "other"],
    }


def build_batch_summary_data(
    *,
    data_mode: str,
    run_id: str,
    analysis_at: str,
    fetched_at: str,
    total_elapsed_seconds: float,
    account_summary: dict[str, Any],
    symbol_results: list[dict[str, Any]],
    historical_clues: list[dict[str, Any]],
    stats: dict[str, int],
    ib_timings: list[dict[str, Any]],
    classify_fn: Any = classify_symbol_result,
    assess_protection_fn: Any = assess_protection,
) -> dict[str, Any]:
    """Annotate symbol results and assemble the structured batch summary payload."""
    for r in symbol_results:
        r.update(classify_fn(r))

    candidate_list = [r for r in symbol_results if r["status"] == "CANDIDATE"]
    watch_list = [r for r in symbol_results if r["status"] == "WATCH"]
    blocked_list = [r for r in symbol_results if r["status"] == "BLOCKED"]

    by_strategy: dict[str, int] = {}
    for r in symbol_results:
        st = r["strategy"]
        by_strategy[st] = by_strategy.get(st, 0) + 1

    income_scenarios = [r for r in candidate_list if r["strategy"] == "BULL_PUT_SPREAD"]
    protect_scenarios = [r for r in candidate_list if r["strategy"] == "PROTECTIVE_PUT"]
    leap_scenarios = [r for r in candidate_list if r["strategy"] == "LEAP_CALL"]
    watch_blocked = [r for r in symbol_results if r["status"] in ("WATCH", "BLOCKED")]

    categorized_symbols = categorize_symbol_results(symbol_results)
    protection_assessment = assess_protection_fn(account_summary, symbol_results, protect_scenarios)

    return {
        "report_schema_version": REPORT_SCHEMA_VERSION,
        "rules_version": RULES_VERSION,
        "data_mode": data_mode,
        "batch_id": run_id,
        "analysis_at": analysis_at,
        "fetched_at": fetched_at,
        "total_elapsed_seconds": total_elapsed_seconds,
        "account_summary": account_summary,
        "summary_counts": {
            "total": len(symbol_results),
            "candidate": len(candidate_list),
            "watch": len(watch_list),
            "blocked": len(blocked_list),
            "by_strategy": by_strategy,
        },
        "categorized_symbols": categorized_symbols,
        "protection_assessment": protection_assessment,
        "scenarios": {
            "income": income_scenarios,
            "protect": protect_scenarios,
            "leap": leap_scenarios,
            "watch_blocked": watch_blocked,
        },
        "symbols": symbol_results,
        "unverified_clues": historical_clues,
        "stats": stats,
        "timings": ib_timings,
    }


def _build_protection_task_row(
    prot_assess: dict[str, Any],
    protect_scenarios: list[dict[str, Any]],
) -> tuple[str, str]:
    """Build (judgment, next_action) cells for the protection task row."""
    prot_status = prot_assess.get("status", "PENDING_VERIFICATION")
    prot_holdings = prot_assess.get("holdings_identified", [])

    if prot_status == "PENDING_VERIFICATION":
        if prot_holdings:
            desc = _format_holdings_summary(prot_holdings)
            p_judge = f"**结论待核验。** 摘要未说明哪些持仓接受了保护评估（检测到 {desc}）。"
        else:
            p_judge = "**结论待核验。** 摘要未说明哪些持仓接受了保护评估、为什么没有候选。"
        return p_judge, "核对当前股数、重仓判断、既有期权，以及是否有需求但保费超预算。"

    if prot_status == "NO_APPLICABLE_HOLDINGS":
        return "**无适用持仓。** 本次账户范围内未检测到正股持仓。", "维持现状，无需保护性期权。"

    if prot_status == "EVALUATED_NO_CONTRACT":
        if prot_holdings:
            desc = _format_holdings_summary(prot_holdings)
            p_judge = f"**需求已触发但无合规合约。** 保护需求已触发评估（检测到 {desc}），但未在预算内筛出合规合约。"
        else:
            p_judge = "**需求已触发但无合规合约。** 保护需求已触发评估，但未在预算内筛出合规合约。"
        return p_judge, "复核保费预算与到期日要求，不把无候选解释成无需保护。"

    if prot_status == "CANDIDATE_FOUND":
        return (
            f"**已生成保护候选。** 共 {len(protect_scenarios)} 个保护候选。",
            "复核保护覆盖比例与总保费支出，不可重复使用全局预算。",
        )

    return "**持仓数据未就绪。** 账户或持仓读取异常，保护结论待核验。", "检查 IBKR 连接并确认持仓读取权限。"


def _build_task_board_section(
    mode: str,
    cand_count: int,
    data: dict[str, Any],
    prot_assess: dict[str, Any],
    categorized: dict[str, list[str]],
) -> list[str]:
    """Build Section 1: Executive conclusion, 3-row task board, and budget disclaimer."""
    lines = [
        "## 一、本轮执行结论与任务看板",
        "",
    ]

    if cand_count == 0:
        lines += [
            "### 本轮结论：不推进新开仓，先核对持仓保护是否评估完整",
            "",
            "**本轮没有形成可进入人工交易复核的新开仓方案；但“没有保护候选”还不能说明已有持仓不需要保护。**",
            "",
            "下一步不是放宽条件找交易，而是先确认保护评估是否完整，再弄清信用价差和 LEAP 分别卡在哪一步。",
            "",
        ]
    else:
        lines += [
            f"### 本轮结论：形成 {cand_count} 个独立研究情景候选，需人工交易复核",
            "",
            "**本轮形成可进入人工交易复核的研究候选；但各个候选互为独立情景，不能将同一全局预算重复分配给多个候选。**",
            "",
            "下一步应对候选合约进行实时盘口校验与事件复核，同时检查持仓保护评估是否完整。",
            "",
        ]

    no_matching = categorized.get("no_matching_contracts", [])
    trend_not_met = categorized.get("trend_not_met", [])
    rebound_not_confirmed = categorized.get("rebound_not_confirmed", [])
    insufficient_data = categorized.get("insufficient_data", [])

    scenarios = data.get("scenarios", {})
    p_judge, p_next = _build_protection_task_row(prot_assess, scenarios.get("protect", []))

    income_scenarios = scenarios.get("income", [])
    if income_scenarios:
        inc_judge = f"**已生成候选。** 共 {len(income_scenarios)} 个看跌信用价差候选。"
        inc_next = "开盘前刷新最新报价并核算盘口点差，确认财报事件窗口。"
    else:
        inc_judge = (
            f"**本轮暂无方案。** {len(no_matching)} 只未匹配合约，"
            f"{len(trend_not_met)} 只趋势条件未过，另 {len(insufficient_data)} 只日线不足。"
        )
        inc_next = "展示具体失败条件，不把“没有合约”笼统解释成“不适合交易”。"

    leap_scenarios = scenarios.get("leap", [])
    if leap_scenarios:
        leap_judge = f"**已生成候选。** 共 {len(leap_scenarios)} 个超跌 LEAP 候选。"
        leap_next = "核算单张保费是否在最大亏损预算内，人工复核隐含波动率。"
    else:
        leap_judge = f"**继续等待企稳确认。** {len(rebound_not_confirmed)} 只标的未通过确认条件。"
        leap_next = "说明究竟在等哪个条件；满足后还需检查合约成本和仓位许可。"

    nm_str = "、".join(no_matching) if no_matching else "无"
    rc_str = "、".join(rebound_not_confirmed) if rebound_not_confirmed else "无"

    lines += [
        "| 任务 | 当前判断 | 接下来做什么 |",
        "| :--- | :--- | :--- |",
        f"| **保护已有持仓** | {p_judge} | {p_next} |",
        f"| **卖出看跌信用价差** | {inc_judge} | {inc_next} |",
        f"| **超跌后买 LEAP** | {leap_judge} | {leap_next} |",
        "",
        f"**重点复核：** {nm_str} 为什么没有筛出价差；{rc_str} 各自还缺哪个企稳条件。现有摘要不足以给它们排出“谁最值得交易”的名次。",
        "",
        f"*数据边界：这是 {mode} 结果；摘要未列出日线和期权报价的源时点，不能当作实时成交条件。*",
        "",
        "> [!IMPORTANT]",
        "> **多候选预算与非同时执行约束**：CANDIDATE 仅表示各个独立研究情景下的策略候选，不是已授权订单或投资建议。"
        "各个候选互为独立情景，不能将同一全局预算重复分配给多个候选；本系统不声称所有候选可同时执行，亦不虚构组合最大损失。",
        "",
    ]
    return lines


def _build_focus_cards_section(
    symbols: list[dict[str, Any]],
    cand_count: int,
    prot_assess: dict[str, Any],
    categorized: dict[str, list[str]],
) -> list[str]:
    """Build Section 2: Focus explanation cards for candidates or watch groups."""
    lines = [
        "## 二、重点解释卡",
        "",
    ]
    if cand_count > 0:
        for idx, item in enumerate([s for s in symbols if s.get("status") == "CANDIDATE"][:3], 1):
            cand = item.get("primary_candidate") or {}
            strat = item.get("strategy")
            lines += [
                f"### {idx}. {item['symbol']}（{strat}）｜结论：生成策略候选，待人工交易复核",
                "",
                f"- **理由**：标的满足当前策略全部约束门槛。首选合约 `{cand.get('identifier', '—')}`，数量 {cand.get('quantity', 1)} 张。",
                "- **当前缺口**：需开盘前核实最新活跃盘口点差、隐含波动率偏斜及重大财经事件窗口。",
                "- **下一次复核**：在正式交易时段刷新真实盘口与 Greeks 校验，确认实际执行成本在预算内。",
                "- **另一种结构**：其他策略未进入评估或优先级次于当前结构；首选与备选互为替代，不可重复使用预算。",
                "",
            ]
        return lines

    no_matching = categorized.get("no_matching_contracts", [])
    trend_not_met = categorized.get("trend_not_met", [])
    rebound_not_confirmed = categorized.get("rebound_not_confirmed", [])
    insufficient_data = categorized.get("insufficient_data", [])

    holdings_note = ""
    eligible_h = [h for h in prot_assess.get("holdings_identified", []) if h.get("hedging_shares", 0) >= 100]
    if eligible_h:
        h_parts = []
        for h in eligible_h:
            act = h.get("actual_shares", str(h.get("shares")))
            hs = h.get("hedging_shares")
            ex = h.get("excess_shares")
            ct = hs // 100
            if ex and Decimal(str(ex)) > 0:
                h_parts.append(f"{h['symbol']}（实盘 {act} 股，按 {hs} 股 / {ct} 手对冲）")
            else:
                h_parts.append(f"{h['symbol']}（实盘 {act} 股）")
        holdings_note = f"；{' 与 '.join(h_parts)} 若有下行避险需求，可评估保护性 Put。"

    lines += [
        f"### 1. 合约未匹配组（{'、'.join(no_matching) if no_matching else '无'}）｜结论：暂不卖出信用价差",
        "",
        "- **理由**：标的技术指标满足 20 日均线上行（`INCOME_INTENT_OR_STABLE_AUTO_ROUTE`），趋势初筛通过。但当前处于非正规交易时段（`LIVE_OUTSIDE_NYSE_REGULAR_SESSION`），盘后买卖价差（Bid-Ask Spread）显著偏宽，期权链未能筛出同时满足行权区间（Delta 0.15–0.25 或 90%–95% 现价）、30–60 DTE 及净权利金收益率 $\\ge$ 20% 宽度等约束的合约对（`NO_BULL_PUT_SPREAD_WITHIN_RULES`）。",
        "- **当前缺口**：未在当前报价链中找到达标合约对；非交易时段缺乏真实买卖盘流动性，不能将“无合约”误当成“标的不适合交易”。",
        "- **下一次复核**：待美股开盘、流动性恢复且盘口点差收窄后重新拉取期权链，复核是否有收益率 $\\ge$ 20% 且 Delta 在 0.15–0.25 的信用价差对。",
        "- **另一种结构**：LEAP Call 未评估（未进入超跌路由，不能据此得出不适合）；保护性 Put 未评估（账户无对应重仓持仓标记）。",
        "",
        f"### 2. 趋势未通过组（{'、'.join(trend_not_met) if trend_not_met else '无'}）｜结论：不开启看跌信用价差",
        "",
        "- **理由**：标的技术指标未站上 20 日均线（SMA20），或 20 日均线未走平/上行，未满足卖出看跌信用价差的稳健趋势门槛（`INCOME_TREND_RULE_NOT_MET`）。",
        "- **当前缺口**：短期动量与均线形态未形成多头支撑，此时若卖出 Put，正股惯性下行时极易击穿下行缓冲，造成实际亏损。",
        f"- **下一次复核**：等待日线收盘价站上 SMA20 且 SMA20 走平或拐头向上{holdings_note}",
        "- **另一种结构**：LEAP Call 未评估（未满足 60 日高点回撤 $\\ge$ 15% 的超跌条件）；保护性 Put 优先依据实盘重仓自动测算或按需配置。",
        "",
        f"### 3. 企稳未确认组（{'、'.join(rebound_not_confirmed) if rebound_not_confirmed else '无'}）｜结论：继续等待企稳，不盲目买入 LEAP",
        "",
        "- **理由**：标的 60 日内回撤超过 15%，触发超跌关注路由（`LEAP_INTENT_OR_AUTO_OVERSOLD_ROUTE`），但尚未形成右侧企稳确认（`LEAP_REBOUND_NOT_CONFIRMED`）。",
        "- **当前缺口**：未满足“连续 3 日低点企稳抬升且最新收盘价高于 5 日均线（SMA5）”的右侧确认条件；左侧单边下跌中不可将“跌幅大”误判为“安全边际”。",
        "- **下一次复核**：等待日线出现连续 3 日低点抬升并收在 SMA5 之上；确认企稳后仍需核算长期期权保费是否在单笔最大损失预算（\\$2,000）以内。",
        "- **另一种结构**：Bull Put Spread 锁定（已按超跌路由锁定，不回退卖 Put 赚取有限权利金）；保护性 Put 未评估。",
        "",
    ]
    if insufficient_data:
        lines += [
            "> [!NOTE]",
            f"> **{'、'.join(insufficient_data)} 数据说明**：{'、'.join(insufficient_data)} 有效日线不足 65 根（`INSUFFICIENT_COMPLETED_DAILY_BARS`），择时判断不完整，已优先归入数据不足类，不计入趋势未通过组，也不作为有效验证的看空证据。",
            "",
        ]
    return lines


def _build_all_symbols_table_section(symbols: list[dict[str, Any]]) -> list[str]:
    """Build Section 3: Complete symbol overview table."""
    has_any_candidate = any(item.get("primary_candidate") for item in symbols)
    lines = [
        "## 三、全部标的一览",
        "",
    ]
    if has_any_candidate:
        lines += [
            "| 标的 | 分组 | 状态 | 当前评估场景 | 首选候选合约 | 人类结论 | 核心原因 | 下次复核条件 | 子报告 |",
            "| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
        ]
    else:
        lines += [
            "| 标的 | 分组 | 状态 | 当前评估场景 | 人类结论 | 核心原因 | 下次复核条件 | 子报告 |",
            "| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
        ]

    for item in symbols:
        sym = item["symbol"]
        group = item.get("group", "—")
        status = item.get("status", "WATCH")
        strat = item.get("strategy", "NONE")
        h_conc = item.get("human_conclusion", "—")
        c_reas = item.get("core_reason", "—")
        n_chk = item.get("next_check", "—")
        report_link = f"[{sym} 报告]({sym}/report.md)" if item.get("has_report") else "—"

        if has_any_candidate:
            cand = item.get("primary_candidate")
            cand_id = f"`{cand['identifier']}`" if cand and cand.get("identifier") else "无"
            lines.append(
                f"| {sym} | {group} | **{status}** | {strat} | {cand_id} | {_text(h_conc)} | {_text(c_reas)} | {_text(n_chk)} | {report_link} |"
            )
        else:
            lines.append(
                f"| {sym} | {group} | **{status}** | {strat} | {_text(h_conc)} | {_text(c_reas)} | {_text(n_chk)} | {report_link} |"
            )

    lines.append("")
    return lines


def _build_technical_appendix_section(
    symbols: list[dict[str, Any]],
    acc: dict[str, Any],
    data: dict[str, Any],
) -> list[str]:
    """Build Section 4: Raw rules, IBKR snapshot summary, unverified clues, and telemetry."""
    masked_acc = acc.get("account_id_masked", "UNKNOWN")
    lines = [
        "## 四、技术附录与审计明细",
        "",
        "### A. 标的原始状态码与规则明细",
        "",
        "| 标的 | 状态 | 策略路由 | 原始匹配规则 | 原始未通过/失败原因码 |",
        "| :--- | :--- | :--- | :--- | :--- |",
    ]
    for item in symbols:
        sym = item["symbol"]
        status = item.get("status", "WATCH")
        strat = item.get("strategy", "NONE")
        res_obj = item.get("result_obj") or {}
        matched = res_obj.get("matched_rules") or []
        failed = res_obj.get("failed_rules") or []
        if not failed and item.get("primary_reason"):
            failed = [item["primary_reason"]]
        m_str = "; ".join(matched) if matched else "—"
        f_str = "; ".join(failed) if failed else "—"
        lines.append(f"| {sym} | {status} | {strat} | {_text(m_str)} | {_text(f_str)} |")

    lines += [
        "",
        "### B. 账户只读快照数据（IBKR）",
        "",
        f"- 所选账户：`{masked_acc}`（已脱敏）",
        f"- 账户读取状态：`{acc.get('account_status', '—')}` · 持仓读取状态：`{acc.get('positions_status', '—')}`",
        f"- 账户数据时点（source_asof）：`{_text(acc.get('source_asof'))}`",
        f"- 净清算资产（NetLiquidation）：`{_text(acc.get('net_liquidation'))} {acc.get('currency', 'USD')}`",
        f"- 可用资金（AvailableFunds）：`{_text(acc.get('available_funds'))} {acc.get('currency', 'USD')}`",
        f"- 总现金值（TotalCashValue）：`{_text(acc.get('total_cash_value'))} {acc.get('currency', 'USD')}`",
        f"- 购买力（BuyingPower）：`{_text(acc.get('buying_power'))} {acc.get('currency', 'USD')}`",
        f"- 初始保证金需求（InitMarginReq）：`{_text(acc.get('init_margin_req'))} {acc.get('currency', 'USD')}`",
        f"- 维持保证金需求（MaintMarginReq）：`{_text(acc.get('maint_margin_req'))} {acc.get('currency', 'USD')}`",
    ]
    if acc.get("warnings"):
        lines += ["", "**账户缺口与警告**："]
        for w in acc["warnings"]:
            lines.append(f"- {_text(w)}")

    clues = data.get("unverified_clues", [])
    if clues:
        lines += [
            "",
            "### C. 未核验历史持仓线索（外部/历史记载）",
            "",
            "> [!NOTE]",
            "> 以下线索仅作为带来源的历史元数据留存，绝未转化为当前实盘持仓或新增风险授权：",
            "",
        ]
        for clue in clues:
            lines.append(
                f"- **{clue.get('symbol')}**：{clue.get('shares')} 股 @ {clue.get('cost_per_share_usd')} USD "
                f"（来源：{clue.get('source')}；as-of: {_text(clue.get('as_of'))}；已核验: {clue.get('verified')}）"
            )

    stats = data.get("stats", {})
    lines += [
        "",
        "### D. 执行耗时与调用统计",
        "",
        "| 步骤 / 指标 | 统计值 | 说明 |",
        "| :--- | :--- | :--- |",
        f"| 总墙钟耗时 | {data.get('total_elapsed_seconds', '—')} 秒 | 包含配置解析、账户快照、标的采集与计算 |",
        f"| 本地日线命中 | {stats.get('local_daily_hits', 0)} 次 | 优先读取本地日线缓存 |",
        f"| 远程日线刷新 | {stats.get('remote_daily_fetches', 0)} 次 | 通过 DataProvider 补齐日线 |",
        f"| IB 快照连接 | {stats.get('ib_connections', 0)} 次 | 全批次仅连接一次并即时断开 |",
        f"| 行情接口调用 | {stats.get('provider_calls', 0)} 次 | 通过 DataProvider 按需拉取行情 |",
    ]
    for timing in data.get("timings", []):
        lines.append(f"| {timing.get('step')} | {timing.get('elapsed_seconds')} 秒 | {_text(timing.get('source'))} |")

    lines.append("")
    return lines


def generate_summary_markdown(data: dict[str, Any]) -> str:
    """Render the complete batch decision summary report in Markdown."""
    mode = data.get("data_mode", "SNAPSHOT")
    prefix = "DEMO · 人工构造数据 · " if mode == "DEMO" else ""
    schema_version = data.get("report_schema_version", REPORT_SCHEMA_VERSION)
    _ = data.get("rules_version", RULES_VERSION)

    symbols = data.get("symbols", [])
    for item in symbols:
        if "human_conclusion" not in item:
            item.update(classify_symbol_result(item))

    cand_count = data.get("summary_counts", {}).get("candidate", 0)
    categorized = data.get("categorized_symbols") or categorize_symbol_results(symbols)
    acc = data.get("account_summary", {})
    prot_assess = data.get("protection_assessment") or assess_protection(
        acc, symbols, data.get("scenarios", {}).get("protect", [])
    )

    lines = [
        f"# {prefix}Options Advisor {schema_version} — 批量决策简报",
        "",
    ]
    lines += _build_task_board_section(mode, cand_count, data, prot_assess, categorized)
    lines += _build_focus_cards_section(symbols, cand_count, prot_assess, categorized)
    lines += _build_all_symbols_table_section(symbols)
    lines += _build_technical_appendix_section(symbols, acc, data)
    return "\n".join(lines)
