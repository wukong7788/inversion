"""Frozen v2 rules; all money is Decimal and all candidate ordering is deterministic."""
from __future__ import annotations
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import os
from typing import Any
from zoneinfo import ZoneInfo
import hashlib, json, time

from src.data_provider import DataProvider, ProviderStatus, create_data_provider
from .models import InputError, decimal, normalized_context

RULES_VERSION = "v2"
D0, ONE, HUNDRED = Decimal("0"), Decimal("1"), Decimal("100")

def bull_put_payoff(short_strike: Decimal, long_strike: Decimal, credit: Decimal, multiplier: Decimal, fee: Decimal) -> dict[str, Decimal]:
    width=short_strike-long_strike
    return {"max_profit_usd":credit*multiplier-fee,"max_loss_usd":(width-credit)*multiplier+fee,"breakeven_at_expiry":short_strike-credit+fee/multiplier}

def protective_put_payoff(shares: int | Decimal | float, stock_price: Decimal, strike: Decimal, ask: Decimal, multiplier: Decimal, quantity: int, fee: Decimal, terminal_price: Decimal) -> Decimal:
    premium=ask*multiplier*quantity+fee
    return Decimal(str(shares))*(terminal_price-stock_price)+Decimal(quantity)*multiplier*max(strike-terminal_price,D0)-premium

def leap_call_payoff(strike: Decimal, ask: Decimal, multiplier: Decimal, fee: Decimal, terminal_price: Decimal) -> dict[str, Decimal]:
    premium=ask*multiplier+fee
    return {"premium_total_usd":premium,"breakeven_at_expiry":strike+ask+fee/multiplier,"pnl_at_expiry_usd":multiplier*max(terminal_price-strike,D0)-premium}

def _iso(value: Any) -> datetime | None:
    if not isinstance(value, str): return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)
    except ValueError: return None

def _completed_date(analysis_at: datetime, *, provider: DataProvider | None = None) -> date:
    """Resolve the latest completed NYSE trading session using DataProvider or NY calendar fallback."""
    ny_tz = ZoneInfo("America/New_York")
    ny = analysis_at.replace(tzinfo=ny_tz) if analysis_at.tzinfo is None else analysis_at.astimezone(ny_tz)
    active_provider = provider
    if active_provider is None and os.environ.get("OMDO_API_KEY", "").strip():
        active_provider = create_data_provider()
    if active_provider is not None:
        envelope = active_provider.get_market_sessions(
            (ny.date() - timedelta(days=30)).isoformat(),
            ny.date().isoformat(),
            calendar="XNYS",
        )
        if envelope.status == ProviderStatus.OK and envelope.data:
            for session in reversed(envelope.data):
                if session.close_at.astimezone(ny_tz) <= ny:
                    return session.session_date
    candidate = ny.date() if (ny.hour, ny.minute) >= (16, 0) and ny.weekday() < 5 else ny.date() - timedelta(days=1)
    while candidate.weekday() >= 5:
        candidate -= timedelta(days=1)
    return candidate

def _bar_date(row: dict[str, Any]) -> date | None:
    raw = row.get("date", row.get("timestamp"))
    if raw is None: return None
    try: return datetime.fromisoformat(str(raw).replace("Z", "+00:00")).date()
    except ValueError: return None

def _bars(raw: list[Any], completed: date) -> list[dict[str, Any]]:
    values: list[dict[str, Any]] = []
    seen:set[date] = set()
    for row in raw:
        if not isinstance(row, dict): continue
        d = _bar_date(row)
        if d is None or d > completed or d in seen or d.weekday() >= 5: continue
        try:
            close, low = decimal(row.get("close"), "daily close"), decimal(row.get("low"), "daily low")
        except InputError: continue
        if close <= 0 or low <= 0: continue
        seen.add(d)
        values.append({"date": d, "close": close, "low": low})
    return sorted(values, key=lambda item: item["date"])

def _technical(bars: list[dict[str, Any]]) -> tuple[dict[str, Any], list[str]]:
    if len(bars) < 65: return {"available": False}, ["INSUFFICIENT_COMPLETED_DAILY_BARS"]
    c = [x["close"] for x in bars]; lows = [x["low"] for x in bars]
    sma5 = sum(c[-5:]) / 5; sma20 = sum(c[-20:]) / 20; sma20_old = sum(c[-25:-5]) / 20
    dds = [c[i] / max(c[max(0, i-59):i+1]) - ONE for i in range(len(c))]
    return {"available": True, "income_ready": c[-1] > sma20 and sma20 >= sma20_old,
            "recent_oversold": any(x <= Decimal("-0.15") for x in dds[-5:]),
            "rebound_confirmed": lows[-3] <= lows[-2] <= lows[-1] and c[-1] > sma5,
            "daily_bar_asof": bars[-1]["date"].isoformat(), "sma5": sma5, "sma20": sma20}, []

def _field(row: dict[str, Any], *names: str) -> Any:
    for name in names:
        if name in row: return row[name]
    return None

def _contract(row: dict[str, Any], symbol: str, today: date) -> dict[str, Any] | None:
    if not isinstance(row, dict): return None
    right = str(_field(row, "right", "put_call", "type", "option_type") or "").upper()
    if right in {"P", "PUT"}: right="PUT"
    elif right in {"C", "CALL"}: right="CALL"
    else: return None
    try:
        expiry = date.fromisoformat(str(_field(row, "expiry", "expiration", "expiration_date"))[:10])
        strike, bid, ask, multiplier = (decimal(_field(row, key), key) for key in ("strike", "bid", "ask", "multiplier"))
    except (InputError, ValueError): return None
    if expiry <= today or multiplier <= 0 or strike <= 0 or bid <= 0 or ask < bid: return None
    currency = str(_field(row, "currency") or "USD").upper()
    if currency != "USD" or row.get("adjusted") is True or row.get("standard") is False or row.get("deliverable") not in (None, "standard", "shares"): return None
    mid=(bid+ask)/2
    if mid <= 0 or (ask-bid)/mid > Decimal("0.20"): return None
    row_symbol=str(_field(row, "symbol", "underlying") or symbol).upper()
    if row_symbol != symbol: return None
    identifier=str(_field(row, "identifier", "contract", "contract_id") or f"{symbol}-{expiry}-{right}-{strike}")
    def optional(name: str) -> Decimal | None:
        value=_field(row, name)
        try: return decimal(value, name) if value is not None else None
        except InputError: return None
    return {"identifier": identifier, "symbol": symbol, "right": right, "expiry": expiry, "strike": strike, "bid": bid, "ask": ask, "mid":mid, "multiplier": multiplier,
            "delta": optional("delta"), "bid_size": optional("bid_size"), "ask_size": optional("ask_size"), "quote_asof": _field(row,"quote_asof","quote_time","timestamp"), "terms_verified": bool(row.get("currency") and row.get("deliverable") in ("standard","shares") and row.get("standard") is True), "raw":row}

def _quote_ok(c: dict[str, Any], side: str, quantity: int=1) -> tuple[bool, list[str]]:
    warnings=[]; size=c[f"{side}_size"]
    if size is None: warnings.append("QUOTE_SIZE_UNKNOWN")
    elif size < quantity: return False, ["INSUFFICIENT_QUOTE_SIZE"]
    return True,warnings

def _fee(context: dict[str, Any], legs: int, quantity: int) -> Decimal | None:
    value=context["costs"].get("fee_per_contract_per_side_usd")
    return None if value is None else value * Decimal(legs * 2 * quantity)

def _event_gate(context: dict[str, Any], expiry: date, *, leap: bool, today: date) -> str | None:
    event=context["events"]; status=event.get("earnings_status", "unknown"); raw=event.get("next_earnings_date")
    if not leap and status == "not_applicable" and str(event.get("asset_type", "")).upper() == "ETF":
        return None
    try: earnings=date.fromisoformat(str(raw)[:10]) if raw else None
    except ValueError: return "EARNINGS_DATE_INVALID"
    if leap:
        if status != "confirmed" or earnings is None: return "EARNINGS_UNCONFIRMED"
        if earnings < today: return "EARNINGS_DATE_STALE"
        return "EARNINGS_WITHIN_7_DAYS" if earnings <= today+timedelta(days=7) else None
    if status != "confirmed" or earnings is None: return "EARNINGS_UNCONFIRMED"
    if earnings < today: return "EARNINGS_DATE_STALE"
    return "EARNINGS_INSIDE_SPREAD" if earnings <= expiry else None

def _candidate_base(c: dict[str, Any]) -> dict[str, Any]:
    result = {k: (v.isoformat() if isinstance(v,date) else str(v) if isinstance(v,Decimal) else v) for k,v in c.items() if k not in {"raw", "delta", "bid_size", "ask_size"}}
    result["delayed"] = bool(c["raw"].get("delayed") or c["raw"].get("is_delayed"))
    return result

def _trusted_delta(contract: dict[str, Any], analysis_at: datetime) -> bool:
    """Accept only a source-attributed, timely external Greeks observation."""
    observed = _iso(contract["raw"].get("delta_asof"))
    source = str(contract["raw"].get("delta_source", "")).upper()
    return (
        contract["delta"] is not None
        and observed is not None
        and source in {"IB", "IBKR", "VERIFIED"}
        and 0 <= (analysis_at - observed).total_seconds() <= 120
    )

def _bps(context: dict[str, Any], contracts: list[dict[str, Any]], S: Decimal, today: date, analysis_at: datetime) -> tuple[list[dict[str,Any]], list[str]]:
    fee=_fee(context,2,1); failures=[]; output=[]
    if fee is None: return [], ["FEE_ESTIMATE_REQUIRED"]
    puts=[c for c in contracts if c["right"]=="PUT" and 30 <= (c["expiry"]-today).days <=60]
    by_exp:dict[date,list[dict[str,Any]]]={}
    for c in puts: by_exp.setdefault(c["expiry"],[]).append(c)
    for expiry, group in by_exp.items():
        shorts=[]
        for c in group:
            delta=c["delta"]
            trusted=_trusted_delta(c, analysis_at)
            eligible=Decimal("0.15") <= abs(delta) <= Decimal("0.25") if trusted else Decimal("0.90") <= c["strike"]/S <= Decimal("0.95")
            if eligible: shorts.append((c,trusted))
        for short,trusted in shorts:
            lowers=sorted((c for c in group if c["strike"] < short["strike"] and c["multiplier"]==short["multiplier"]), key=lambda c:c["strike"], reverse=True)[:5]
            for long in lowers:
                ok1,w1=_quote_ok(short,"bid"); ok2,w2=_quote_ok(long,"ask")
                if not (ok1 and ok2): continue
                credit=short["bid"]-long["ask"]; width=short["strike"]-long["strike"]
                if not (D0 < credit < width): continue
                m=short["multiplier"]; payoff=bull_put_payoff(short["strike"],long["strike"],credit,m,fee); profit=payoff["max_profit_usd"]; loss=payoff["max_loss_usd"]
                if loss > context["max_new_loss_usd"] or profit/(width*m) < Decimal("0.20"): continue
                event=_event_gate(context,expiry,leap=False,today=today)
                candidate={"identifier":f"{short['identifier']} / {long['identifier']}","quantity":1,"short_leg":_candidate_base(short),"long_leg":_candidate_base(long),"conservative_credit_usd":credit,"mid_credit_usd":short["mid"]-long["mid"],**payoff,"budget_fraction":loss/context["max_new_loss_usd"],"buffer_fraction":(S-short["strike"])/S,"delta_verified":trusted,"warnings":w1+w2}
                candidate["_sort"]=(abs((expiry-today).days-45),abs((abs(short["delta"])-Decimal("0.20")) if trusted else short["strike"]/S-Decimal("0.93")),width,(short["ask"]-short["bid"])/short["mid"]+(long["ask"]-long["bid"])/long["mid"],candidate["identifier"])
                if event: candidate["_event"] = event
                output.append(candidate)
    if not output: failures.append("NO_BULL_PUT_SPREAD_WITHIN_RULES")
    return sorted(output,key=lambda c:c["_sort"]),failures

def _protect(context: dict[str,Any], contracts:list[dict[str,Any]], S:Decimal,today:date)->tuple[list[dict[str,Any]],list[str],list[dict[str,Any]]]:
    fee=_fee(context,1,1); hedge=context["hedge"]
    if fee is None:return [],["FEE_ESTIMATE_REQUIRED"],[]
    puts=[c for c in contracts if c["right"]=="PUT" and hedge["horizon_days"] <= (c["expiry"]-today).days <= hedge["horizon_days"]+45]
    out=[]
    by_expiry: dict[date, list[dict[str, Any]]] = {}
    for c in puts: by_expiry.setdefault(c["expiry"], []).append(c)
    for expiry_group in by_expiry.values():
      target=S*(ONE-hedge["deductible_fraction"])
      eligible=[c for c in expiry_group if target <= c["strike"] <= S]
      if not eligible: continue
      nearest=min(c["strike"] for c in eligible)
      for c in (c for c in eligible if c["strike"] == nearest):
        n=int((Decimal(context["shares"])*hedge["coverage_fraction"]/c["multiplier"]).to_integral_value(rounding="ROUND_FLOOR"))
        if n < 1: continue
        ok,w=_quote_ok(c,"ask",n)
        if not ok:continue
        round_trip_fee = _fee(context,1,n)
        assert round_trip_fee is not None
        total=c["ask"]*c["multiplier"]*n + round_trip_fee
        covered=c["multiplier"]*n; scenarios=[]
        for pct in (Decimal("-0.30"),Decimal("-0.20"),Decimal("-0.10"),D0,Decimal("0.20")):
            st=S*(ONE+pct); unprotected=Decimal(context["shares"])*(st-S)
            protected=protective_put_payoff(context["shares"], S, c["strike"], c["ask"], c["multiplier"], n, round_trip_fee, st)
            scenarios.append({"stock_change_fraction":pct,"unprotected_pnl_usd":unprotected,"protected_pnl_usd":protected})
        cand={"identifier":c["identifier"],"put_leg":_candidate_base(c),"quantity":n,"covered_shares":covered,"uncovered_shares":Decimal(context["shares"])-covered,"actual_coverage":covered/Decimal(context["shares"]),"premium_total_usd":total,"premium_budget_gap_usd":max(total-hedge["max_premium_usd"],D0),"warnings":w,"scenario_table":scenarios,"_sort":(total,c["identifier"])}
        out.append(cand)
    if not out:return [],["INSUFFICIENT_SHARES_FOR_STANDARD_HEDGE" if Decimal(context["shares"])*hedge["coverage_fraction"] < HUNDRED else "NO_PROTECTIVE_PUT_WITHIN_RULES"],[]
    out.sort(key=lambda x:x["_sort"]); return out,[],out[0]["scenario_table"]

def _leap(context:dict[str,Any],contracts:list[dict[str,Any]],S:Decimal,today:date,analysis_at:datetime)->tuple[list[dict[str,Any]],list[str]]:
    fee=_fee(context,1,1); leap=context["leap"]
    if fee is None:return [],["FEE_ESTIMATE_REQUIRED"]
    out=[]
    for c in contracts:
        dte=(c["expiry"]-today).days
        if c["right"]!="CALL" or not (365<=dte<=730) or not c["strike"]<S: continue
        delta=c["delta"]; trusted=_trusted_delta(c, analysis_at)
        if not (Decimal("0.65")<=abs(delta)<=Decimal("0.80") if trusted else Decimal("0.75")<=c["strike"]/S<=Decimal("0.95")):continue
        ok,w=_quote_ok(c,"ask");
        if not ok:continue
        intrinsic=S-c["strike"]; tv=c["ask"]-intrinsic
        if tv < 0:continue
        payoff_at_spot=leap_call_payoff(c["strike"], c["ask"], c["multiplier"], fee, S)
        total=payoff_at_spot["premium_total_usd"]
        if total>context["max_new_loss_usd"] or tv/S>leap["max_time_value_fraction"]:continue
        scenarios=[]
        for pct in (Decimal("-0.30"),Decimal("-0.20"),Decimal("-0.10"),D0,Decimal("0.20")):
            st=S*(ONE+pct); scenarios.append({"stock_change_fraction":pct,"leap_pnl_at_expiry_usd":leap_call_payoff(c["strike"], c["ask"], c["multiplier"], fee, st)["pnl_at_expiry_usd"],"stock_pnl_for_multiplier_usd":c["multiplier"]*(st-S)})
        cand={"identifier":c["identifier"],"quantity":1,"call_leg":_candidate_base(c),"premium_total_usd":total,"max_loss_usd":total,"intrinsic_value_usd":intrinsic,"time_value_usd":tv,"time_value_fraction":tv/S,"breakeven_at_expiry":payoff_at_spot["breakeven_at_expiry"],"relative_value_assessment":"UNKNOWN","delta_verified":trusted,"warnings":w,"scenario_table":scenarios,"_sort":(abs(dte-leap["target_dte"]),abs((abs(delta)-Decimal("0.75")) if trusted else c["strike"]/S-Decimal("0.85")),tv/S,(c["ask"]-c["bid"])/c["mid"],c["identifier"])};out.append(cand)
    return sorted(out,key=lambda x:x["_sort"]), ([] if out else ["NO_LEAP_CALL_WITHIN_RULES"])

def analyze_snapshot(raw: dict[str,Any], *, provider: DataProvider | None = None) -> dict[str,Any]:
    started = time.monotonic()
    context=normalized_context(raw); analysis_at=_iso(raw.get("analysis_at"))
    if analysis_at is None: raise InputError("analysis_at must be an ISO timestamp for replay")
    calendar_today=analysis_at.astimezone(ZoneInfo("America/New_York")).date(); completed=_completed_date(analysis_at, provider=provider)
    bars=_bars(raw.get("daily_bars",[]),completed); tech, failures=_technical(bars)
    if not bars or bars[-1]["date"] != completed: failures.append("DAILY_BARS_STALE")
    try:S=decimal(_field(raw.get("underlying",{}),"price","latest_price","last_price","close"),"underlying price")
    except InputError: S=None;failures.append("UNDERLYING_PRICE_UNAVAILABLE")
    contracts=[c for row in raw.get("contracts",[]) if (c:=_contract(row,context["symbol"],calendar_today))]
    status="WATCH"; strategy="NONE"; matched=[]; warnings=[]; primary=None; alternative=None; scenarios=[]; why_not=[]
    if context["has_open_options"] is not False:
        failures.append("OPEN_OPTIONS_STATUS_UNKNOWN" if context["has_open_options"] is None else "OPEN_OPTIONS_REQUIRE_MANUAL_REVIEW");warnings.append("V1 does not inspect existing options; no newly sized structure is produced.")
    elif context["position_state"] == "unknown":
        failures.append("POSITION_STATE_UNKNOWN")
    elif context["shares"]>0 and (context["position_state"]=="heavy" or context["intent"]=="protect"):
        strategy="PROTECTIVE_PUT";matched.append("HEAVY_OR_PROTECT_POSITION_PRIORITY")
        why_not.extend(["Existing heavy/protection-requested shares take priority over new Bull Put Spread or LEAP directional risk.", "Protective Put is evaluated without a trend or earnings-entry gate."])
        if not context["hedge"]:failures.append("HEDGE_REQUIREMENTS_MISSING")
        elif S is not None:
            candidates,more,scenarios=_protect(context,contracts,S,calendar_today);failures+=more
            if candidates:
                primary=candidates[0];alternative=candidates[1] if len(candidates)>1 else None;status="CANDIDATE" if primary["premium_budget_gap_usd"]==0 else "WATCH"
    elif context["intent"]=="protect": strategy="NONE";status="BLOCKED";failures.append("NO_SHARES_TO_HEDGE")
    elif not context["conviction_approved"] or not context["allow_add_risk"]:
        failures.append("NEW_DIRECTIONAL_RISK_NOT_AUTHORIZED")
    elif S is None: pass
    else:
        leap_ready=tech.get("available") and tech.get("recent_oversold") and tech.get("rebound_confirmed")
        income_ready=tech.get("available") and tech.get("income_ready")
        wanted="LEAP_CALL" if context["intent"]=="leap" or (context["intent"]=="auto" and tech.get("recent_oversold")) else "BULL_PUT_SPREAD"
        strategy=wanted
        if wanted=="LEAP_CALL":
            matched.append("LEAP_INTENT_OR_AUTO_OVERSOLD_ROUTE")
            why_not.append("LEAP route was selected by explicit intent or recent oversold condition; it does not fall back to a Bull Put Spread until a new analysis.")
            if not leap_ready: failures.append("LEAP_REBOUND_NOT_CONFIRMED")
            else:
                # Gate once, then candidates have identical event status independent of expiry.
                gate=_event_gate(context,calendar_today+timedelta(days=7),leap=True,today=calendar_today)
                if gate: failures.append(gate)
                else:
                    candidates,more=_leap(context,contracts,S,calendar_today,analysis_at);failures+=more
                    if candidates:primary=candidates[0];alternative=candidates[1] if len(candidates)>1 else None;status="CANDIDATE" if primary["delta_verified"] else "WATCH"
        else:
            matched.append("INCOME_INTENT_OR_STABLE_AUTO_ROUTE")
            why_not.append("Bull Put Spread route was selected by explicit income intent or stable auto route; it does not add a LEAP in the same analysis.")
            if not income_ready: failures.append("INCOME_TREND_RULE_NOT_MET")
            else:
                candidates,more=_bps(context,contracts,S,calendar_today,analysis_at);failures+=more
                eligible=[c for c in candidates if not c.get("_event")]
                if candidates and not eligible: failures.append(candidates[0]["_event"])
                if eligible: primary=eligible[0];alternative=eligible[1] if len(eligible)>1 else None;status="CANDIDATE" if primary["delta_verified"] else "WATCH"
    output_data_mode=raw.get("data_mode","SNAPSHOT")
    if primary and status=="CANDIDATE" and not all((leg or {}).get("terms_verified") for leg in (primary.get("short_leg"), primary.get("long_leg"), primary.get("put_leg"), primary.get("call_leg")) if leg):
        status="WATCH";warnings.append("DELIVERY_TERMS_UNVERIFIED")
    if output_data_mode != "DEMO":
        # LIVE is earned only by coherent, in-session, source-timed observations.
        ny = analysis_at.astimezone(ZoneInfo("America/New_York"))
        active_provider = provider
        if active_provider is None and os.environ.get("OMDO_API_KEY", "").strip():
            active_provider = create_data_provider()
        session = None
        if active_provider is not None:
            envelope = active_provider.get_market_sessions(
                (ny.date() - timedelta(days=14)).isoformat(),
                ny.date().isoformat(),
                calendar="XNYS",
            )
            if envelope.status == ProviderStatus.OK and envelope.data:
                sorted_sessions = sorted(envelope.data, key=lambda s: s.session_date)
                session = next((s for s in sorted_sessions if s.session_date == ny.date()), None)
        if session is None:
            if ny.weekday() >= 5 or not ((9, 30) <= (ny.hour, ny.minute) < (16, 0)):
                warnings.append("LIVE_OUTSIDE_NYSE_REGULAR_SESSION")
            else:
                warnings.append("LIVE_SESSION_CALENDAR_UNVERIFIED")
        elif not ((ny.hour, ny.minute) >= (9, 30) and ny < session.close_at.astimezone(ZoneInfo("America/New_York"))):
            warnings.append("LIVE_OUTSIDE_NYSE_REGULAR_SESSION")
        underlying_time=_iso(_field(raw.get("underlying", {}), "quote_asof", "quote_time", "timestamp"))
        all_times=[]; quality_failed = underlying_time is None
        for candidate in (primary, alternative):
            if not candidate: continue
            for leg in (candidate.get("short_leg"),candidate.get("long_leg"),candidate.get("put_leg"),candidate.get("call_leg")):
                if not leg: continue
                timestamp=_iso(leg.get("quote_asof"))
                if timestamp is None: quality_failed=True
                else: all_times.append(timestamp)
        if underlying_time is not None: all_times.append(underlying_time)
        if any((analysis_at-t).total_seconds() < 0 or (analysis_at-t).total_seconds() > 120 for t in all_times):
            warnings.append("QUOTE_STALE_OR_FUTURE")
        if quality_failed:
            warnings.append("QUOTE_FRESHNESS_UNVERIFIABLE")
        elif max(all_times) - min(all_times) > timedelta(seconds=60):
            warnings.append("QUOTE_TIME_SKEW_EXCEEDS_60_SECONDS")
        else:
            delayed = any(bool((leg or {}).get("delayed")) for candidate in (primary,alternative) if candidate for leg in (candidate.get("short_leg"),candidate.get("long_leg"),candidate.get("put_leg"),candidate.get("call_leg")))
            if delayed: warnings.append("QUOTE_DELAYED")
        live_bad = any(item in warnings for item in {"LIVE_OUTSIDE_NYSE_REGULAR_SESSION","LIVE_SESSION_CALENDAR_UNVERIFIED","QUOTE_FRESHNESS_UNVERIFIABLE","QUOTE_STALE_OR_FUTURE","QUOTE_TIME_SKEW_EXCEEDS_60_SECONDS","QUOTE_DELAYED"})
        if live_bad:
            output_data_mode="SNAPSHOT"
            if status == "CANDIDATE": status="WATCH"
    allowed={"symbol","intent","conviction_approved","shares","position_state","allow_add_risk","has_open_options","max_new_loss_usd","hedge","leap","costs","events","analysis_at","daily_bars","underlying","contracts","data_mode","fetched_at","source"}
    snapshot=json.dumps({key:value for key,value in raw.items() if key in allowed},sort_keys=True,default=str,separators=(",",":")); snap_id=hashlib.sha256(snapshot.encode()).hexdigest()[:16]
    if strategy == "BULL_PUT_SPREAD": warnings.append("Complete spread management and early assignment can require additional stock and funding; review at 50% planned profit or 14 DTE.")
    elif strategy == "PROTECTIVE_PUT": warnings.append("Partial coverage leaves uncovered shares exposed; protection and its premium end at expiry.")
    elif strategy == "LEAP_CALL": warnings.append("All premium and fees can be lost; stock comparison uses a different initial capital amount.")
    quote_asof = None if not primary else next((leg.get("quote_asof") for leg in (primary.get("short_leg"),primary.get("long_leg"),primary.get("put_leg"),primary.get("call_leg")) if leg), None)
    for candidate in (primary, alternative):
        if candidate: candidate.pop("_sort",None)
    if primary and not scenarios: scenarios=primary.get("scenario_table",[])
    if "DAILY_BARS_STALE" in failures and strategy != "PROTECTIVE_PUT":
        status="WATCH"
    if not why_not:
        why_not.append("No alternate structure is evaluated while required input, event, trend, or quote gates remain unmet.")
    return {"symbol":context["symbol"],"intent":context["intent"],"strategy":strategy,"status":status,"rules_version":RULES_VERSION,"input_snapshot_id":snap_id,"analysis_at":analysis_at.isoformat().replace("+00:00","Z"),"daily_bar_asof":tech.get("daily_bar_asof"),"underlying_asof":_field(raw.get("underlying",{}),"quote_asof","quote_time","timestamp","source_asof"),"quote_asof":quote_asof,"data_mode":output_data_mode,"source":raw.get("source"),"fetched_at":raw.get("fetched_at"),"analysis_elapsed_seconds":round(time.monotonic()-started,6),"position_summary":{"shares":context["shares"],"position_state":context["position_state"],"has_open_options":context["has_open_options"]},"matched_rules":matched,"failed_rules":list(dict.fromkeys(failures)),"warnings":warnings,"why_not_other_structures":why_not,"primary_candidate":primary,"alternative_candidate":alternative,"cost_assumptions":{"fee_per_contract_per_side_usd":context["costs"].get("fee_per_contract_per_side_usd"),"round_trip_fee_formula":"fee_per_contract_per_side_usd × legs × 2 × quantity"},"scenario_table":scenarios,"next_checks":["Refresh final candidate quotes before any decision.","CANDIDATE is a rule-based research candidate, not order authorization or expected-value evidence."]}
