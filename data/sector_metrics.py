"""Deterministic industry metrics from typed SEC annual financial vintages."""
from __future__ import annotations

import math
import html
from datetime import date, datetime
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

# Exact concepts only: never select a similarly named segment or adjusted metric.
CONCEPTS = {
    "revenue": {"Revenue", "Revenues", "SalesRevenueNet", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax"},
    "cfo": {"NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"},
    "capex": {"PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"},
    "sbc": {"ShareBasedCompensation"},
    "operating_income": {"OperatingIncomeLoss"},
}


def _concept(value: str) -> str:
    return value.removeprefix("us-gaap_").removeprefix("us-gaap:")


def annual_metrics(vintage: Any) -> dict[str, Any]:
    """FY Rule of 40 (FCF): annual revenue YoY + same-FY unadjusted FCF margin.

    Use annual 10-K statements and validate duration when supplied. Do not
    turn 10-Q cash-flow YTD into quarters, or call this TTM/current guidance.
    """
    if vintage.form not in {"10-K", "10-K/A"} or vintage.period_end is None:
        raise ValueError("annual 10-K period_end is required")
    end = vintage.period_end
    evidence: dict[str, Any] = {}

    def pick(metric: str, period: date) -> Decimal | None:
        statement = "income_statement" if metric in {"revenue", "operating_income"} else "cash_flow"
        matches = [row for row in vintage.rows if row.statement_type == statement
                   and row.period_end == period and not row.is_point_in_time
                   and _concept(row.concept) in CONCEPTS[metric] and row.value is not None]
        if not matches:
            return None
        starts = {row.period_start for row in matches if row.period_start is not None}
        if len(starts) > 1 or any(not 330 <= (period - start).days <= 400 for start in starts):
            raise ValueError(f"annual duration required for {metric}")
        if any(row.currency != "USD" for row in matches):
            raise ValueError(f"unsupported/mixed unit for {metric}")
        values = {Decimal(str(row.value)) for row in matches}
        if any(not value.is_finite() for value in values) or len(values) != 1:
            raise ValueError(f"ambiguous/non-finite {metric} for {period}")
        value = next(iter(values))
        evidence[f"{metric}:{period}"] = {"concepts": sorted({row.concept for row in matches}), "value": str(value), "unit": "USD"}
        return value

    # Comparative annual revenue from the same filing, not a different vintage.
    previous = {row.period_end for row in vintage.rows
                if row.period_end and 330 <= (end - row.period_end).days <= 400
                and row.statement_type == "income_statement" and _concept(row.concept) in CONCEPTS["revenue"]}
    if len(previous) > 1:
        raise ValueError("ambiguous comparative annual period")
    revenue = pick("revenue", end)
    prior = pick("revenue", next(iter(previous))) if previous else None
    cfo, capex = pick("cfo", end), pick("capex", end)
    sbc, operating_income = pick("sbc", end), pick("operating_income", end)
    fcf = cfo - abs(capex) if cfo is not None and capex is not None else None
    ratio = lambda value: float(value / revenue * 100) if value is not None and revenue is not None and revenue > 0 else None
    growth = float((revenue / prior - 1) * 100) if revenue is not None and prior is not None and prior > 0 else None
    margin = ratio(fcf)
    return {
        "symbol": vintage.symbol, "period_end": end.isoformat(), "basis": "FY_FCF",
        "filing_date": vintage.filing_date.isoformat(), "accession_number": vintage.accession_number,
        "source_url": f"https://www.sec.gov/Archives/edgar/data/{int(vintage.cik)}/{vintage.accession_number.replace('-', '')}/{vintage.accession_number}-index.html",
        "revenue_growth_pct": growth, "fcf_margin_pct": margin,
        "rule_of_40_points": growth + margin if growth is not None and margin is not None else None,
        "sbc_revenue_pct": ratio(sbc), "operating_margin_pct": ratio(operating_income),
        "fcf_usd": str(fcf) if fcf is not None else None,
        "evidence": evidence,
    }


def finite(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    result = float(value)
    if not math.isfinite(result):
        raise ValueError("non-finite metric")
    return result


def rule_of_x(growth_pct: Any, fcf_margin_pct: Any, multiplier: int) -> float | None:
    """Same-FY percentage-point inputs; 2x only, not a rating."""
    if multiplier != 2:
        raise ValueError("Rule of X multiplier must be 2")
    growth, margin = finite(growth_pct), finite(fcf_margin_pct)
    if growth is None or margin is None:
        return None
    return finite(multiplier * growth + margin)


def comparison_rows(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    rows = []
    for record in records:
        fund = record.get("fundamentals") or {}
        feature = record.get("features") or {}
        quarter = next(iter(record.get("earnings") or []), {})
        sector = record.get("sector_metrics") or {}
        revenue = finite(fund.get("total_revenue_latest"))
        prior = finite(fund.get("total_revenue_prev_year"))
        provider_quarter = bool(fund.get("report_date") and revenue is not None and revenue > 0)
        def margin(
            field: str,
            _fund: dict[str, Any] = fund,
            _revenue: float | None = revenue,
            _provider_quarter: bool = provider_quarter,
        ) -> float | None:
            value = finite(_fund.get(field))
            return (
                value / _revenue * 100
                if value is not None and _provider_quarter and _revenue is not None
                else None
            )
        rows.append({
            "symbol": record["symbol"], "quarter": fund.get("report_date") if provider_quarter else quarter.get("fiscal_period"),
            "quarter_source": (fund.get("income_source") or "OMDO") if provider_quarter else "legacy_earnings",
            "revenue_yoy_pct": (revenue / prior - 1) * 100 if provider_quarter and prior and prior > 0 else (None if provider_quarter else finite(quarter.get("revenue_yoy_pct"))),
            "gross_margin_pct": margin("gross_profit_latest") if provider_quarter else finite(quarter.get("gross_margin_pct")),
            "operating_margin_pct": margin("operating_income_latest") if provider_quarter else finite(quarter.get("operating_margin_pct")),
            "price": finite(feature.get("close")), "price_date": feature.get("date"),
            "forward_pe_raw": finite(fund.get("forward_pe")), "price_to_sales": finite(fund.get("price_to_sales")),
            "quote_time": fund.get("quote_time"), "forward_pe_source": fund.get("forward_pe_source"),
            "fy_end": sector.get("period_end"), "fy_growth_pct": finite(sector.get("revenue_growth_pct")),
            "fcf_margin_pct": finite(sector.get("fcf_margin_pct")),
            "rule_of_40_points": finite(sector.get("rule_of_40_points")),
            "rule_of_x_2_points": rule_of_x(sector.get("revenue_growth_pct"), sector.get("fcf_margin_pct"), 2),
            "sbc_revenue_pct": finite(sector.get("sbc_revenue_pct")),
            "fy_operating_margin_pct": finite(sector.get("operating_margin_pct")),
            "sector_status": sector.get("refresh_status", "not_fetched"),
        })
    return rows


def refresh_plan(
    records: list[dict[str, Any]],
    sector: str = "general",
    *,
    as_of: date | None = None,
) -> list[dict[str, Any]]:
    """Target only missing/stale inputs via DataProvider endpoints."""
    effective_as_of = as_of or datetime.now(ZoneInfo("America/New_York")).date()
    missing_funds = [row["symbol"] for row in records if not row.get("fundamentals")]
    old_prices = []
    for row in records:
        stamp = (row.get("features") or {}).get("date")
        if not stamp or (effective_as_of - date.fromisoformat(str(stamp)[:10])).days > 7:
            old_prices.append(row["symbol"])
    plan = []
    if missing_funds:
        plan.append(
            {
                "dataset": "fundamentals",
                "provider": "omdo",
                "endpoint": "/v1/companies/{symbol}/snapshot",
                "symbols": missing_funds,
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
                    ",".join(missing_funds),
                ],
            }
        )
    if old_prices:
        plan.append(
            {
                "dataset": "prices/features",
                "provider": "yfinance",
                "endpoint": "client:yfinance_market",
                "symbols": old_prices,
                "argv": [
                    "uv",
                    "run",
                    "python",
                    "-m",
                    "src.data_provider",
                    "refresh",
                    "--dataset",
                    "bars",
                    "--symbols",
                    ",".join(old_prices),
                ],
            }
        )
    if sector == "saas":
        missing_sec = [row["symbol"] for row in records if (row.get("sector_metrics") or {}).get("rule_of_40_points") is None]
        for offset in range(0, len(missing_sec), 20):
            batch = missing_sec[offset:offset + 20]
            plan.append(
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
    return plan


def format_scorecard(records: list[dict[str, Any]], sector: str = "general", framework_version: str = "v4") -> str:
    """Render a scorecard; explicit version permits frozen framework replay."""
    if sector == "saas" and framework_version not in {"v4", "v5"}:
        raise ValueError("SaaS framework version must be v4 or v5")
    rows = comparison_rows(records)
    def display(value: Any, suffix: str = "") -> str:
        if value is None:
            return "待补"
        if isinstance(value, (float, int)):
            return f"{value:.1f}{suffix}"
        return html.escape(str(value), quote=False).replace("|", "&#124;").replace("`", "&#96;").replace("\n", " ")
    lines = [f"# {'SaaS ' + framework_version if sector == 'saas' else sector.upper()} 指标对比", "", "| 标的 | 财季截止 | 营收YoY | GAAP毛利率 | GAAP营业利润率 | FPE² | P/S(TTM) |", "| --- | --- | ---: | ---: | ---: | ---: | ---: |"]
    for row in rows:
        lines.append("| " + " | ".join(display(row[key], suffix) for key, suffix in [("symbol", ""), ("quarter", ""), ("revenue_yoy_pct", "%"), ("gross_margin_pct", "%"), ("operating_margin_pct", "%"), ("forward_pe_raw", "x"), ("price_to_sales", "x")]) + " |")
    if sector == "saas":
        lines += ["", "| 标的 | 年度截止 | FY营收YoY | FY营业利润率 | FY FCF率 | Rule of 40¹ | X 2× | SBC/营收 | 补数状态 |", "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |"]
        states = {"not_fetched": "待补数", "configuration_required": "需SEC身份", "unavailable": "源无可用数据", "incomplete": "指标待映射", "error": "请求失败", "ok": "已缓存"}
        for row in rows:
            values = [display(row[k], s) for k, s in [("symbol", ""), ("fy_end", ""), ("fy_growth_pct", "%"), ("fy_operating_margin_pct", "%"), ("fcf_margin_pct", "%"), ("rule_of_40_points", ""), ("rule_of_x_2_points", ""), ("sbc_revenue_pct", "%")]]
            values = ["N/A" if value == "待补" and row["sector_status"] in {"unavailable", "ok"} else value for value in values]
            values.append(states.get(row["sector_status"], row["sector_status"]))
            lines.append("| " + " | ".join(values) + " |")
        lines += ["", "¹ 年度营收增长率 + 同年度未调整FCF利润率（CFO − CapEx支出）；单位：分。不同公司调整后/营业利润率版本不混用。X 2× = 同FY增长 × 2 + FCF率，不代表买入评级。"]
    linked = [record for record in records if record.get("call_context", {}).get("status") == "source_linked"]
    if linked:
        lines += ["", "## 电话会与业绩公告", ""]
        for record in linked:
            claims = record["call_context"]["claims"][:2]
            kind = {"transcript": "电话会", "earnings_release": "公告"}.get(record["call_context"].get("source_kind"), "来源摘要")
            from urllib.parse import quote
            url = quote(record["call_context"]["source_url"], safe=":/?=&%#")
            lines.append(f"- **{record['symbol']}**（[{kind}]({url})）：" + "；".join(display(claim["summary"]) for claim in claims))
    pending = [record["symbol"] for record in records if record.get("call_context", {}).get("status") != "source_linked"]
    if pending:
        lines += ["", "电话会摘要待关联原文：" + ", ".join(pending) + "。"]
    stamps = sorted({str(row["quote_time"]) for row in rows if row["quote_time"]})
    lines += ["", "² FPE 优先最新行情 / Yahoo 当前财年(0y)一致预期EPS；原始回退口径见快照。P/S 使用同期市值 / 最新TTM营收。"]
    if stamps:
        times = []
        for stamp in stamps:
            parsed_stamp = datetime.fromisoformat(stamp)
            if parsed_stamp.tzinfo is None:
                parsed_stamp = parsed_stamp.replace(tzinfo=ZoneInfo("UTC"))
            times.append(parsed_stamp.astimezone(ZoneInfo("America/New_York")).strftime("%Y-%m-%d %H:%M ET"))
        lines += ["行情时间：" + "；".join(dict.fromkeys(times)) + "。"]
    else:
        lines += ["行情时间未记录，不能认定估值为最新。"]
    lines += ["季度优先使用同期间 SEC/官方公告实际值，其次 omdo 规范源；年度使用 SEC 10-K。来源冲突与原始字段见快照。"]
    return "\n".join(lines) + "\n"
