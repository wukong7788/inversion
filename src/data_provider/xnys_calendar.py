"""Deterministic local NYSE (XNYS) trading session calendar using Python stdlib."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from .protocol import MarketSession, ProviderEnvelope, ProviderStatus

NY_TZ = ZoneInfo("America/New_York")
_REGULAR_OPEN = time(9, 30)
_REGULAR_CLOSE = time(16, 0)
_EARLY_CLOSE = time(13, 0)


def _easter_sunday(year: int) -> date:
    """Anonymous Gregorian Easter algorithm."""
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


def _nth_weekday(year: int, month: int, weekday: int, nth: int) -> date:
    first = date(year, month, 1)
    offset = (weekday - first.weekday()) % 7
    return first + timedelta(days=offset + (nth - 1) * 7)


def _last_weekday(year: int, month: int, weekday: int) -> date:
    if month == 12:
        next_first = date(year + 1, 1, 1)
    else:
        next_first = date(year, month + 1, 1)
    last_day = next_first - timedelta(days=1)
    offset = (last_day.weekday() - weekday) % 7
    return last_day - timedelta(days=offset)


def _observed_us_holiday(d: date) -> date:
    if d.weekday() == 5:
        return d - timedelta(days=1)
    if d.weekday() == 6:
        return d + timedelta(days=1)
    return d


def _nyse_holiday_sets(year: int) -> tuple[set[date], set[date]]:
    """Return (full_close_dates, early_close_dates) for standard NYSE rules."""
    easter = _easter_sunday(year)
    good_friday = easter - timedelta(days=2)
    thanksgiving = _nth_weekday(year, 11, 3, 4)

    full_candidates = [
        _observed_us_holiday(date(year, 1, 1)),
        _nth_weekday(year, 1, 0, 3),  # MLK Day
        _nth_weekday(year, 2, 0, 3),  # Presidents' Day
        good_friday,
        _last_weekday(year, 5, 0),  # Memorial Day
        _observed_us_holiday(date(year, 7, 4)),
        _nth_weekday(year, 9, 0, 1),  # Labor Day
        thanksgiving,
        _observed_us_holiday(date(year, 12, 25)),
    ]
    if year >= 2021:
        full_candidates.append(_observed_us_holiday(date(year, 6, 19)))
    next_nyd = _observed_us_holiday(date(year + 1, 1, 1))
    if next_nyd.year == year:
        full_candidates.append(next_nyd)

    full_closes = {d for d in full_candidates if d.year == year}
    early_candidates = [
        thanksgiving + timedelta(days=1),
        date(year, 7, 3),
        date(year, 12, 24),
    ]
    early_closes = {
        d
        for d in early_candidates
        if d.year == year and d.weekday() < 5 and d not in full_closes
    }
    return full_closes, early_closes


def get_xnys_market_sessions(
    start_date: str,
    end_date: str,
    *,
    calendar: str = "XNYS",
) -> ProviderEnvelope[list[MarketSession]]:
    """Build deterministic America/New_York NYSE sessions without network calls."""
    if calendar.strip().upper() != "XNYS":
        return ProviderEnvelope(
            status=ProviderStatus.PERMANENT_FAILURE,
            error=f"unsupported exchange calendar: {calendar}",
            source="xnys_calendar",
        )
    try:
        start = date.fromisoformat(str(start_date)[:10])
        end = date.fromisoformat(str(end_date)[:10])
    except ValueError as exc:
        return ProviderEnvelope(
            status=ProviderStatus.PERMANENT_FAILURE,
            error=f"invalid session date range: {exc}",
            source="xnys_calendar",
        )

    if end < start:
        return ProviderEnvelope(status=ProviderStatus.EMPTY, data=[], source="xnys_calendar")

    holidays_by_year = {yr: _nyse_holiday_sets(yr) for yr in range(start.year, end.year + 1)}
    sessions: list[MarketSession] = []
    cur = start
    while cur <= end:
        if cur.weekday() < 5:
            full_closes, early_closes = holidays_by_year[cur.year]
            if cur not in full_closes:
                is_half_day = cur in early_closes
                close_t = _EARLY_CLOSE if is_half_day else _REGULAR_CLOSE
                sessions.append(
                    MarketSession(
                        session_date=cur,
                        open_at=datetime.combine(cur, _REGULAR_OPEN, tzinfo=NY_TZ),
                        close_at=datetime.combine(cur, close_t, tzinfo=NY_TZ),
                        is_half_day=is_half_day,
                    )
                )
        cur += timedelta(days=1)

    if not sessions:
        return ProviderEnvelope(status=ProviderStatus.EMPTY, data=[], source="xnys_calendar")
    return ProviderEnvelope(status=ProviderStatus.OK, data=sessions, source="xnys_calendar")
