"""Incremental SEC/8-K earnings detector for starred tickers.

Compares local `<INVERSION_DATA_DIR>/earnings/{reports,evidence}` coverage against
live OMDO quarterly SEC financials and Form 8-K Item 2.02 events so scheduled runs
only invoke Agent Alpha on newly reported or uncovered quarters.
"""

from __future__ import annotations

import argparse
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
import sys
from typing import Any

from src.core.config import DATA_DIR
from src.data_provider import DataProvider, ProviderStatus, create_data_provider

_PERIOD_RE = re.compile(r"(?:FY)?(20\d{2}Q[1-4])", re.IGNORECASE)
_ETF_GROUP_RE = re.compile(r"(?:^|[^a-z0-9])etfs?(?:$|[^a-z0-9])", re.IGNORECASE)

KNOWN_ETF_SYMBOLS: frozenset[str] = frozenset({
    "SPY", "VOO", "IVV", "QQQ", "QQQM", "IWM", "DIA", "VTI", "VT", "RSP",
    "EEM", "EFA", "FXI", "KWEB", "MCHI",
    "SMH", "SOXX", "XLK", "XLF", "XLE", "XLV", "XLI", "XLP", "XLY", "XLU", "XLB", "XLRE", "XLC",
    "IGV", "ARKK", "BOTZ", "AIQ", "HACK", "CIBR", "IBB", "XBI",
    "TLT", "IEF", "SHY", "HYG", "LQD", "AGG", "BND",
    "GLD", "IAU", "SLV", "USO", "UNG", "IBIT", "FBTC",
    "TQQQ", "SQQQ", "SOXL", "SOXS", "SPXL", "UPRO", "UVXY", "VXX",
})


def load_etf_symbols(data_dir: Path) -> set[str]:
    """Return known ETF tickers merged with any ETF-named watchlist groups in data_dir."""
    etfs = set(KNOWN_ETF_SYMBOLS)
    watchlist_path = data_dir / "watchlist.json"
    try:
        if watchlist_path.is_symlink() or not watchlist_path.is_file():
            return etfs
        resolved_root = data_dir.resolve()
        if not watchlist_path.resolve().is_relative_to(resolved_root):
            return etfs
        payload = json.loads(watchlist_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, ValueError):
        return etfs
    if isinstance(payload, dict) and isinstance(payload.get("groups"), list):
        for group in payload["groups"]:
            if not isinstance(group, dict):
                continue
            name = str(group.get("name") or "")
            if not _ETF_GROUP_RE.search(name):
                continue
            raw_syms = group.get("symbols")
            if isinstance(raw_syms, list):
                for raw in raw_syms:
                    clean = str(raw or "").strip().upper()
                    if clean:
                        etfs.add(clean)
    return etfs


def _normalize_fiscal_period(raw: str | None) -> str | None:
    if not raw:
        return None
    match = _PERIOD_RE.search(str(raw))
    return f"FY{match.group(1).upper()}" if match else None


def _days_between_iso_dates(later_iso: str | None, earlier_iso: str | None) -> int | None:
    if not later_iso or not earlier_iso:
        return None
    try:
        d_later = date.fromisoformat(str(later_iso).strip()[:10])
        d_earlier = date.fromisoformat(str(earlier_iso).strip()[:10])
    except ValueError:
        return None
    return (d_later - d_earlier).days


def load_starred_symbols(data_dir: Path) -> list[str]:
    path = data_dir / "starred.json"
    if not path.is_file():
        return []
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    if not isinstance(raw, list):
        return []
    return list(dict.fromkeys(str(item).strip().upper() for item in raw if str(item).strip()))


def scan_local_earnings_coverage(data_dir: Path) -> dict[str, dict[str, Any]]:
    """Summarize existing single-quarter earnings reports & facts per symbol."""
    coverage: dict[str, dict[str, Any]] = {}

    def _entry(sym: str) -> dict[str, Any]:
        clean = sym.strip().upper()
        if clean not in coverage:
            coverage[clean] = {
                "report_count": 0,
                "covered_periods": set(),
                "latest_period_end": None,
                "latest_report_mtime_utc": None,
                "accessions": set(),
            }
        return coverage[clean]

    reports_root = data_dir / "earnings" / "reports"
    if reports_root.is_dir():
        for sym_dir in reports_root.iterdir():
            if not sym_dir.is_dir() or sym_dir.name.lower() in {"analyst"}:
                continue
            sym = sym_dir.name.upper()
            for md_file in sym_dir.glob("*.md"):
                upper_name = md_file.name.upper()
                if "_THESIS" in upper_name or "_TTM" in upper_name:
                    continue
                ent = _entry(sym)
                ent["report_count"] += 1
                norm_p = _normalize_fiscal_period(md_file.stem)
                if norm_p:
                    ent["covered_periods"].add(norm_p)
                try:
                    mtime_iso = datetime.fromtimestamp(md_file.stat().st_mtime, tz=timezone.utc).isoformat()
                    if ent["latest_report_mtime_utc"] is None or mtime_iso > ent["latest_report_mtime_utc"]:
                        ent["latest_report_mtime_utc"] = mtime_iso
                except OSError:
                    pass

    evidence_root = data_dir / "earnings" / "evidence"
    if evidence_root.is_dir():
        for facts_path in evidence_root.glob("*/financial-facts.json"):
            try:
                facts = json.loads(facts_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                continue
            if not isinstance(facts, dict) or facts.get("scope") == "ttm":
                continue
            sym = str(facts.get("symbol") or "").strip().upper()
            if not sym:
                continue
            ent = _entry(sym)
            norm_p = _normalize_fiscal_period(facts.get("fiscal_period"))
            if norm_p:
                ent["covered_periods"].add(norm_p)
            period_end = str(facts.get("period_end") or "")[:10]
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", period_end):
                if ent["latest_period_end"] is None or period_end > ent["latest_period_end"]:
                    ent["latest_period_end"] = period_end
            acc = str(facts.get("accession_number") or "").strip()
            if acc:
                ent["accessions"].add(acc)

    return coverage


def _inspect_symbol(
    symbol: str,
    local: dict[str, Any] | None,
    provider: DataProvider,
) -> dict[str, Any]:
    sym = symbol.strip().upper()
    covered_periods = set(local["covered_periods"]) if local else set()
    local_latest_end = local["latest_period_end"] if local else None
    local_accessions = set(local["accessions"]) if local else set()
    report_count = local["report_count"] if local else 0

    latest_period: str | None = None
    latest_period_end: str | None = None
    latest_accession: str | None = None
    latest_accepted_utc: str | None = None
    provider_status = ProviderStatus.OK.value
    provider_error: str | None = None

    # 1. Check OMDO quarterly SEC financials when supported
    if hasattr(provider, "get_financials"):
        fin_env = provider.get_financials(sym, period="quarterly", view="compact", limit=2)
        provider_status = fin_env.status.value
        provider_error = fin_env.error
        if fin_env.status in {ProviderStatus.TRANSIENT_FAILURE, ProviderStatus.PERMANENT_FAILURE}:
            return {
                "symbol": sym,
                "state": "ERROR",
                "reason": "OMDO_FINANCIALS_UNAVAILABLE",
                "provider_status": provider_status,
                "error": provider_error,
                "target_period": None,
                "period_end": None,
                "accession_number": None,
                "accepted_at_utc": None,
            }
        if fin_env.ok and fin_env.data and fin_env.data.periods:
            top = sorted(fin_env.data.periods, key=lambda p: p.period_end, reverse=True)[0]
            latest_period = _normalize_fiscal_period(f"FY{top.fiscal_year}{top.fiscal_period}")
            latest_period_end = top.period_end[:10]
            latest_accession = top.provenance.accession_number
            latest_accepted_utc = top.provenance.accepted_at_utc

        # 2. Check recent Form 8-K Item 2.02 (pre-10-Q earnings release)
        if hasattr(provider, "get_company_events_8k"):
            ev_env = provider.get_company_events_8k(sym, item="2.02", limit=3)
            if ev_env.ok and ev_env.data and ev_env.data.events:
                ev = sorted(ev_env.data.events, key=lambda e: e.accepted_at_utc, reverse=True)[0]
                raw_report = (ev.report_date or "").strip()[:10]
                raw_filing = (ev.filing_date or "").strip()[:10]
                ev_report_date = (
                    raw_report
                    if _days_between_iso_dates(raw_report, "2000-01-01") is not None
                    else raw_filing
                )
                effective_local_end = local_latest_end or (
                    latest_period_end if latest_period and latest_period in covered_periods else None
                )
                days_after_latest = _days_between_iso_dates(ev_report_date, latest_period_end)
                days_after_local = _days_between_iso_dates(ev_report_date, effective_local_end)
                is_unseen_8k = (
                    ev.accession_number not in local_accessions
                    and (
                        latest_accepted_utc is None
                        or not ev.accepted_at_utc
                        or ev.accepted_at_utc > latest_accepted_utc
                    )
                    and (
                        latest_period_end is None
                        or (days_after_latest is not None and days_after_latest > 65)
                    )
                    and (
                        effective_local_end is None
                        or (days_after_local is not None and days_after_local > 65)
                    )
                )
                if is_unseen_8k:
                    return {
                        "symbol": sym,
                        "state": "DUE",
                        "reason": "NEW_8K_EARNINGS_RELEASE",
                        "provider_status": ProviderStatus.OK.value,
                        "error": None,
                        "target_period": f"8-K ({ev.filing_date[:10]})",
                        "period_end": ev_report_date,
                        "accession_number": ev.accession_number,
                        "accepted_at_utc": ev.accepted_at_utc,
                    }
    else:
        sec_env = provider.get_sec_canonical_quarter(sym)
        provider_status = sec_env.status.value
        provider_error = sec_env.error
        if sec_env.status in {ProviderStatus.TRANSIENT_FAILURE, ProviderStatus.PERMANENT_FAILURE}:
            return {
                "symbol": sym,
                "state": "ERROR",
                "reason": "PROVIDER_UNAVAILABLE",
                "provider_status": provider_status,
                "error": provider_error,
                "target_period": None,
                "period_end": None,
                "accession_number": None,
                "accepted_at_utc": None,
            }
        if sec_env.ok and sec_env.data:
            latest_period = _normalize_fiscal_period(sec_env.data.fiscal_period)
            latest_period_end = sec_env.data.report_date[:10]
            latest_accession = sec_env.data.income_accession

    if report_count == 0:
        return {
            "symbol": sym,
            "state": "DUE",
            "reason": "NO_LOCAL_REPORT",
            "provider_status": provider_status,
            "error": provider_error,
            "target_period": latest_period or "LATEST",
            "period_end": latest_period_end,
            "accession_number": latest_accession,
            "accepted_at_utc": latest_accepted_utc,
        }

    is_newer_quarter = (
        latest_period_end is not None
        and (
            (local_latest_end is not None and latest_period_end > local_latest_end)
            or (latest_period is not None and latest_period not in covered_periods)
        )
    )
    if is_newer_quarter:
        return {
            "symbol": sym,
            "state": "DUE",
            "reason": "NEW_QUARTER_FILING",
            "provider_status": provider_status,
            "error": None,
            "target_period": latest_period,
            "period_end": latest_period_end,
            "accession_number": latest_accession,
            "accepted_at_utc": latest_accepted_utc,
        }

    return {
        "symbol": sym,
        "state": "UP_TO_DATE",
        "reason": "UP_TO_DATE",
        "provider_status": provider_status,
        "error": provider_error,
        "target_period": latest_period,
        "period_end": latest_period_end,
        "accession_number": latest_accession,
        "accepted_at_utc": latest_accepted_utc,
    }


def detect_starred_earnings_updates(
    *,
    data_dir: Path | None = None,
    symbols: list[str] | None = None,
    provider: DataProvider | None = None,
    fixture_dir: Path | None = None,
) -> dict[str, Any]:
    """Identify which starred tickers have uncovered/new quarterly filings or 8-Ks."""
    resolved_dir = (data_dir or DATA_DIR).expanduser().resolve()
    target_symbols = (
        list(dict.fromkeys(str(s).strip().upper() for s in symbols if str(s).strip()))
        if symbols is not None
        else load_starred_symbols(resolved_dir)
    )
    if not target_symbols:
        return {
            "status": "EMPTY",
            "symbols": [],
            "due": [],
            "up_to_date": [],
            "skipped": [],
            "errors": [],
            "items": [],
        }

    etf_symbols = load_etf_symbols(resolved_dir)
    active_provider = provider or create_data_provider(fixture_dir=fixture_dir)
    local_coverage = scan_local_earnings_coverage(resolved_dir)

    items = []
    for sym in target_symbols:
        if sym in etf_symbols:
            items.append(
                {
                    "symbol": sym,
                    "state": "SKIPPED_ETF",
                    "reason": "ETF_NOT_APPLICABLE",
                    "provider_status": "SKIPPED",
                    "error": None,
                    "target_period": None,
                    "period_end": None,
                    "accession_number": None,
                    "accepted_at_utc": None,
                }
            )
            continue
        items.append(_inspect_symbol(sym, local_coverage.get(sym), active_provider))

    due = [item for item in items if item["state"] == "DUE"]
    up_to_date = [item for item in items if item["state"] == "UP_TO_DATE"]
    skipped = [item for item in items if item["state"] == "SKIPPED_ETF"]
    errors = [item for item in items if item["state"] == "ERROR"]

    return {
        "status": "OK",
        "symbols": target_symbols,
        "due": due,
        "up_to_date": up_to_date,
        "skipped": skipped,
        "errors": errors,
        "items": items,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Detect new quarterly/8-K earnings for starred symbols")
    parser.add_argument("--data-dir", default=None, help="Override INVERSION_DATA_DIR")
    parser.add_argument("--symbols", default="", help="Optional comma-separated ticker override")
    parser.add_argument("--fixture-dir", default=None, help="Optional offline FixtureProvider directory")
    args = parser.parse_args(argv)

    target_dir = Path(args.data_dir).expanduser().resolve() if args.data_dir else DATA_DIR
    symbols = [s.strip().upper() for s in args.symbols.split(",") if s.strip()] if args.symbols.strip() else None
    fixture = Path(args.fixture_dir).expanduser().resolve() if args.fixture_dir else None

    result = detect_starred_earnings_updates(data_dir=target_dir, symbols=symbols, fixture_dir=fixture)
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
