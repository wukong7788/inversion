"""Deterministic, read-only Big Tech financial and valuation metrics."""
from __future__ import annotations

import html
import math
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any


ANNUAL_CONCEPTS = {
    "revenue": {"us-gaap_RevenueFromContractWithCustomerExcludingAssessedTax", "us-gaap_SalesRevenueNet", "us-gaap_Revenues"},
    "operating_income": {"us-gaap_OperatingIncomeLoss"},
    "cfo": {"us-gaap_NetCashProvidedByUsedInOperatingActivities"},
    "capex": {"us-gaap_PaymentsToAcquirePropertyPlantAndEquipment", "us-gaap_PaymentsToAcquireProductiveAssets"},
    "tax": {"us-gaap_IncomeTaxExpenseBenefit"},
    "pretax": {"us-gaap_IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest"},
    "equity": {"us-gaap_StockholdersEquity"},
    "cash": {"us-gaap_CashAndCashEquivalentsAtCarryingValue"},
    "debt_total": set(),
    "debt_current": {"us-gaap_DebtCurrent", "us-gaap_LongTermDebtCurrent", "us-gaap_LongTermDebtAndFinanceLeaseObligationsCurrent"},
    "debt_noncurrent": {"us-gaap_LongTermDebtNoncurrent"},
}
D_AND_A = {"us-gaap_DepreciationDepletionAndAmortization"}
D_AND_A_PROXY = {"us-gaap_DepreciationDepletionAndAmortizationPropertyPlantAndEquipment", "us-gaap_DepreciationAmortizationAndAccretionNet"}


def _dec(value: Any) -> Decimal | None:
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError("boolean is not a financial amount")
    try:
        result = Decimal(str(value))
    except InvalidOperation as exc:
        raise ValueError("invalid financial amount") from exc
    if not result.is_finite():
        raise ValueError("non-finite financial amount")
    return result


def _safe_ratio(a: Decimal | None, b: Decimal | None, scale: Decimal = Decimal(100)) -> float | None:
    if a is None or b is None or b <= 0:
        return None
    result = float(a / b * scale)
    return result if math.isfinite(result) else None


def _row_identity(row: dict[str, Any]) -> tuple[Any, ...]:
    return (row.get("concept"), row.get("period_start"), row.get("period_end"), row.get("unit"), row.get("dimension"), row.get("value"))


def _concept(value: Any) -> Any:
    # SEC XBRL sources may emit both us-gaap_ and us-gaap: prefixes. Normalize only this namespace.
    if isinstance(value, str) and value.startswith("us-gaap:"):
        return "us-gaap_" + value[len("us-gaap:"):]
    return value


def _quarter_slot(period: str) -> int | None:
    import re

    match = re.fullmatch(r"(?:FY)?(\d{4})Q([1-4])", period)
    return int(match[1]) * 4 + int(match[2]) if match else None


def _ttm_usd_metrics(quarters: list[dict[str, Any]], period_status: str) -> dict[str, Any]:
    """Keep reported USD revenue and USD operating-income estimates distinct."""
    if period_status != "complete":
        reason = period_status
        def unavailable(key: str, field: str, basis: str | None) -> dict[str, Any]:
            return {"status": "unavailable", "value": None, "currency": "USD", "unit": "USD billions",
                    "basis": basis, "reason": reason, "evidence": [{
                        "period": q["period"], "value": q.get(key), "field": field, "currency": "USD",
                        "unit": "USD billions", "basis": basis, "source": q["source"],
                        "accession": q["accession"], "filing_date": q["filing_date"],
                        "source_url": q["source_url"]} for q in quarters]}
        return {
            "status": "unavailable",
            "period_status": period_status,
            "currency": "USD",
            "unit": "USD billions",
            "periods": [q["period"] for q in quarters],
            "reported_revenue": unavailable("usd_revenue", "revenue_usd_b", "reported USD revenue"),
            "operating_income": unavailable("usd_operating_income", "source-dependent USD operating income", None),
        }

    def metric(key: str, field: str, basis: str, allowed_source: str | None = None) -> dict[str, Any]:
        inputs = []
        for quarter in quarters:
            source_ok = allowed_source is None or quarter["source"] == allowed_source
            value = quarter.get(key)
            inputs.append({
                "period": quarter["period"],
                "value": value,
                "currency": "USD",
                "unit": "USD billions",
                "field": field,
                "basis": basis,
                "source": quarter["source"],
                "accession": quarter["accession"],
                "filing_date": quarter["filing_date"],
                "source_url": quarter["source_url"],
                "eligible": source_ok and value is not None,
            })
        complete = all(item["eligible"] for item in inputs)
        total = sum((_dec(item["value"]) for item in inputs), Decimal(0)) if complete else None
        if not complete:
            source_ineligible = allowed_source is not None and any(item["source"] != allowed_source for item in inputs)
            reason = "source_ineligible" if source_ineligible else "one_or_more_quarter_values_missing"
        else:
            reason = None
        return {"status": "complete" if complete else "incomplete", "value": str(total) if total is not None else None,
                "currency": "USD", "unit": "USD billions", "basis": basis, "reason": reason, "evidence": inputs,
                "formula": "sum of four contiguous fiscal-quarter amounts"}

    sources = {q["source"] for q in quarters}
    source = next(iter(sources)) if len(sources) == 1 else None
    revenue = metric("usd_revenue", "revenue_usd_b", "reported USD revenue")
    if source == "SEC_OMDO_TSM_6K":
        operating = metric("usd_operating_income", "estimated_operating_income_usd_b",
                           "estimated USD operating income derived from reported TWD operating income and reported USD revenue",
                           "SEC_OMDO_TSM_6K")
    else:
        operating = metric("usd_operating_income", "operating_income_usd_b", "reported USD operating income")
    return {"status": "complete" if revenue["status"] == "complete" and operating["status"] == "complete" else "incomplete",
            "period_status": "complete", "currency": "USD", "unit": "USD billions",
            "periods": [q["period"] for q in quarters], "reported_revenue": revenue,
            "operating_income": operating}


def annual_metrics(payload: dict[str, Any] | None) -> dict[str, Any]:
    """Compute the latest annual supplement metrics with per-value raw evidence."""
    empty = {"status": "missing", "period_end": None, "filing_date": None, "currency": None,
             "values": {}, "issues": ["annual SEC supplement missing"], "raw_inputs": []}
    if not isinstance(payload, dict):
        return empty
    status = payload.get("status")
    if status != "ok":
        return {**empty, "status": status or "missing", "issues": [f"annual SEC payload status is {status or 'missing'}"]}
    rows = payload.get("rows")
    if not isinstance(rows, list):
        return {**empty, "status": "invalid", "issues": ["annual SEC payload rows missing"]}
    usable = [r for r in rows if isinstance(r, dict) and r.get("period_type") == "duration"
              and not r.get("dimension") and r.get("unit") == "iso4217:USD"
              and r.get("period_start") and r.get("period_end")]
    # A single latest FY end is the anchor. Only 330–400 day durations qualify.
    all_duration_ends = sorted({str(r["period_end"]) for r in usable})
    target_end = str(payload.get("period_end")) if payload.get("period_end") else (all_duration_ends[-1] if all_duration_ends else None)
    ends = sorted({str(r["period_end"]) for r in usable if str(r["period_end"]) == target_end and
                   330 <= (date.fromisoformat(str(r["period_end"])) - date.fromisoformat(str(r["period_start"]))).days <= 400})
    if not ends:
        return {**empty, "status": "incomplete", "period_end": target_end, "issues": ["payload period has no consolidated USD annual duration of 330–400 days"]}
    end = ends[-1]
    start_options = [r for r in usable if r["period_end"] == end and 330 <= (date.fromisoformat(str(end)) - date.fromisoformat(str(r["period_start"]))).days <= 400]
    starts = {str(r["period_start"]) for r in start_options}
    if len(starts) != 1:
        return {**empty, "status": "incomplete", "period_end": end, "issues": ["ambiguous annual period start"]}
    start = next(iter(starts))
    issues: list[str] = []
    evidence: dict[str, Any] = {}
    chosen: dict[str, Decimal | None] = {}

    def select(key: str, concepts: set[str], period_end: str = end, period_start: str | None = start, point: bool = False) -> Decimal | None:
        exact = [r for r in rows if isinstance(r, dict) and _concept(r.get("concept")) in concepts
                 and not r.get("dimension") and r.get("period_end") == period_end and ((r.get("period_type") == "instant") if point else
                     r.get("period_type") == "duration" and (period_start is None or r.get("period_start") == period_start))]
        units = {r.get("unit") for r in exact}
        if units and units != {"iso4217:USD"}:
            evidence[key] = {"value": None, "reason": "mixed_or_non_USD_currency", "units": sorted(str(u) for u in units), "candidates": exact}
            issues.append(f"{key}: mixed or non-USD currency")
            return None
        candidates = [r for r in exact if r.get("unit") == "iso4217:USD"]
        signatures = {_row_identity(r) for r in candidates}
        if len(signatures) > 1:
            evidence[key] = {"value": None, "reason": "conflicting_exact_concepts", "candidates": candidates}
            issues.append(f"{key}: conflicting exact concept rows")
            return None
        if not candidates:
            reason = "missing_exact_concept_or_USD_unit"
            evidence[key] = {"value": None, "reason": reason, "period_start": period_start, "period_end": period_end}
            issues.append(f"{key}: {reason}")
            return None
        raw = candidates[0]
        value = _dec(raw.get("value"))
        evidence[key] = {"value": str(value) if value is not None else None, "reason": None if value is not None else "null_amount", "evidence": raw}
        return value

    concept_by_key = dict(ANNUAL_CONCEPTS)
    concept_by_key["d_and_a"] = D_AND_A
    for key, concepts in concept_by_key.items():
        chosen[key] = select(key, concepts, point=key in {"equity", "cash", "debt_total", "debt_current", "debt_noncurrent"})
    d_and_a_proxy = None
    d_and_a_proxy_basis = None
    if chosen["d_and_a"] is None:
        for concept in sorted(D_AND_A_PROXY):
            d_and_a_proxy = select("d_and_a_proxy", {concept})
            if d_and_a_proxy is not None:
                d_and_a_proxy_basis = concept
                break
    revenue, operating, cfo = chosen["revenue"], chosen["operating_income"], chosen["cfo"]
    capex_abs = abs(chosen["capex"]) if chosen["capex"] is not None else None
    fcf = cfo - capex_abs if cfo is not None and capex_abs is not None else None
    annual_days = (date.fromisoformat(end) - date.fromisoformat(start)).days
    prior_candidates = sorted({str(r["period_end"]) for r in usable if _concept(r.get("concept")) in ANNUAL_CONCEPTS["revenue"] and r.get("period_end") != end
                               and r.get("unit") == "iso4217:USD" and 330 <= (date.fromisoformat(str(r["period_end"])) - date.fromisoformat(str(r["period_start"]))).days <= 400
                               and 330 <= (date.fromisoformat(end) - date.fromisoformat(str(r["period_end"]))).days <= 400})
    prior_start = None
    if prior_candidates:
        starts = {str(r["period_start"]) for r in usable if _concept(r.get("concept")) in ANNUAL_CONCEPTS["revenue"]
                  and r.get("period_end") == prior_candidates[-1]
                  and 330 <= (date.fromisoformat(prior_candidates[-1]) - date.fromisoformat(str(r["period_start"]))).days <= 400}
        if len(starts) == 1:
            prior_start = next(iter(starts))
            select("prior_revenue", ANNUAL_CONCEPTS["revenue"], prior_candidates[-1], prior_start)
    tax, pretax = chosen["tax"], chosen["pretax"]
    etr = tax / pretax if tax is not None and pretax is not None and pretax > 0 and Decimal(0) <= tax / pretax <= Decimal(1) else None
    if etr is None:
        issues.append("effective_tax_rate unavailable: require tax expense, positive pretax income, and 0–100% rate")
    equity = chosen["equity"]
    debt = chosen["debt_total"]
    if debt is None and chosen["debt_current"] is not None and chosen["debt_noncurrent"] is not None:
        debt = chosen["debt_current"] + chosen["debt_noncurrent"]
        evidence["debt"] = {"value": str(debt), "reason": None, "formula": "current debt + noncurrent debt", "inputs": [evidence["debt_current"], evidence["debt_noncurrent"]]}
    cash = chosen["cash"]
    # ROIC needs both beginning and ending capital, same exact concepts and unit.
    begin_date = (date.fromisoformat(start) - timedelta(days=1)).isoformat()
    begin_eq = select("begin_equity", ANNUAL_CONCEPTS["equity"], begin_date, None, point=True)
    begin_debt = select("begin_debt_total", ANNUAL_CONCEPTS["debt_total"], begin_date, None, point=True)
    begin_cash = select("begin_cash", ANNUAL_CONCEPTS["cash"], begin_date, None, point=True)
    if begin_debt is None:
        bcur = select("begin_debt_current", ANNUAL_CONCEPTS["debt_current"], begin_date, None, point=True)
        bnon = select("begin_debt_noncurrent", ANNUAL_CONCEPTS["debt_noncurrent"], begin_date, None, point=True)
        begin_debt = bcur + bnon if bcur is not None and bnon is not None else None
    avg_ic = None
    if all(x is not None for x in (equity, debt, cash, begin_eq, begin_debt, begin_cash)):
        avg_ic = ((equity + debt - cash) + (begin_eq + begin_debt - begin_cash)) / 2
    nopat = operating * (1 - etr) if operating is not None and etr is not None else None
    roic = _safe_ratio(nopat, avg_ic) if avg_ic is not None and avg_ic > 0 else None
    if roic is None:
        issues.append("ROIC proxy unavailable: require exact balance-sheet components and positive average invested capital")
    values = {
        "revenue": str(revenue) if revenue is not None else None,
        "operating_income": str(operating) if operating is not None else None,
        "d_and_a": str(chosen["d_and_a"]) if chosen["d_and_a"] is not None else None,
        "d_and_a_basis": "us-gaap_DepreciationDepletionAndAmortization only",
        "d_and_a_proxy": str(d_and_a_proxy) if d_and_a_proxy is not None else None,
        "d_and_a_proxy_basis": d_and_a_proxy_basis,
        "capex_to_d_and_a_pct": _safe_ratio(capex_abs, chosen["d_and_a"]),
        "cfo": str(cfo) if cfo is not None else None,
        "cash_capex": str(capex_abs) if capex_abs is not None else None,
        "fcf": str(fcf) if fcf is not None else None,
        "capex_revenue_pct": _safe_ratio(capex_abs, revenue), "capex_cfo_pct": _safe_ratio(capex_abs, cfo),
        "capex_growth_pct": None,
        "effective_tax_rate_pct": _safe_ratio(tax, pretax), "average_invested_capital": str(avg_ic) if avg_ic is not None else None,
        "nopat": str(nopat) if nopat is not None else None, "roic_proxy_pct": roic,
    }
    # CapEx growth requires prior-year CapEx, fetched independently by same exact basis.
    if prior_candidates:
        prior_start_candidates = [str(r["period_start"]) for r in usable if r.get("period_end") == prior_candidates[-1] and _concept(r.get("concept")) in ANNUAL_CONCEPTS["revenue"]
                                  and 330 <= (date.fromisoformat(prior_candidates[-1]) - date.fromisoformat(str(r["period_start"]))).days <= 400]
        if len(set(prior_start_candidates)) == 1:
            prior_capex = select("prior_capex", ANNUAL_CONCEPTS["capex"], prior_candidates[-1], prior_start_candidates[0])
            if prior_capex is not None and capex_abs is not None and abs(prior_capex) > 0:
                growth_pct = float((capex_abs / abs(prior_capex) - 1) * 100)
                if math.isfinite(growth_pct):
                    values["capex_growth_pct"] = growth_pct
    def derived_evidence(key: str, formula: str, inputs: list[str], missing_reason: str | None = None) -> dict[str, Any]:
        result = values[key]
        return {"value": result, "unit": "USD" if key in {"cash_capex", "fcf", "nopat", "average_invested_capital"} else "percent" if key.endswith("_pct") else None,
                "period_start": start, "period_end": end, "formula": formula,
                "inputs": {name: evidence.get(name) for name in inputs}, "missing_reason": None if result is not None else missing_reason}
    derived = {
        "cash_capex": derived_evidence("cash_capex", "abs(reported CapEx cash outflow)", ["capex"], "exact consolidated USD CapEx fact missing or conflicting"),
        "fcf": derived_evidence("fcf", "CFO - abs(cash CapEx)", ["cfo", "capex"], "CFO or exact CapEx fact missing or conflicting"),
        "capex_revenue_pct": derived_evidence("capex_revenue_pct", "abs(CapEx) / revenue * 100", ["capex", "revenue"], "CapEx or positive revenue missing"),
        "capex_cfo_pct": derived_evidence("capex_cfo_pct", "abs(CapEx) / CFO * 100", ["capex", "cfo"], "CapEx or positive CFO missing"),
        "capex_growth_pct": derived_evidence("capex_growth_pct", "(current FY abs(CapEx) / prior FY abs(CapEx) - 1) * 100", ["capex", "prior_capex"], "current and prior comparable annual CapEx facts required; prior CapEx must be positive"),
        "effective_tax_rate_pct": derived_evidence("effective_tax_rate_pct", "tax expense / pretax income * 100", ["tax", "pretax"], "require positive pretax and tax rate between 0% and 100%"),
        "average_invested_capital": derived_evidence("average_invested_capital", "mean(beginning and ending equity + debt - cash equivalents)", ["equity", "debt_total", "debt_current", "debt_noncurrent", "cash", "begin_equity", "begin_debt_total", "begin_debt_current", "begin_debt_noncurrent", "begin_cash"], "require exact beginning and ending equity, complete debt, and cash equivalents"),
        "nopat": derived_evidence("nopat", "FY EBIT * (1 - effective tax rate)", ["operating_income", "tax", "pretax"], "require FY EBIT and valid effective tax rate"),
        "roic_proxy_pct": derived_evidence("roic_proxy_pct", "NOPAT / average invested capital * 100", ["operating_income", "tax", "pretax", "equity", "debt_total", "debt_current", "debt_noncurrent", "cash", "begin_equity", "begin_debt_total", "begin_debt_current", "begin_debt_noncurrent", "begin_cash"], "require valid tax rate and positive average invested capital"),
        "capex_to_d_and_a_pct": derived_evidence("capex_to_d_and_a_pct", "abs(CapEx) / exact pure D&A * 100", ["capex", "d_and_a"], "exact pure D&A and CapEx facts required; proxy concepts are not substituted"),
    }
    return {"status": "ok", "period_start": start, "period_end": end, "filing_date": payload.get("filing_date"),
            "form": payload.get("form"), "accession": payload.get("accession"), "currency": "USD", "annual_days": annual_days,
            "values": values, "issues": list(dict.fromkeys(issues)), "evidence": evidence, "derived_evidence": derived, "raw_inputs": rows,
            "formulas": {"fcf": "CFO - abs(cash CapEx)", "ROIC proxy": "FY EBIT * (1 - effective tax rate) / mean(beginning and ending equity + interest-bearing debt - cash equivalents)",
                         "capex growth": "(current FY abs(CapEx) / prior FY abs(CapEx) - 1) * 100",
                         "D&A basis": "exact us-gaap_DepreciationDepletionAndAmortization only; PP&E-only depreciation and broader amortization/accretion remain separately labeled proxies"}}


def research_row(record: dict[str, Any]) -> dict[str, Any]:
    symbol = record.get("symbol")
    annual_record = record.get("bigtech_annual") or {}
    raw_annual = annual_record.get("payload") if isinstance(annual_record, dict) else None
    annual = annual_metrics(raw_annual)
    issues = list(annual["issues"])
    refresh_error = annual_record.get("refresh_error") if isinstance(annual_record, dict) else None
    if isinstance(raw_annual, dict):
        refresh_error = refresh_error or raw_annual.get("refresh_error")
        payload_policy = raw_annual.get("amendment_policy")
        attempt_policy = refresh_error.get("amendment_policy") if isinstance(refresh_error, dict) else None
    else:
        payload_policy = None
        attempt_policy = None
    if isinstance(annual_record, dict) and annual_record.get("status") not in (None, "ok"):
        reason = refresh_error.get("reason") if isinstance(refresh_error, dict) else None
        issues.append("latest annual SEC refresh status is " + str(annual_record["status"]) + (f": {reason}" if reason else "; previously successful filing values retained when available"))
    if isinstance(refresh_error, dict) and not any("latest annual SEC refresh" in issue for issue in issues):
        issues.append("latest annual SEC refresh failed: " + str(refresh_error.get("reason") or refresh_error.get("status") or "unknown error"))
    if isinstance(payload_policy, dict) and payload_policy.get("warning"):
        issues.append("cached filing policy: " + str(payload_policy["warning"]))
    if isinstance(attempt_policy, dict) and attempt_policy.get("warning"):
        issues.append("latest refresh policy: " + str(attempt_policy["warning"]))
    quarters = []
    for row in record.get("earnings") or []:
        source = row.get("income_source")
        if source not in {"SEC_OMDO_CANONICAL", "SEC_OMDO_TSM_6K"} or not row.get("income_accession"):
            continue
        p = str(row.get("fiscal_period", ""))
        metric_currency = "TWD" if source == "SEC_OMDO_TSM_6K" else "USD"
        rev = _dec(row.get("revenue_twd_million" if metric_currency == "TWD" else "revenue_usd_b"))
        op = _dec(row.get("operating_income_twd_million" if metric_currency == "TWD" else "operating_income_usd_b"))
        usd_revenue = _dec(row.get("revenue_usd_b"))
        usd_operating_income = _dec(row.get(
            "estimated_operating_income_usd_b" if source == "SEC_OMDO_TSM_6K" else "operating_income_usd_b"
        ))
        quarters.append({"period": p, "currency": metric_currency, "revenue": str(rev) if rev is not None else None,
                         "operating_income": str(op) if op is not None else None, "filing_date": row.get("report_date"),
                         "accession": row.get("income_accession"), "source_url": row.get("source_url"), "source": source,
                         "usd_revenue": str(usd_revenue) if usd_revenue is not None else None,
                         "usd_operating_income": str(usd_operating_income) if usd_operating_income is not None else None})
    quarters.sort(key=lambda r: _quarter_slot(r["period"]) if _quarter_slot(r["period"]) is not None else -1, reverse=True)
    quarters = quarters[:4]
    currencies = {q["currency"] for q in quarters}
    contiguous = len(quarters) == 4 and len(currencies) == 1
    if contiguous:
        # Canonical periods can be FY2026Q2 (TSM) or 2026Q2 (US).
        slots = [_quarter_slot(q["period"]) for q in quarters]
        contiguous = all(v is not None for v in slots) and len(set(slots)) == 4 and max(slots) - min(slots) == 3
    currency = next(iter(currencies)) if contiguous else None
    ttm_revenue = ttm_op = None
    if contiguous:
        scale = Decimal(10**6) if currency == "TWD" else Decimal(10**9)
        if all(q["revenue"] is not None for q in quarters):
            ttm_revenue = sum((_dec(q["revenue"]) for q in quarters), Decimal(0)) * scale
        if all(q["operating_income"] is not None for q in quarters):
            ttm_op = sum((_dec(q["operating_income"]) for q in quarters), Decimal(0)) * scale
    elif record.get("earnings"):
        issues.append("TTM requires four contiguous periods with matching reported currency and complete revenue/operating income")
    sources = {q["source"] for q in quarters}
    if not quarters:
        usd_period_status = "missing_periods"
    elif len(quarters) != 4:
        usd_period_status = "insufficient_periods"
    elif len(sources) != 1:
        usd_period_status = "mixed_sources"
    elif not contiguous:
        usd_period_status = "noncontiguous_periods"
    else:
        usd_period_status = "complete"
    ttm_usd = _ttm_usd_metrics(quarters, usd_period_status)
    fund = record.get("fundamentals") or {}
    def num(k):
        try:
            return _dec(fund.get(k))
        except ValueError:
            return None
    price, cap = num("quote_price"), num("market_cap_usd")
    quote_time, mkt_ccy = fund.get("quote_time"), fund.get("market_cap_currency")
    quote_ok = False
    try:
        parsed_quote = datetime.fromisoformat(quote_time) if quote_time else None
        quote_ok = bool(parsed_quote and parsed_quote.tzinfo and mkt_ccy == "USD")
    except (TypeError, ValueError):
        pass
    eps1, eps2 = num("eps_est_current_y"), num("eps_est_next_y")
    fpe = price / eps1 if quote_ok and price is not None and price > 0 and eps1 is not None and eps1 > 0 else None
    growth = (eps2 / eps1 - 1) * 100 if eps1 is not None and eps1 > 0 and eps2 is not None else None
    peg = fpe / growth if fpe is not None and growth is not None and growth > 0 else None
    eps_basis = fund.get("forward_pe_source") or fund.get("income_source") or "current/next FY consensus estimate fields"
    if "RAW_FALLBACK" in str(eps_basis).upper():
        issues.append("FY EPS estimate uses RAW_FALLBACK source; confirm estimate basis before peer comparison")
    if eps1 is not None and Decimal(0) < eps1 < Decimal("0.10"):
        issues.append("small-base EPS turnaround: FY1 consensus EPS below $0.10; PEG is highly sensitive and not a cheapness signal")
    # EV only when disclosed balance-sheet values are USD and date is explicit.
    debt, cash = num("total_debt_latest"), num("cash_latest")
    balance_date = fund.get("report_date")
    ev = cap + debt - cash if quote_ok and cap is not None and debt is not None and cash is not None and fund.get("financial_currency") == "USD" and balance_date else None
    ev_ebit = ev / ttm_op if ev is not None and ttm_op is not None and currency == "USD" and ttm_op > 0 else None
    if not quote_ok:
        issues.append("valuation unavailable: require timezone-aware quote and USD market currency")
    if peg is None:
        issues.append("PEG unavailable: require positive current/next FY consensus EPS and positive FY1→FY2 growth")
    if ev is None:
        issues.append("EV unavailable: require USD market cap, disclosed USD debt/cash, and balance-sheet report date")
    return {"symbol": symbol, "quarters": quarters, "ttm": {"currency": currency, "periods": [q["period"] for q in quarters],
            "revenue": str(ttm_revenue) if ttm_revenue is not None else None, "operating_income": str(ttm_op) if ttm_op is not None else None,
            "operating_margin_pct": _safe_ratio(ttm_op, ttm_revenue), "usd": ttm_usd}, "annual": annual,
            "annual_refresh": {"status": annual_record.get("status") if isinstance(annual_record, dict) else None,
                "attempted_at": annual_record.get("attempted_at") if isinstance(annual_record, dict) else None,
                "refresh_error": refresh_error, "amendment_policy": payload_policy,
                "latest_attempt_amendment_policy": attempt_policy},
            "valuation": {"quote_time": quote_time, "quote_price": str(price) if price is not None else None,
                "market_cap_usd": str(cap) if quote_ok and cap is not None else None, "fpe_fy1": str(fpe) if fpe is not None else None,
                "eps_est_current_y": str(eps1) if eps1 is not None else None, "eps_est_next_y": str(eps2) if eps2 is not None else None,
                "eps_growth_fy1_to_fy2_pct": str(growth) if growth is not None else None, "peg_fy1_to_fy2": str(peg) if peg is not None else None,
                "eps_estimate_source": eps_basis, "eps_estimate_security_basis": "per quoted security; confirm ADR basis and source currency before comparing",
                "peg_basis": "FY1→FY2 one-year consensus; not historical GAAP or long-run CAGR",
                "enterprise_value_usd": str(ev) if ev is not None else None, "balance_report_date": balance_date,
                "ev_ebit_ttm": str(ev_ebit) if ev_ebit is not None else None,
                "ev_formula": "USD market cap + reported USD total debt - reported cash equivalents; no Yahoo EV"},
            "market_inputs": {k: fund.get(k) for k in ("quote_price", "quote_time", "market_cap_currency", "financial_currency", "market_cap_usd", "total_debt_latest", "cash_latest", "report_date", "eps_est_current_y", "eps_est_next_y", "forward_pe_source", "sec_evidence_json")},
            "issues": list(dict.fromkeys(issues)), "formulas": {"FPE": "quote price / current FY consensus EPS", "PEG": "FPE / ((next FY EPS / current FY EPS - 1) * 100)",
                "TTM": "sum of four contiguous fiscal quarters in one reported currency", "EV/EBIT": "(USD market cap + USD debt - USD cash) / USD TTM EBIT"}}


def refresh_plan(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    missing = [r["symbol"] for r in records if research_row(r)["annual"]["status"] != "ok"]
    jobs = []
    if records:
        symbols = [r["symbol"] for r in records]
        jobs.append(
            {
                "dataset": "SEC canonical quarters",
                "provider": "omdo",
                "endpoint": "/v1/companies/{symbol}/financials",
                "symbols": symbols,
                "argv": ["uv", "run", "python", "-m", "src.data_provider", "refresh", "--dataset", "financials", "--symbols", ",".join(symbols)],
            }
        )
        jobs.append(
            {
                "dataset": "market valuation inputs",
                "provider": "omdo",
                "endpoint": "/v1/companies/{symbol}/snapshot",
                "symbols": symbols,
                "argv": ["uv", "run", "python", "-m", "src.data_provider", "refresh", "--dataset", "snapshot", "--symbols", ",".join(symbols)],
            }
        )
    if missing:
        jobs.append(
            {
                "dataset": "annual SEC metrics",
                "provider": "omdo",
                "endpoint": "/v1/companies/{symbol}/balance-sheets",
                "symbols": missing,
                "argv": ["uv", "run", "python", "-m", "src.data_provider", "refresh", "--dataset", "balance_sheets", "--symbols", ",".join(missing)],
            }
        )
    return jobs


def format_research_tables(records: list[dict[str, Any]]) -> str:
    rows = [research_row(r) for r in records]
    def cell(x):
        if x is None: return "—"
        if isinstance(x, float): return f"{x:.2f}"
        if isinstance(x, str):
            try:
                n = Decimal(x)
                if n.is_finite() and n != n.to_integral_value(): return f"{n:.2f}"
            except InvalidOperation:
                pass
        return html.escape(str(x), quote=False).replace("|", "&#124;").replace("\n", " ")
    def table(headers, values):
        return ["| " + " | ".join(headers) + " |", "| " + " | ".join("---" for _ in headers) + " |"] + ["| " + " | ".join(cell(v) for v in row) + " |" for row in values]
    lines = ["# Big Tech v2 · deterministic metrics", "", "## Quarterly / TTM operations", ""]
    lines += table(["Symbol", "TTM periods", "Currency", "Revenue", "Operating income", "Operating margin %",
                    "USD revenue TTM ($B)", "USD revenue status", "USD operating income TTM ($B)", "USD EBIT basis / status"],
                   [[r["symbol"], ", ".join(r["ttm"]["periods"]), r["ttm"]["currency"], r["ttm"]["revenue"],
                     r["ttm"]["operating_income"], r["ttm"]["operating_margin_pct"],
                     r["ttm"]["usd"]["reported_revenue"]["value"], r["ttm"]["usd"]["reported_revenue"]["status"],
                     r["ttm"]["usd"]["operating_income"]["value"],
                     f"{r['ttm']['usd']['operating_income']['basis'] or '—'} ({r['ttm']['usd']['operating_income']['status']})"]
                    for r in rows])
    lines += ["", "## Annual CapEx and ROIC proxy", ""]
    lines += table(["Symbol", "FY end", "Revenue", "CFO", "Cash CapEx", "FCF", "CapEx/revenue %", "CapEx/CFO %", "CapEx growth %", "CapEx/D&A %", "ROIC proxy %"], [[r["symbol"], r["annual"].get("period_end"), *[r["annual"].get("values", {}).get(k) for k in ("revenue", "cfo", "cash_capex", "fcf", "capex_revenue_pct", "capex_cfo_pct", "capex_growth_pct", "capex_to_d_and_a_pct", "roic_proxy_pct")]] for r in rows])
    lines += ["", "## Dated valuation", ""]
    lines += table(["Symbol", "Quote time", "FPE FY1", "PEG FY1→FY2", "EV/EBIT TTM", "Basis / issue"], [[r["symbol"], r["valuation"]["quote_time"], r["valuation"]["fpe_fy1"], r["valuation"]["peg_fy1_to_fy2"], r["valuation"]["ev_ebit_ttm"], "; ".join(r["issues"])] for r in rows])
    lines += ["", "FY cash CapEx is abs(reported cash payments); FCF = CFO − cash CapEx. ROIC is a same-FY tax-adjusted EBIT proxy using reported equity, interest-bearing debt, and cash equivalents. PEG is consensus FY1→FY2 only. Missing or invalid inputs remain unavailable."]
    return "\n".join(lines) + "\n"
