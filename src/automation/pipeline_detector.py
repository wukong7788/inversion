"""Multi-pipeline dirty-check detector for Inversion research schedules.

Detects which starred symbols need updates across four decoupled tracks:
  1. earnings_watch     (delegates to src.automation.earnings_detector)
  2. analyst_benchmark  (Big Tech / SaaS peer benchmark freshness)
  3. narrative_pulse    (Agy Hydrogen narrative & OMDO 8-K/13F freshness)
  4. thesis_deduction   (lineage hash diff -> auto-draft Stage 0-5 compilation)
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import re
import sys
from typing import Any

from src.automation.earnings_detector import (
    detect_starred_earnings_updates,
    load_etf_symbols,
    load_starred_symbols,
)
from src.core.config import DATA_DIR
from src.data_provider import DataProvider, ProviderStatus, create_data_provider

VALID_PIPELINES = (
    "earnings_watch",
    "analyst_benchmark",
    "narrative_pulse",
    "thesis_deduction",
)


def _sha256_file(path: Path) -> str | None:
    if not path.is_file():
        return None
    try:
        return hashlib.sha256(path.read_bytes()).hexdigest()
    except OSError:
        return None


def _parse_iso_dt(raw: str | None) -> datetime | None:
    if not raw:
        return None
    text = raw.strip()
    if len(text) == 10 and text[4] == "-" and text[7] == "-":
        text = f"{text}T00:00:00+00:00"
    elif text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _latest_earnings_report(data_dir: Path, symbol: str) -> Path | None:
    rep_dir = data_dir / "earnings" / "reports" / symbol
    if not rep_dir.is_dir():
        return None
    candidates = [
        p
        for p in rep_dir.glob("*.md")
        if "_THESIS" not in p.name.upper() and "_TTM" not in p.name.upper()
    ]
    if not candidates:
        return None
    return max(candidates, key=lambda p: (p.stat().st_mtime, p.name))


def _parse_report_date(path: Path) -> datetime | None:
    try:
        head = path.read_text(encoding="utf-8")[:2000]
    except OSError:
        return None
    m = re.search(r"(\d{4}-\d{2}-\d{2})", head)
    if m:
        return _parse_iso_dt(m.group(1))
    return datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc)


def _latest_analyst_report(data_dir: Path, symbol: str) -> Path | None:
    analyst_dir = data_dir / "earnings" / "reports" / "analyst"
    if not analyst_dir.is_dir():
        return None
    sym_word = re.compile(rf"(?<![A-Z0-9.-]){re.escape(symbol)}(?![A-Z0-9.-])")
    matches: list[Path] = []
    for p in analyst_dir.glob("*.md"):
        try:
            text = p.read_text(encoding="utf-8")
        except OSError:
            continue
        if sym_word.search(text) or sym_word.search(p.name.upper()):
            matches.append(p)
    if not matches:
        return None
    return max(
        matches,
        key=lambda p: (_parse_report_date(p) or datetime.min.replace(tzinfo=timezone.utc), p.name),
    )


def _detect_analyst_benchmark(
    data_dir: Path,
    symbols: list[str],
    *,
    now: datetime,
    max_age_days: int = 7,
    etf_symbols: set[str] | None = None,
) -> dict[str, Any]:
    items: list[dict[str, Any]] = []
    cutoff = now - timedelta(days=max_age_days)
    etfs = etf_symbols or set()
    for sym in symbols:
        if sym in etfs:
            items.append(
                {
                    "symbol": sym,
                    "state": "SKIPPED_ETF",
                    "reason": "ETF_NOT_APPLICABLE",
                    "target_period": None,
                    "analyst_report": None,
                }
            )
            continue
        analyst_rep = _latest_analyst_report(data_dir, sym)
        earnings_rep = _latest_earnings_report(data_dir, sym)
        if analyst_rep is None:
            items.append(
                {
                    "symbol": sym,
                    "state": "DUE",
                    "reason": "NO_ANALYST_BENCHMARK",
                    "target_period": "LATEST",
                    "analyst_report": None,
                }
            )
            continue
        analyst_dt = _parse_report_date(analyst_rep) or datetime.fromtimestamp(
            analyst_rep.stat().st_mtime, tz=timezone.utc
        )
        if earnings_rep is not None:
            earnings_dt = _parse_report_date(earnings_rep) or datetime.fromtimestamp(
                earnings_rep.stat().st_mtime, tz=timezone.utc
            )
            if earnings_dt > analyst_dt:
                items.append(
                    {
                        "symbol": sym,
                        "state": "DUE",
                        "reason": "NEWER_EARNINGS_REPORT",
                        "target_period": "LATEST",
                        "analyst_report": analyst_rep.name,
                    }
                )
                continue
        if analyst_dt < cutoff:
            items.append(
                {
                    "symbol": sym,
                    "state": "DUE",
                    "reason": "ANALYST_STALE",
                    "target_period": "LATEST",
                    "analyst_report": analyst_rep.name,
                }
            )
            continue
        items.append(
            {
                "symbol": sym,
                "state": "UP_TO_DATE",
                "reason": "UP_TO_DATE",
                "target_period": "LATEST",
                "analyst_report": analyst_rep.name,
            }
        )
    return {
        "pipeline": "analyst_benchmark",
        "due": [i for i in items if i["state"] == "DUE"],
        "up_to_date": [i for i in items if i["state"] == "UP_TO_DATE"],
        "skipped": [i for i in items if i["state"] == "SKIPPED_ETF"],
        "errors": [],
        "items": items,
    }


def _detect_narrative_pulse(
    data_dir: Path,
    symbols: list[str],
    provider: DataProvider,
    *,
    now: datetime,
    max_age_days: int = 7,
    etf_symbols: set[str] | None = None,
) -> dict[str, Any]:
    items: list[dict[str, Any]] = []
    cutoff = now - timedelta(days=max_age_days)
    etfs = etf_symbols or set()
    for sym in symbols:
        if sym in etfs:
            items.append(
                {
                    "symbol": sym,
                    "state": "SKIPPED_ETF",
                    "reason": "ETF_NOT_APPLICABLE",
                    "as_of_date": None,
                }
            )
            continue
        nar_path = data_dir / "research" / "narratives" / sym / "latest.json"
        if not nar_path.is_file():
            items.append(
                {
                    "symbol": sym,
                    "state": "DUE",
                    "reason": "NO_NARRATIVE_YET",
                    "as_of_date": None,
                }
            )
            continue
        try:
            nar_data = json.loads(nar_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            items.append(
                {
                    "symbol": sym,
                    "state": "DUE",
                    "reason": "CORRUPT_NARRATIVE",
                    "as_of_date": None,
                }
            )
            continue

        as_of_str = str(nar_data.get("as_of_date") or "")[:10]
        gen_dt = _parse_iso_dt(nar_data.get("generated_at_utc")) or _parse_iso_dt(as_of_str)

        # Check newer 8-K events when OMDO provider supports it
        newer_8k = False
        if hasattr(provider, "get_company_events_8k"):
            ev_env = provider.get_company_events_8k(sym, limit=3)
            if ev_env.status in {ProviderStatus.TRANSIENT_FAILURE, ProviderStatus.PERMANENT_FAILURE}:
                items.append(
                    {
                        "symbol": sym,
                        "state": "ERROR",
                        "reason": "OMDO_EVENTS_UNAVAILABLE",
                        "provider_status": ev_env.status.value,
                        "error": ev_env.error,
                        "as_of_date": as_of_str,
                    }
                )
                continue
            if ev_env.status == ProviderStatus.OK and ev_env.data and ev_env.data.events:
                top_ev = sorted(ev_env.data.events, key=lambda e: e.accepted_at_utc, reverse=True)[0]
                if as_of_str and top_ev.filing_date[:10] > as_of_str:
                    newer_8k = True

        if newer_8k:
            items.append(
                {
                    "symbol": sym,
                    "state": "DUE",
                    "reason": "NEW_8K_EVENT",
                    "as_of_date": as_of_str,
                }
            )
        elif gen_dt is None or gen_dt < cutoff:
            items.append(
                {
                    "symbol": sym,
                    "state": "DUE",
                    "reason": "NARRATIVE_STALE",
                    "as_of_date": as_of_str,
                }
            )
        else:
            items.append(
                {
                    "symbol": sym,
                    "state": "UP_TO_DATE",
                    "reason": "UP_TO_DATE",
                    "as_of_date": as_of_str,
                }
            )

    return {
        "pipeline": "narrative_pulse",
        "due": [i for i in items if i["state"] == "DUE"],
        "up_to_date": [i for i in items if i["state"] == "UP_TO_DATE"],
        "skipped": [i for i in items if i["state"] == "SKIPPED_ETF"],
        "errors": [i for i in items if i["state"] == "ERROR"],
        "items": items,
    }


def _detect_thesis_deduction(
    data_dir: Path,
    symbols: list[str],
    *,
    etf_symbols: set[str] | None = None,
) -> dict[str, Any]:
    items: list[dict[str, Any]] = []
    etfs = etf_symbols or set()
    for sym in symbols:
        if sym in etfs:
            items.append(
                {
                    "symbol": sym,
                    "state": "SKIPPED_ETF",
                    "reason": "ETF_NOT_APPLICABLE",
                    "target_period": None,
                }
            )
            continue
        earnings_rep = _latest_earnings_report(data_dir, sym)
        analyst_rep = _latest_analyst_report(data_dir, sym)
        nar_path = data_dir / "research" / "narratives" / sym / "latest.json"

        earnings_hash = _sha256_file(earnings_rep) if earnings_rep else None
        analyst_hash = _sha256_file(analyst_rep) if analyst_rep else None
        narrative_hash: str | None = None
        if nar_path.is_file():
            try:
                narrative_hash = json.loads(nar_path.read_text(encoding="utf-8")).get("content_sha256")
            except (OSError, json.JSONDecodeError):
                narrative_hash = None

        latest_thesis_path = data_dir / "thesis" / sym / "latest.json"
        draft_thesis_path = data_dir / "thesis" / sym / "draft.json"

        active_doc = None
        for cand in (draft_thesis_path, latest_thesis_path):
            if cand.is_file():
                try:
                    active_doc = json.loads(cand.read_text(encoding="utf-8"))
                    break
                except (OSError, json.JSONDecodeError):
                    continue

        if active_doc is None:
            items.append(
                {
                    "symbol": sym,
                    "state": "DUE",
                    "reason": "NO_THESIS_YET",
                    "target_period": earnings_rep.stem.split("_")[-1] if earnings_rep else "LATEST",
                    "earnings_hash": earnings_hash,
                    "analyst_hash": analyst_hash,
                    "narrative_hash": narrative_hash,
                }
            )
            continue

        lineage = active_doc.get("lineage") if isinstance(active_doc, dict) else None
        lineage = lineage if isinstance(lineage, dict) else {}
        stale_reasons: list[str] = []
        if earnings_hash and lineage.get("earnings_hash") != earnings_hash:
            stale_reasons.append("earnings")
        if analyst_hash and lineage.get("analyst_hash") != analyst_hash:
            stale_reasons.append("analyst")
        if narrative_hash and lineage.get("narrative_hash") != narrative_hash:
            stale_reasons.append("narrative")

        if stale_reasons:
            items.append(
                {
                    "symbol": sym,
                    "state": "DUE",
                    "reason": f"UPSTREAM_BASES_UPDATED ({','.join(stale_reasons)})",
                    "target_period": earnings_rep.stem.split("_")[-1] if earnings_rep else active_doc.get("fiscal_period"),
                    "earnings_hash": earnings_hash,
                    "analyst_hash": analyst_hash,
                    "narrative_hash": narrative_hash,
                }
            )
        else:
            items.append(
                {
                    "symbol": sym,
                    "state": "UP_TO_DATE",
                    "reason": "DRAFT_OR_LATEST_COVERS_BASES",
                    "target_period": active_doc.get("fiscal_period"),
                    "earnings_hash": earnings_hash,
                    "analyst_hash": analyst_hash,
                    "narrative_hash": narrative_hash,
                }
            )

    return {
        "pipeline": "thesis_deduction",
        "due": [i for i in items if i["state"] == "DUE"],
        "up_to_date": [i for i in items if i["state"] == "UP_TO_DATE"],
        "skipped": [i for i in items if i["state"] == "SKIPPED_ETF"],
        "errors": [],
        "items": items,
    }


def detect_pipeline_updates(
    *,
    data_dir: Path | None = None,
    symbols: list[str] | None = None,
    pipelines: list[str] | None = None,
    provider: DataProvider | None = None,
    fixture_dir: Path | None = None,
    now: datetime | None = None,
    max_age_days: int = 7,
) -> dict[str, Any]:
    resolved_dir = (data_dir or DATA_DIR).expanduser().resolve()
    target_symbols = (
        list(dict.fromkeys(str(s).strip().upper() for s in symbols if str(s).strip()))
        if symbols is not None
        else load_starred_symbols(resolved_dir)
    )
    selected = [p for p in (pipelines or list(VALID_PIPELINES)) if p in VALID_PIPELINES]
    if not selected:
        selected = ["earnings_watch"]

    if not target_symbols:
        return {
            "status": "EMPTY",
            "symbols": [],
            "pipelines": {
                p: {"pipeline": p, "due": [], "up_to_date": [], "skipped": [], "errors": [], "items": []}
                for p in selected
            },
            "due": [],
            "errors": [],
        }

    etf_symbols = load_etf_symbols(resolved_dir)
    active_provider = provider or create_data_provider(fixture_dir=fixture_dir)
    ref_now = now or datetime.now(timezone.utc)
    pipeline_results: dict[str, Any] = {}
    flat_due: list[dict[str, Any]] = []
    flat_errors: list[dict[str, Any]] = []

    if "earnings_watch" in selected:
        ew = detect_starred_earnings_updates(
            data_dir=resolved_dir,
            symbols=target_symbols,
            provider=active_provider,
        )
        pipeline_results["earnings_watch"] = {
            "pipeline": "earnings_watch",
            "due": ew["due"],
            "up_to_date": ew["up_to_date"],
            "skipped": ew.get("skipped", []),
            "errors": ew["errors"],
            "items": ew["items"],
        }
        flat_due.extend([{**d, "pipeline": "earnings_watch"} for d in ew["due"]])
        flat_errors.extend([{**e, "pipeline": "earnings_watch"} for e in ew["errors"]])

    if "analyst_benchmark" in selected:
        ab = _detect_analyst_benchmark(
            resolved_dir,
            target_symbols,
            now=ref_now,
            max_age_days=max_age_days,
            etf_symbols=etf_symbols,
        )
        pipeline_results["analyst_benchmark"] = ab
        flat_due.extend([{**d, "pipeline": "analyst_benchmark"} for d in ab["due"]])

    if "narrative_pulse" in selected:
        np_res = _detect_narrative_pulse(
            resolved_dir,
            target_symbols,
            active_provider,
            now=ref_now,
            max_age_days=max_age_days,
            etf_symbols=etf_symbols,
        )
        pipeline_results["narrative_pulse"] = np_res
        flat_due.extend([{**d, "pipeline": "narrative_pulse"} for d in np_res["due"]])
        flat_errors.extend([{**e, "pipeline": "narrative_pulse"} for e in np_res["errors"]])

    if "thesis_deduction" in selected:
        td = _detect_thesis_deduction(resolved_dir, target_symbols, etf_symbols=etf_symbols)
        pipeline_results["thesis_deduction"] = td
        flat_due.extend([{**d, "pipeline": "thesis_deduction"} for d in td["due"]])

    return {
        "status": "OK",
        "symbols": target_symbols,
        "pipelines": pipeline_results,
        "due": flat_due,
        "errors": flat_errors,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", default=None, help="Override INVERSION_DATA_DIR")
    parser.add_argument("--symbols", default="", help="Optional comma-separated ticker override")
    parser.add_argument(
        "--pipelines",
        default=",".join(VALID_PIPELINES),
        help="Comma-separated pipelines",
    )
    parser.add_argument("--fixture-dir", default=None, help="Optional offline FixtureProvider directory")
    parser.add_argument("--max-age-days", type=int, default=7)
    args = parser.parse_args(argv)

    target_dir = Path(args.data_dir).expanduser().resolve() if args.data_dir else DATA_DIR
    symbols = [s.strip().upper() for s in args.symbols.split(",") if s.strip()] if args.symbols.strip() else None
    pipelines = [p.strip() for p in args.pipelines.split(",") if p.strip()]
    fixture = Path(args.fixture_dir).expanduser().resolve() if args.fixture_dir else None

    result = detect_pipeline_updates(
        data_dir=target_dir,
        symbols=symbols,
        pipelines=pipelines,
        fixture_dir=fixture,
        max_age_days=args.max_age_days,
    )
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
