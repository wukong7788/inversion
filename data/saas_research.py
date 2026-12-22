"""Read-only SaaS research tables from published SEC facts, never a rating engine.

Quarterly USD billions are the canonical publication's transport unit. Annual
amounts are Decimal strings from the existing SEC supplement. Market inputs and
management context stay outside the financial fact tables.
"""
from __future__ import annotations

import html
import json
import math
import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any
from zoneinfo import ZoneInfo


def _number(value: Any) -> Decimal | None:
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError("boolean is not a financial number")
    try:
        result = Decimal(str(value))
    except InvalidOperation as exc:
        raise ValueError("invalid financial number") from exc
    if not result.is_finite():
        raise ValueError("non-finite financial number")
    return result


def _ratio(numerator: Decimal | None, denominator: Decimal | None, scale=100) -> float | None:
    if numerator is None or denominator is None or denominator <= 0:
        return None
    result = float(numerator / denominator * scale)
    if not math.isfinite(result):
        raise ValueError("non-finite derived ratio")
    return result


def _slot(period: str) -> int | None:
    match = re.fullmatch(r"FY(\d{4})Q([1-4])", period)
    return int(match[1]) * 4 + int(match[2]) if match else None


def research_row(record: dict[str, Any]) -> dict[str, Any]:
    """Derive one table row plus traceable inputs; no model-authored numbers."""
    symbol = record["symbol"]
    issues: list[str] = []
    quarters = []
    for row in record.get("earnings") or []:
        if (row.get("symbol") != symbol or row.get("income_source") != "SEC_OMDO_CANONICAL"
                or not row.get("income_accession") or not row.get("source_url")
                or _slot(str(row.get("fiscal_period", ""))) is None):
            issues.append("季度记录缺少统一 SEC 来源或期间身份，已排除")
            continue
        revenue = _number(row.get("revenue_usd_b"))
        operating = _number(row.get("operating_income_usd_b"))
        quarters.append({
            "period": row["fiscal_period"], "filing_date": row.get("report_date"),
            "revenue_usd_b": str(revenue) if revenue is not None else None,
            "growth_pct": _ratio(_number(row.get("revenue_yoy_pct")), Decimal(100)),
            "gross_margin_pct": _ratio(_number(row.get("gross_margin_pct")), Decimal(100)),
            "operating_margin_pct": _ratio(operating, revenue),
            "operating_income_usd_b": str(operating) if operating is not None else None,
            "accession": row["income_accession"], "source_url": row["source_url"],
        })
    quarters.sort(key=lambda row: _slot(row["period"]), reverse=True)
    if len({row["period"] for row in quarters}) != len(quarters):
        raise ValueError(f"duplicate SEC fiscal period for {symbol}")
    quarters = quarters[:4]
    latest = quarters[0] if quarters else {}
    previous = quarters[1] if len(quarters) > 1 else {}
    adjacent = bool(previous and _slot(latest["period"]) - _slot(previous["period"]) == 1)
    if latest:
        for key, label in (("growth_pct", "营收同比"), ("gross_margin_pct", "毛利率"), ("operating_margin_pct", "营业利润率")):
            if latest[key] is None:
                issues.append(f"{latest['period']} SEC发布记录缺少{label}；未用其他来源填充")
        if not adjacent:
            issues.append("缺少相邻前季，经营变化未计算")
        else:
            for key, label in (("growth_pct", "营收同比"), ("operating_margin_pct", "营业利润率")):
                if previous[key] is None:
                    issues.append(f"{previous['period']} SEC发布记录缺少{label}，相邻季度变化未计算")

    def change(field: str) -> float | None:
        current, prior = _number(latest.get(field)), _number(previous.get(field))
        return float(current - prior) if adjacent and current is not None and prior is not None else None

    ttm = None
    if (len(quarters) == 4 and _slot(quarters[0]["period"]) - _slot(quarters[-1]["period"]) == 3
            and all(row["revenue_usd_b"] is not None for row in quarters)):
        ttm = sum((_number(row["revenue_usd_b"]) for row in quarters), Decimal(0)) * Decimal(10**9)
    if not quarters:
        issues.append("缺少 SEC 标准季度，请先同步 earnings")
    if ttm is None:
        if quarters:
            slots = {_slot(row["period"]): row for row in quarters}
            missing = []
            latest_slot = _slot(latest["period"])
            for slot in range(latest_slot - 3, latest_slot + 1):
                if slot not in slots or slots[slot]["revenue_usd_b"] is None:
                    year, quarter = divmod(slot - 1, 4)
                    missing.append(f"FY{year}Q{quarter + 1}")
            issues.append("SEC发布记录缺少 " + ", ".join(missing) + " 营收，连续四季TTM与P/S未计算")
        else:
            issues.append("缺少连续四个 SEC 季度营收，TTM 与 P/S 待补")

    annual = record.get("sector_metrics") or {}
    evidence = json.loads(annual.get("evidence_json") or "{}")
    if not isinstance(evidence, dict):
        raise ValueError("annual evidence must be an object")
    end = annual.get("period_end")
    anchored = bool(annual.get("symbol") == symbol and end and annual.get("accession_number") and annual.get("source_url")
                    and annual.get("basis") == "FY_FCF")

    def amount(metric: str, period: str | None = end) -> Decimal | None:
        if not anchored or not period:
            return None
        fact = evidence.get(f"{metric}:{period}")
        if not isinstance(fact, dict):
            return None
        if fact.get("unit") != "USD" or not fact.get("concepts"):
            issues.append(f"年度 {metric} 缺少 USD/概念证据")
            return None
        return _number(fact.get("value"))

    revenue, cfo, capex, sbc, operating = (amount(key) for key in ("revenue", "cfo", "capex", "sbc", "operating_income"))
    prior_periods = []
    if anchored:
        for key in evidence:
            if key.startswith("revenue:"):
                period = key.split(":", 1)[1]
                if 330 <= (date.fromisoformat(end) - date.fromisoformat(period)).days <= 400:
                    prior_periods.append(period)
    if len(prior_periods) > 1:
        raise ValueError("ambiguous annual comparative revenue")
    prior = amount("revenue", prior_periods[0]) if prior_periods else None
    growth = _ratio(revenue - prior if revenue is not None and prior is not None else None, prior)
    fcf = cfo - abs(capex) if cfo is not None and capex is not None else None
    margin = _ratio(fcf, revenue)
    annual_row = {
        "period_end": end, "filing_date": annual.get("filing_date"),
        "growth_pct": growth, "operating_margin_pct": _ratio(operating, revenue),
        "fcf_margin_pct": margin, "sbc_revenue_pct": _ratio(sbc, revenue),
        "rule40": growth + margin if growth is not None and margin is not None else None,
        "rule_x": 2 * growth + margin if growth is not None and margin is not None else None,
        "fcf_usd": str(fcf) if fcf is not None else None,
        "accession": annual.get("accession_number"), "source_url": annual.get("source_url"),
        "refresh_status": annual.get("refresh_status", "not_fetched"),
    }
    if annual_row["rule40"] is None:
        issues.append("年度 SEC 营收/CFO/CapEx 证据不完整")
    if annual_row["sbc_revenue_pct"] is None:
        issues.append("年度 SBC/营收缺少同FY证据")
    if annual_row["refresh_status"] not in {"ok", "incomplete"}:
        issues.append("年度补充尚未成功刷新；保留数值仅代表所列旧财年")

    fund = record.get("fundamentals") or {}
    cap = _number(fund.get("market_cap"))
    stamp = fund.get("quote_time")
    market_ready = False
    if stamp:
        parsed = datetime.fromisoformat(stamp)
        market_ready = parsed.tzinfo is not None and fund.get("market_cap_currency") == "USD" and cap is not None and cap > 0
        if end and (parsed.date() - date.fromisoformat(end)).days > 400:
            issues.append(f"年度截至{end}，距所列行情超过400天，需刷新年度数据")
    if not market_ready:
        issues.append("估值缺少带时区行情时间或 USD 市值")
    market = {
        "quote_time": stamp, "market_cap_usd": str(cap) if market_ready else None,
        "revenue_ttm_usd": str(ttm) if ttm is not None else None,
        "ttm_fiscal_period": latest.get("period") if ttm is not None else None,
        "price_sales_ttm": _ratio(cap, ttm, 1) if market_ready else None,
        "price_fcf_fy": _ratio(cap, fcf, 1) if market_ready else None,
        "fcf_yield_fy_pct": _ratio(fcf, cap) if market_ready else None,
        "fcf_fy_end": end,
    }
    return {
        "symbol": symbol, "quarter": latest, "quarter_history": quarters,
        "growth_change_pp": change("growth_pct"),
        "operating_margin_change_pp": change("operating_margin_pct"),
        "annual": annual_row, "market": market,
        "issues": list(dict.fromkeys(issues)),
        "formulas": {
            "quarter_operating_margin_pct": "operating_income_usd_b / revenue_usd_b * 100",
            "growth_change_pp": "latest published YoY - previous fiscal quarter published YoY",
            "ttm_revenue": "sum(four consecutive SEC fiscal quarter revenues) * 1e9",
            "fy_fcf": "CFO - abs(CapEx)", "fy_growth_pct": "(revenue / prior_revenue - 1) * 100",
            "fy_rule40": "FY growth_pct + FY FCF margin_pct",
            "fy_rule_x": "2 * FY growth_pct + FY FCF margin_pct",
            "price_sales_ttm": "USD market cap / SEC TTM revenue",
            "price_fcf_fy": "USD market cap / positive FY FCF",
            "fcf_yield_fy_pct": "FY FCF / USD market cap * 100",
        },
    }


def research_refresh_plan(
    records: list[dict[str, Any]],
    *,
    as_of: date | None = None,
) -> list[dict[str, Any]]:
    """Return DataProvider sync jobs for stale/missing inputs; never execute writers here."""
    effective_as_of = as_of or datetime.now(ZoneInfo("America/New_York")).date()
    jobs = []
    quarter_symbols = []
    market_symbols = []
    annual_symbols = []
    for record in records:
        row = research_row(record)
        if row["market"]["revenue_ttm_usd"] is None:
            quarter_symbols.append(record["symbol"])
        stamp = row["market"]["quote_time"]
        if not row["market"]["market_cap_usd"] or not stamp or (effective_as_of - datetime.fromisoformat(stamp).date()).days > 7:
            market_symbols.append(record["symbol"])
        annual = row["annual"]
        old = not annual["period_end"] or (effective_as_of - date.fromisoformat(annual["period_end"])).days > 400
        if old or annual["rule40"] is None or annual["sbc_revenue_pct"] is None or annual["refresh_status"] not in {"ok", "incomplete"}:
            annual_symbols.append(record["symbol"])
    if quarter_symbols:
        jobs.append(
            {
                "dataset": "SEC canonical quarters",
                "provider": "omdo",
                "endpoint": "/v1/companies/{symbol}/financials",
                "symbols": quarter_symbols,
                "argv": [
                    "uv",
                    "run",
                    "python",
                    "-m",
                    "src.data_provider",
                    "refresh",
                    "--dataset",
                    "financials",
                    "--symbols",
                    ",".join(quarter_symbols),
                ],
            }
        )
    if market_symbols:
        jobs.append(
            {
                "dataset": "market valuation inputs",
                "provider": "omdo",
                "endpoint": "/v1/companies/{symbol}/snapshot",
                "symbols": market_symbols,
                "argv": [
                    "uv",
                    "run",
                    "python",
                    "-m",
                    "src.data_provider",
                    "refresh",
                    "--dataset",
                    "snapshot",
                    "--symbols",
                    ",".join(market_symbols),
                ],
            }
        )
    for offset in range(0, len(annual_symbols), 20):
        batch = annual_symbols[offset:offset + 20]
        jobs.append(
            {
                "dataset": "annual SEC metrics",
                "provider": "omdo",
                "endpoint": "/v1/companies/{symbol}/cash-flows",
                "symbols": batch,
                "argv": [
                    "uv",
                    "run",
                    "python",
                    "-m",
                    "src.data_provider",
                    "refresh",
                    "--dataset",
                    "cash_flows",
                    "--symbols",
                    ",".join(batch),
                ],
            }
        )
    return jobs


def format_research_tables(records: list[dict[str, Any]]) -> str:
    rows = [research_row(record) for record in records]

    def cell(value):
        if value is None:
            return "—"
        if isinstance(value, float):
            return f"{value:.1f}"
        return html.escape(str(value), quote=False).replace("|", "&#124;").replace("\n", " ")

    def table(headers, values):
        return ["| " + " | ".join(headers) + " |", "| " + " | ".join("---" for _ in headers) + " |"] + ["| " + " | ".join(cell(v) for v in row) + " |" for row in values]

    lines = ["# SaaS v6 · SEC 行业研究表", "", "## 增长与经营杠杆", ""]
    lines += table(["标的", "财季", "营收YoY %", "较上季变化 pp", "GAAP毛利率 %", "GAAP营业利润率 %", "较上季变化 pp"], [
        [r["symbol"], r["quarter"].get("period"), r["quarter"].get("growth_pct"), r["growth_change_pp"], r["quarter"].get("gross_margin_pct"), r["quarter"].get("operating_margin_pct"), r["operating_margin_change_pp"]] for r in rows])
    lines += ["", "## 现金流与增长效率（同FY）", ""]
    lines += table(["标的", "FY截止", "营收YoY %", "营业利润率 %", "FCF率 %", "SBC/营收 %", "Rule40 分", "RuleX 2× 分"], [
        [r["symbol"], *[r["annual"][k] for k in ("period_end", "growth_pct", "operating_margin_pct", "fcf_margin_pct", "sbc_revenue_pct", "rule40", "rule_x")]] for r in rows])
    lines += ["", "## 价格要求（市场输入单列）", ""]
    lines += table(["标的", "行情时间 ET", "TTM截至财季", "P/S TTM 倍", "FCF财年截止", "P/FCF FY 倍", "FCF收益率 FY %"], [
        [r["symbol"], datetime.fromisoformat(r["market"]["quote_time"]).astimezone(ZoneInfo("America/New_York")).strftime("%Y-%m-%d %H:%M") if r["market"]["market_cap_usd"] else None,
         *[r["market"][k] for k in ("ttm_fiscal_period", "price_sales_ttm", "fcf_fy_end", "price_fcf_fy", "fcf_yield_fy_pct")]] for r in rows])
    lines += ["", "季度来自已发布 SEC 标准表；同比/毛利率沿用标准表精度，营业利润率与变化由脚本复算。",
              "FY现金流为 CFO−CapEx；不同财年截止单列，不能当作统一TTM排名。Rule40与RuleX共享输入，不重复计分。",
              "市值是市场数据；P/S分母仅用连续四个SEC季度。P/FCF与FCF收益率使用所列历史FY，不是前瞻回报。",
              "SBC费用率不等于股数稀释率。业务KPI与电话会背景由行业专家解释，不混入标准财务公式。"]
    gaps = [(r["symbol"], issue) for r in rows for issue in r["issues"]]
    if gaps:
        lines += ["", "## 数据补充清单（底稿）", ""] + [f"- {cell(symbol)}：{cell(issue)}" for symbol, issue in gaps]
    return "\n".join(lines) + "\n"
