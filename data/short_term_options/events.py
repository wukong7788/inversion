"""OI distribution/delta, unusual option flow, and earnings/macro risk radar filters."""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta
from typing import Any

from .moomoo_client import NY_TZ, _parse_date_prefix, _round_opt, _to_float, _to_int, normalize_symbol

US_MACRO_COUNTRIES: frozenset[str] = frozenset({"united states", "us", "usa", "美国"})
MACRO_TITLE_RE = re.compile(
    r"\b(CPI|PPI|FOMC|Nonfarm|Payrolls?|PCE|GDP|Powell|Fed|ISM|Retail Sales|Unemployment)\b",
    re.IGNORECASE,
)


def compute_underlying_oi_delta(statistics: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute day-over-day Call/Put OI delta while skipping pre-settlement zero rows."""
    valid_rows: list[tuple[str, int, int]] = []
    for row in statistics:
        if not isinstance(row, dict):
            continue
        t = str(row.get("time") or "").strip()
        if not t:
            continue
        call_oi = _to_int(row.get("call_open_interest"))
        put_oi = _to_int(row.get("put_open_interest"))
        if call_oi is None or put_oi is None or call_oi < 0 or put_oi < 0:
            continue
        if call_oi == 0 and put_oi == 0:
            continue
        valid_rows.append((t, call_oi, put_oi))

    valid_rows.sort(key=lambda item: item[0], reverse=True)
    if not valid_rows:
        return {
            "latest_date": None,
            "prev_date": None,
            "call_oi": None,
            "put_oi": None,
            "call_oi_delta": None,
            "put_oi_delta": None,
            "net_oi_delta": None,
            "pcr_oi": None,
        }

    latest_date, call_oi, put_oi = valid_rows[0]
    pcr_oi = round(put_oi / float(call_oi), 4) if call_oi > 0 else None

    if len(valid_rows) < 2:
        return {
            "latest_date": latest_date,
            "prev_date": None,
            "call_oi": call_oi,
            "put_oi": put_oi,
            "call_oi_delta": None,
            "put_oi_delta": None,
            "net_oi_delta": None,
            "pcr_oi": pcr_oi,
        }

    prev_date, prev_call_oi, prev_put_oi = valid_rows[1]
    call_delta = call_oi - prev_call_oi
    put_delta = put_oi - prev_put_oi
    return {
        "latest_date": latest_date,
        "prev_date": prev_date,
        "call_oi": call_oi,
        "put_oi": put_oi,
        "call_oi_delta": call_delta,
        "put_oi_delta": put_delta,
        "net_oi_delta": call_delta + put_delta,
        "pcr_oi": pcr_oi,
    }


def filter_unusual_option_events(
    events: list[dict[str, Any]],
    max_dte: int = 30,
    limit: int = 10,
) -> list[dict[str, Any]]:
    """Parse, filter, flag, and rank unusual option flow events."""
    filtered: list[dict[str, Any]] = []
    for ev in events:
        if not isinstance(ev, dict):
            continue
        dte = _to_int(ev.get("dte") if ev.get("dte") is not None else ev.get("left_day"))
        if dte is None or dte < 0 or dte > max_dte:
            continue
        vo_ratio = _to_float(
            ev.get("vo_ratio")
            if ev.get("vo_ratio") is not None
            else (ev.get("vol_oi_ratio") if ev.get("vol_oi_ratio") is not None else ev.get("volume_oi_ratio"))
        )
        turnover = _to_float(
            ev.get("turnover")
            if ev.get("turnover") is not None
            else (ev.get("amount") if ev.get("amount") is not None else ev.get("premium"))
        )
        volume = _to_int(ev.get("volume"))
        open_interest = _to_int(ev.get("open_interest"))
        strike_price = _to_float(ev.get("strike_price"))
        is_short_term = dte <= 14
        is_high_vo = vo_ratio is not None and vo_ratio >= 1.0

        filtered.append(
            {
                "code": ev.get("code") or ev.get("option_code"),
                "option_type": ev.get("option_type"),
                "strike_price": _round_opt(strike_price, 4),
                "strike_time": ev.get("strike_time") or ev.get("expiry_date"),
                "dte": dte,
                "volume": volume,
                "open_interest": open_interest,
                "vo_ratio": _round_opt(vo_ratio, 4),
                "turnover": _round_opt(turnover, 2),
                "side": ev.get("side") or ev.get("trade_side"),
                "time": ev.get("time") or ev.get("trade_time"),
                "is_short_term": is_short_term,
                "is_high_vo": is_high_vo,
            }
        )

    filtered.sort(
        key=lambda item: (
            1 if item["is_short_term"] else 0,
            item["turnover"] if item["turnover"] is not None else -1.0,
        ),
        reverse=True,
    )
    return filtered[: max(0, limit)]


def build_earnings_date_chunks(
    start_date: date,
    end_date: date,
    max_inclusive_days: int = 7,
) -> list[tuple[date, date]]:
    """Split [start_date, end_date] into contiguous chunks of at most 7 days each."""
    if end_date < start_date:
        return []
    step_days = max(1, max_inclusive_days) - 1
    chunks: list[tuple[date, date]] = []
    cur = start_date
    while cur <= end_date:
        chunk_end = min(end_date, cur + timedelta(days=step_days))
        chunks.append((cur, chunk_end))
        cur = chunk_end + timedelta(days=1)
    return chunks


def _parse_macro_timestamp_et(raw_ts: Any) -> tuple[date | None, str | None]:
    """Parse Unix epoch seconds/milliseconds into an America/New_York date and HH:MM ET string."""
    ts_val = _to_float(raw_ts)
    if ts_val is None or ts_val <= 0.0:
        return None, None
    ts_sec = ts_val / 1000.0 if ts_val > 1e11 else ts_val
    try:
        dt = datetime.fromtimestamp(ts_sec, tz=NY_TZ)
        return dt.date(), dt.strftime("%H:%M ET")
    except (OverflowError, OSError, ValueError):
        return None, None


def _easter_sunday(year: int) -> date:
    """Compute Western Easter Sunday using the Anonymous Gregorian algorithm."""
    a = year % 19
    b = year // 100
    c = year % 100
    d = b // 4
    e = b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i = c // 4
    k = c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month = (h + l - 7 * m + 114) // 31
    day = ((h + l - 7 * m + 114) % 31) + 1
    return date(year, month, day)


def _observed_us_holiday(d: date) -> date:
    """Shift weekend US federal/NYSE holidays to Friday (Sat) or Monday (Sun)."""
    if d.weekday() == 5:
        return d - timedelta(days=1)
    if d.weekday() == 6:
        return d + timedelta(days=1)
    return d


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> date:
    first = date(year, month, 1)
    offset = (weekday - first.weekday()) % 7
    return first + timedelta(days=offset + (n - 1) * 7)


def _last_weekday(year: int, month: int, weekday: int) -> date:
    if month == 12:
        next_first = date(year + 1, 1, 1)
    else:
        next_first = date(year, month + 1, 1)
    last_day = next_first - timedelta(days=1)
    offset = (last_day.weekday() - weekday) % 7
    return last_day - timedelta(days=offset)


def get_us_market_holidays(year: int) -> list[dict[str, Any]]:
    """Return estimated standard NYSE full-close and early-close holidays for `year`.

    Uses Python stdlib rules for fast offline CLI scans and does not include
    ad-hoc closures (such as National Days of Mourning); see
    `src.data_provider.xnys_calendar.get_xnys_market_sessions` or `omdo`
    calendar endpoints for authoritative exchange session calendars.
    """
    easter = _easter_sunday(year)
    good_friday = easter - timedelta(days=2)
    thanksgiving = _nth_weekday(year, 11, 3, 4)

    holidays: list[dict[str, Any]] = []
    full_closes: list[tuple[date, str]] = [
        (_observed_us_holiday(date(year, 1, 1)), "New Year's Day"),
        (_nth_weekday(year, 1, 0, 3), "Martin Luther King Jr. Day"),
        (_nth_weekday(year, 2, 0, 3), "Presidents' Day"),
        (good_friday, "Good Friday"),
        (_last_weekday(year, 5, 0), "Memorial Day"),
        (_observed_us_holiday(date(year, 6, 19)), "Juneteenth"),
        (_observed_us_holiday(date(year, 7, 4)), "Independence Day"),
        (_nth_weekday(year, 9, 0, 1), "Labor Day"),
        (thanksgiving, "Thanksgiving Day"),
        (_observed_us_holiday(date(year, 12, 25)), "Christmas Day"),
    ]
    # Include next year's New Year's Day if observed on Dec 31 of `year`
    next_nyd_obs = _observed_us_holiday(date(year + 1, 1, 1))
    if next_nyd_obs.year == year:
        full_closes.append((next_nyd_obs, "New Year's Day (Observed)"))

    full_dates = {d for d, _ in full_closes}
    for d, name in full_closes:
        if d.year == year:
            holidays.append({"date": d.isoformat(), "name": name, "type": "full_close"})

    early_candidates: list[tuple[date, str]] = [
        (thanksgiving + timedelta(days=1), "Day After Thanksgiving (13:00 ET Early Close)"),
        (date(year, 7, 3), "Independence Day Eve (13:00 ET Early Close)"),
        (date(year, 12, 24), "Christmas Eve (13:00 ET Early Close)"),
    ]
    for d, name in early_candidates:
        if d.year == year and d.weekday() < 5 and d not in full_dates:
            holidays.append({"date": d.isoformat(), "name": name, "type": "early_close"})

    holidays.sort(key=lambda h: (h["date"], h["name"]))
    return holidays


def summarize_us_market_holidays(
    start_date: date,
    end_date: date,
    *,
    include_start: bool = False,
) -> dict[str, Any]:
    """Summarize NYSE holidays, closed/early days, and theta-tailwind bonus in (start_date, end_date]."""
    if end_date < start_date:
        return {
            "holidays": [],
            "holiday_closed_days": 0,
            "early_close_days": 0,
            "holiday_theta_bonus_days": 0.0,
            "effective_trading_days": 0.0,
            "holiday_theta_tailwind": False,
        }

    all_holidays: list[dict[str, Any]] = []
    for yr in range(start_date.year, end_date.year + 1):
        all_holidays.extend(get_us_market_holidays(yr))

    matched: list[dict[str, Any]] = []
    closed_days = 0
    early_days = 0
    for h in all_holidays:
        hd = date.fromisoformat(h["date"])
        in_range = (start_date <= hd <= end_date) if include_start else (start_date < hd <= end_date)
        if not in_range:
            continue
        item = {
            **h,
            "days_away": (hd - start_date).days,
        }
        matched.append(item)
        if hd.weekday() < 5:
            if h["type"] == "full_close":
                closed_days += 1
            elif h["type"] == "early_close":
                early_days += 1

    weekday_count = 0
    cur = start_date if include_start else start_date + timedelta(days=1)
    while cur <= end_date:
        if cur.weekday() < 5:
            weekday_count += 1
        cur += timedelta(days=1)

    bonus_days = round(closed_days + 0.5 * early_days, 2)
    effective_trading_days = (
        0.0
        if weekday_count == 0
        else round(max(0.0, float(weekday_count) - closed_days - 0.5 * early_days), 2)
    )
    return {
        "holidays": matched,
        "holiday_closed_days": closed_days,
        "early_close_days": early_days,
        "holiday_theta_bonus_days": bonus_days,
        "effective_trading_days": effective_trading_days,
        "holiday_theta_tailwind": bonus_days >= 1.0,
    }


def filter_event_risk_radar(
    symbols: list[str],
    earnings_items: list[dict[str, Any]],
    macro_items: list[dict[str, Any]],
    as_of_date: date,
    max_dte: int,
) -> dict[str, Any]:
    """Filter upcoming earnings (matching symbols), US holidays, and US macro events in [as_of, as_of + max_dte + 3]."""
    window_end = as_of_date + timedelta(days=max_dte + 3)
    norm_symbols = [normalize_symbol(s) for s in symbols]
    target_set = set(norm_symbols)

    earnings_by_symbol: dict[str, list[dict[str, Any]]] = {sym: [] for sym in norm_symbols}
    matched_earnings: list[dict[str, Any]] = []
    seen_earnings: set[tuple[str, str]] = set()

    for row in earnings_items:
        if not isinstance(row, dict):
            continue
        raw_code = str(row.get("code") or row.get("stock_code") or row.get("symbol") or "").strip()
        if not raw_code:
            continue
        try:
            sym = normalize_symbol(raw_code)
        except ValueError:
            continue
        if sym not in target_set:
            continue
        ev_date = _parse_date_prefix(
            row.get("earnings_date") or row.get("date") or row.get("report_date") or row.get("release_date")
        )
        if ev_date is None or ev_date < as_of_date or ev_date > window_end:
            continue
        date_str = ev_date.isoformat()
        dedup_key = (sym, date_str)
        if dedup_key in seen_earnings:
            continue
        seen_earnings.add(dedup_key)
        item = {
            "symbol": sym,
            "code": f"US.{sym}",
            "date": date_str,
            "days_away": (ev_date - as_of_date).days if ev_date is not None else None,
            "session": row.get("time") or row.get("session") or row.get("earnings_time"),
            "title": row.get("name") or row.get("title"),
        }
        matched_earnings.append(item)
        earnings_by_symbol[sym].append(item)

    matched_earnings.sort(key=lambda item: (item["date"], item["symbol"]))

    filtered_macro: list[dict[str, Any]] = []
    seen_macro: set[tuple[str, str]] = set()
    for row in macro_items:
        if not isinstance(row, dict):
            continue
        country = str(row.get("country") or "").strip()
        if country.lower() not in US_MACRO_COUNTRIES and country not in US_MACRO_COUNTRIES:
            continue
        star = _to_int(row.get("star"))
        title = str(row.get("title") or row.get("event") or row.get("name") or "").strip()
        is_high_star = star is not None and star >= 3
        is_key_title = bool(MACRO_TITLE_RE.search(title))
        if not (is_high_star or is_key_title):
            continue
        ev_date = _parse_date_prefix(row.get("date") or row.get("time") or row.get("publish_time"))
        time_et: str | None = None
        if ev_date is None:
            ev_date, time_et = _parse_macro_timestamp_et(row.get("timestamp"))
        elif row.get("timestamp") is not None:
            _, time_et = _parse_macro_timestamp_et(row.get("timestamp"))
        if ev_date is None or ev_date < as_of_date or ev_date > window_end:
            continue
        date_str = ev_date.isoformat()
        dedup_key = (date_str, title)
        if dedup_key in seen_macro:
            continue
        seen_macro.add(dedup_key)
        filtered_macro.append(
            {
                "date": date_str,
                "time": row.get("time"),
                "time_et": time_et,
                "days_away": (ev_date - as_of_date).days if ev_date is not None else None,
                "country": country,
                "star": star,
                "title": title,
            }
        )

    filtered_macro.sort(key=lambda item: (item["date"], -(item["star"] or 0), item["title"]))
    holiday_summary = summarize_us_market_holidays(as_of_date, window_end, include_start=True)

    return {
        "window_start": as_of_date.isoformat(),
        "window_end": window_end.isoformat(),
        "earnings": matched_earnings,
        "earnings_by_symbol": earnings_by_symbol,
        "macro_events": filtered_macro,
        "us_holidays": holiday_summary["holidays"],
    }


def summarize_trade_interest_distribution(
    items: list[dict[str, Any]],
    spot: float | None,
    top_n: int = 3,
) -> dict[str, Any]:
    """Summarize top Call OI and Put OI strikes near spot."""
    cleaned: list[dict[str, Any]] = []
    for row in items:
        if not isinstance(row, dict):
            continue
        strike = _to_float(row.get("strike_price"))
        call_val = _to_float(row.get("call_value")) or 0.0
        put_val = _to_float(row.get("put_value")) or 0.0
        total_val = _to_float(row.get("total_value"))
        if strike is None or strike <= 0.0:
            continue
        cleaned.append(
            {
                "strike_price": strike,
                "call_oi": _to_int(call_val) or 0,
                "put_oi": _to_int(put_val) or 0,
                "total_oi": _to_int(total_val) if total_val is not None else (_to_int(call_val + put_val) or 0),
            }
        )

    spot_val = _to_float(spot)
    pool = cleaned
    if spot_val is not None and spot_val > 0.0:
        near = [r for r in cleaned if 0.75 * spot_val <= r["strike_price"] <= 1.25 * spot_val]
        if len(near) >= top_n:
            pool = near

    def _dist(row: dict[str, Any]) -> float:
        return abs(row["strike_price"] - spot_val) if (spot_val is not None and spot_val > 0.0) else 0.0

    top_call = sorted(pool, key=lambda r: (-r["call_oi"], _dist(r), r["strike_price"]))[:top_n]
    top_put = sorted(pool, key=lambda r: (-r["put_oi"], _dist(r), r["strike_price"]))[:top_n]
    return {
        "top_call_oi_strikes": top_call,
        "top_put_oi_strikes": top_put,
    }
