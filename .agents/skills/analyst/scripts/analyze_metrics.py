"""Read-only, bounded research evidence export backed by DataProvider or local JSON snapshots."""
from __future__ import annotations

import argparse
import html
import inspect
import json
import math
import os
import re
import sys
import time
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parents[4]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from data.bigtech_research import (
    format_research_tables as format_bigtech_tables,
    refresh_plan as bigtech_refresh_plan,
    research_row as bigtech_research_row,
)
from data.earnings_context import load_call_context
from data.sector_metrics import format_scorecard, refresh_plan
from src.data_provider import DataProvider, FixtureProvider, ProviderStatus, create_data_provider


class DataError(RuntimeError):
    """Requested research evidence is unavailable or invalid."""


def _root(value: str | Path | None) -> Path:
    raw = str(value) if value is not None else os.environ.get("INVERSION_DATA_DIR")
    if not raw:
        raise DataError("data root is required: pass --data-dir or set INVERSION_DATA_DIR")
    path = Path(raw).expanduser().resolve()
    if not path.is_dir():
        raise DataError(f"data root is not a directory: {path}")
    return path


def _symbol(value: str) -> str:
    symbol = value.strip().upper()
    if not re.fullmatch(r"[A-Z0-9][A-Z0-9.\-]{0,14}", symbol):
        raise DataError("symbol must be a simple ticker (letters, digits, '.', '-')")
    return symbol


def _json_value(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: _json_value(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_value(item) for item in value]
    if isinstance(value, float) and not math.isfinite(value):
        raise DataError("non-finite value found in research evidence")
    if not isinstance(value, (str, int, float, bool)):
        raise DataError(f"unsupported evidence type: {type(value).__name__}")
    return value


def _load_local_snapshot(root: Path, symbol: str) -> dict[str, Any] | None:
    candidate = root / "research" / "snapshots" / f"{symbol}.json"
    if not candidate.is_file():
        return None
    try:
        payload = json.loads(candidate.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise DataError(f"invalid research snapshot JSON for {symbol}: {exc}") from exc
    if not isinstance(payload, dict):
        raise DataError(f"research snapshot for {symbol} must be a JSON object")
    return _json_value(payload)


def _resolve_provider(root: Path, provider: DataProvider | None, fixture_dir: Path | None) -> DataProvider:
    if provider is not None:
        return provider
    if fixture_dir is not None:
        return FixtureProvider(fixture_dir)
    if (root / "research" / "sec_quarters").is_dir():
        return FixtureProvider(root / "research")
    return create_data_provider()


def _reject_non_finite_json(token: str) -> Any:
    raise DataError(f"non-finite JSON constant in research bundle: {token}")


def _usd_billions_str(raw: Any) -> str | None:
    if raw is None or isinstance(raw, bool):
        return None
    try:
        dec = Decimal(str(raw))
    except InvalidOperation:
        return None
    if not dec.is_finite():
        return None
    return str(dec / Decimal("1000000000"))


def _valid_decimal_str(raw: Any) -> str | None:
    if raw is None or isinstance(raw, bool):
        return None
    text = str(raw).strip()
    if not text:
        return None
    try:
        dec = Decimal(text)
    except InvalidOperation:
        return None
    if not dec.is_finite():
        return None
    return str(dec)


def _synthesize_annual_from_bundle(latest_annual: dict[str, Any]) -> dict[str, Any] | None:
    if not isinstance(latest_annual, dict):
        return None
    prov = latest_annual.get("provenance") or {}
    if not isinstance(prov, dict):
        return None
    fx_status = str(prov.get("fx_status") or "").upper()
    if fx_status not in {"NATIVE_USD", "USD_NATIVE"}:
        return None
    p_start = str(latest_annual.get("period_start") or "").strip()
    p_end = str(latest_annual.get("period_end") or "").strip()
    if not p_start or not p_end:
        return None
    try:
        date.fromisoformat(p_start[:10])
        date.fromisoformat(p_end[:10])
    except ValueError:
        return None
    vals = latest_annual.get("values") or {}
    if not isinstance(vals, dict):
        return None

    rows: list[dict[str, Any]] = []
    duration_map = (
        ("revenue_usd", "us-gaap_Revenues"),
        ("operating_income_usd", "us-gaap_OperatingIncomeLoss"),
        ("ocf_usd", "us-gaap_NetCashProvidedByUsedInOperatingActivities"),
        ("capex_usd", "us-gaap_PaymentsToAcquirePropertyPlantAndEquipment"),
        ("income_tax_expense_usd", "us-gaap_IncomeTaxExpenseBenefit"),
        (
            "pretax_income_usd",
            "us-gaap_IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
        ),
    )
    for key, concept in duration_map:
        clean_val = _valid_decimal_str(vals.get(key))
        if clean_val is not None:
            rows.append(
                {
                    "concept": concept,
                    "period_type": "duration",
                    "period_start": p_start,
                    "period_end": p_end,
                    "unit": "iso4217:USD",
                    "dimension": None,
                    "value": clean_val,
                }
            )

    # Only emit exact D&A when the snapshot provides verifiable XBRL tag lineage proving non-proxy DepreciationDepletionAndAmortization
    metrics_map = latest_annual.get("metrics") if isinstance(latest_annual.get("metrics"), dict) else None
    da_metric = metrics_map.get("depreciation_and_amortization_usd") if isinstance(metrics_map, dict) else None
    if isinstance(da_metric, dict) and da_metric.get("status") == "PRESENT":
        raw_tag = str(da_metric.get("xbrl_tag") or "").strip()
        if raw_tag in {
            "DepreciationDepletionAndAmortization",
            "us-gaap:DepreciationDepletionAndAmortization",
            "us-gaap_DepreciationDepletionAndAmortization",
        }:
            clean_da = _valid_decimal_str(da_metric.get("value"))
            if clean_da is not None:
                rows.append(
                    {
                        "concept": "us-gaap_DepreciationDepletionAndAmortization",
                        "period_type": "duration",
                        "period_start": p_start,
                        "period_end": p_end,
                        "unit": "iso4217:USD",
                        "dimension": None,
                        "value": clean_da,
                    }
                )

    instant_map = (
        ("shareholders_equity_usd", "us-gaap_StockholdersEquity"),
        ("cash_and_equivalents_usd", "us-gaap_CashAndCashEquivalentsAtCarryingValue"),
        ("short_term_debt_usd", "us-gaap_DebtCurrent"),
        ("long_term_debt_usd", "us-gaap_LongTermDebtNoncurrent"),
    )
    for key, concept in instant_map:
        clean_val = _valid_decimal_str(vals.get(key))
        if clean_val is not None:
            rows.append(
                {
                    "concept": concept,
                    "period_type": "instant",
                    "period_start": None,
                    "period_end": p_end,
                    "unit": "iso4217:USD",
                    "dimension": None,
                    "value": clean_val,
                }
            )
    if not rows:
        return None
    return {
        "status": "ok",
        "payload": {
            "status": "ok",
            "period_end": p_end,
            "filing_date": prov.get("filing_date"),
            "form": prov.get("form"),
            "accession": prov.get("accession_number"),
            "rows": rows,
        },
    }


def _load_local_bundle_record(root: Path, symbol: str) -> dict[str, Any] | None:
    research_dir = root / "research"
    cache_dir = research_dir / "cache"
    if research_dir.is_symlink() or cache_dir.is_symlink():
        return None
    bundle_path = cache_dir / f"{symbol}_bundle.json"
    if bundle_path.is_symlink() or not bundle_path.is_file():
        return None
    try:
        if not bundle_path.resolve().is_relative_to(root):
            return None
        payload = json.loads(bundle_path.read_text(encoding="utf-8"), parse_constant=_reject_non_finite_json)
    except (OSError, json.JSONDecodeError, ValueError):
        return None
    if not isinstance(payload, dict) or payload.get("schema_version") != "research-bundle/v1":
        return None
    if str(payload.get("symbol") or "").upper() != symbol:
        return None
    omdo_snap = payload.get("omdo_snapshot")
    if not isinstance(omdo_snap, dict) or omdo_snap.get("status") != "OK":
        return None

    earnings: list[dict[str, Any]] = []
    raw_quarters = omdo_snap.get("latest_quarters")
    latest_quarters = (
        sorted(
            (q for q in raw_quarters if isinstance(q, dict)),
            key=lambda q: str(q.get("period_end") or ""),
            reverse=True,
        )
        if isinstance(raw_quarters, list)
        else []
    )
    latest_usd_q: dict[str, Any] | None = None
    for q in latest_quarters:
        prov = q.get("provenance") or {}
        if not isinstance(prov, dict):
            continue
        fx_status = str(prov.get("fx_status") or "").upper()
        accession = str(prov.get("accession_number") or "").strip()
        if fx_status not in {"NATIVE_USD", "USD_NATIVE"}:
            continue
        if latest_usd_q is None:
            latest_usd_q = q
        if not accession:
            continue
        fy = q.get("fiscal_year")
        fp = str(q.get("fiscal_period") or "").strip()
        if fy is None or not fp:
            continue
        fiscal_period = fp if fp.startswith("FY") or fp.startswith("20") else f"FY{fy}{fp}"
        vals = q.get("values") or {}
        if not isinstance(vals, dict):
            vals = {}
        earnings.append(
            {
                "symbol": symbol,
                "fiscal_period": fiscal_period,
                "report_date": prov.get("report_date") or q.get("period_end"),
                "filing_date": prov.get("filing_date"),
                "income_source": "SEC_OMDO_CANONICAL",
                "income_accession": accession,
                "source_url": prov.get("sec_edgar_url") or "",
                "revenue_usd_b": _usd_billions_str(vals.get("revenue_usd")),
                "operating_income_usd_b": _usd_billions_str(vals.get("operating_income_usd")),
            }
        )

    market_price = payload.get("market_price") if isinstance(payload.get("market_price"), dict) else {}
    stage0 = payload.get("stage0_reverse_dcf") if isinstance(payload.get("stage0_reverse_dcf"), dict) else {}
    valuation = omdo_snap.get("valuation") if isinstance(omdo_snap.get("valuation"), dict) else None
    quote_time = stage0.get("as_of_quote_time") if stage0.get("status") == "OK" else None
    latest_q_vals = (
        latest_usd_q.get("values")
        if isinstance(latest_usd_q, dict) and isinstance(latest_usd_q.get("values"), dict)
        else {}
    )

    fundamentals: dict[str, Any] | None = None
    if valuation is not None and quote_time:
        spot_price = market_price.get("spot_price_usd") if market_price.get("status") == "OK" else valuation.get("price_input_usd")
        fundamentals = {
            "symbol": symbol,
            "quote_price": _valid_decimal_str(spot_price),
            "quote_time": str(quote_time),
            "market_cap_currency": "USD" if valuation.get("market_cap_usd") is not None else None,
            "financial_currency": "USD" if latest_usd_q is not None else None,
            "market_cap_usd": _valid_decimal_str(valuation.get("market_cap_usd")),
            "total_debt_latest": _valid_decimal_str(latest_q_vals.get("total_debt_usd")),
            "cash_latest": _valid_decimal_str(latest_q_vals.get("cash_and_equivalents_usd")),
            "report_date": latest_usd_q.get("period_end") if isinstance(latest_usd_q, dict) else None,
        }

    features: dict[str, Any] | None = None
    if market_price.get("status") == "OK" and market_price.get("spot_price_usd") is not None:
        features = {
            "symbol": symbol,
            "date": market_price.get("latest_bar_date"),
            "close": market_price.get("spot_price_usd"),
        }

    bigtech_annual = _synthesize_annual_from_bundle(omdo_snap.get("latest_annual") or {})
    return _json_value(
        {
            "earnings": earnings,
            "fundamentals": fundamentals,
            "features": features,
            "bigtech_annual": bigtech_annual,
        }
    )


def _fetch_symbol_record(
    symbol: str,
    root: Path,
    active_provider: DataProvider,
    *,
    earnings_only: bool,
    period: str | None,
) -> dict[str, Any]:
    local = _load_local_snapshot(root, symbol) or _load_local_bundle_record(root, symbol) or {}
    earnings: list[dict[str, Any]] = list(local.get("earnings") or [])
    if not earnings:
        sec_env = active_provider.get_sec_canonical_quarter(symbol)
        if sec_env.status == ProviderStatus.OK and sec_env.data is not None:
            earnings = [_json_value(sec_env.data.model_dump())]
    if period:
        earnings = [row for row in earnings if row.get("fiscal_period") == period]
    if earnings_only and not earnings:
        raise DataError(f"no earnings evidence for symbol {symbol}")

    fundamentals = local.get("fundamentals")
    features = local.get("features")
    if not earnings_only:
        if fundamentals is None:
            fund_env = active_provider.get_fundamentals(symbol)
            if fund_env.status == ProviderStatus.OK and fund_env.data is not None:
                fundamentals = _json_value(fund_env.data.model_dump())
        if features is None:
            bars_env = active_provider.get_daily_bars(symbol, "1900-01-01", "2100-01-01")
            if bars_env.status == ProviderStatus.OK and bars_env.data:
                latest_bar = bars_env.data[-1].model_dump()
                features = _json_value({**latest_bar, "symbol": symbol})

    missing: list[str] = []
    if not earnings:
        missing.append("earnings")
    if not earnings_only:
        if fundamentals is None:
            missing.append("fundamentals")
        if features is None:
            missing.append("features")
        if local.get("bigtech_annual") is None:
            missing.append("bigtech_annual")

    result: dict[str, Any] = {
        "symbol": symbol,
        "earnings": earnings,
        "provenance": {
            "data_dir": str(root),
            "mode": "earnings" if earnings_only else "analyst",
            "period": period,
            "earnings_limit": 4,
            "source_timestamps": {
                "earnings.call_date": [row.get("call_date") for row in earnings] or None,
                "fundamentals.quote_time": (fundamentals or {}).get("quote_time")
                if isinstance(fundamentals, dict)
                else None,
                "features.date": (features or {}).get("date") if isinstance(features, dict) else None,
            },
            "missing": missing,
        },
    }
    if not earnings_only:
        result["fundamentals"] = fundamentals
        result["features"] = features
        result["sector_metrics"] = local.get("sector_metrics")
        result["bigtech_annual"] = local.get("bigtech_annual")
        if earnings:
            result["call_context"] = load_call_context(root, symbol, str(earnings[0].get("fiscal_period", "")))
    return result


def analyze_symbols(
    symbols: list[str],
    data_dir: str | Path | None = None,
    *,
    earnings_only: bool = False,
    period: str | None = None,
    provider: DataProvider | None = None,
    fixture_dir: Path | None = None,
) -> list[dict[str, Any]]:
    if not symbols or len(symbols) > 100:
        raise DataError("request between 1 and 100 symbols")
    if period is not None and (not earnings_only or not period.strip()):
        raise DataError("--period requires --earnings-only and a non-empty fiscal period")
    clean_symbols = list(dict.fromkeys(_symbol(value) for value in symbols))
    root = _root(data_dir)
    active_provider = _resolve_provider(root, provider, fixture_dir)
    return [
        _fetch_symbol_record(
            symbol,
            root,
            active_provider,
            earnings_only=earnings_only,
            period=period,
        )
        for symbol in clean_symbols
    ]


def fetch_symbol_metrics(
    symbol: str,
    data_dir: str | Path | None = None,
    *,
    earnings_only: bool = False,
    period: str | None = None,
) -> dict[str, Any]:
    return analyze_symbols([symbol], data_dir, earnings_only=earnings_only, period=period)[0]


def _cell(value: Any) -> str:
    if value is None:
        return "N/A"
    if isinstance(value, (dict, list)):
        value = json.dumps(value, ensure_ascii=False, allow_nan=False)
    return (
        html.escape(str(value), quote=False)
        .replace("|", "&#124;")
        .replace("`", "&#96;")
        .replace("\r", "")
        .replace("\n", "<br>")
    )


def format_markdown_table(results: list[dict[str, Any]]) -> str:
    lines = ["# Research Evidence Snapshot", "", "Raw stored/provider fields; missing = N/A.", ""]
    for row in results:
        lines += [f"## {_cell(row['symbol'])}", ""]
        for dataset in ("fundamentals", "features", "earnings", "sector_metrics", "call_context"):
            if dataset not in row:
                continue
            records = row[dataset] if dataset == "earnings" else ([row[dataset]] if row[dataset] is not None else [])
            lines += [f"### {dataset}", ""]
            if not records:
                lines += ["N/A", ""]
                continue
            labels = [record.get("fiscal_period", dataset) for record in records]
            lines += ["| field | " + " | ".join(_cell(label) for label in labels) + " |", "| --- | " + " | ".join("---" for _ in records) + " |"]
            for field in dict.fromkeys(key for record in records for key in record):
                lines.append("| " + _cell(field) + " | " + " | ".join(_cell(record.get(field)) for record in records) + " |")
            lines.append("")
        lines += ["### Provenance", "", "| field | value |", "| --- | --- |"]
        lines += [f"| {_cell(key)} | {_cell(value)} |" for key, value in row["provenance"].items()]
        lines.append("")
    return "\n".join(lines)


def _safe_output(value: str | None) -> Path | None:
    if value is None:
        return None
    path = Path(value).expanduser().resolve()
    if path.suffix.lower() in {".parquet", ".db", ".sqlite", ".sqlite3"}:
        raise DataError("output must not be a parquet or database file")
    if "reports" in path.parts and path.suffix.lower() == ".json":
        raise DataError("output must not overwrite earnings report JSON")
    return path


def _render_scorecard(records: list[dict[str, Any]], sector: str, framework_version: str) -> str:
    if sector == "saas" and framework_version == "v6":
        from data.saas_research import format_research_tables

        return format_research_tables(records)
    params = inspect.signature(format_scorecard).parameters
    if "framework_version" in params:
        return format_scorecard(records, sector, framework_version)
    return format_scorecard(records, sector)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Read bounded research evidence via DataProvider")
    parser.add_argument("symbols", nargs="*", help="1-100 exact stock ticker symbols")
    parser.add_argument("--data-dir", help="Research data directory")
    parser.add_argument("--fixture-dir", type=Path, help="Optional offline FixtureProvider directory")
    parser.add_argument("--earnings-only", action="store_true", help="Return at most four canonical earnings quarters")
    parser.add_argument("--period", help="Exact fiscal_period, requires --earnings-only")
    parser.add_argument("--json", action="store_true", help="Output JSON instead of deterministic Markdown")
    parser.add_argument("--sector", choices=("general", "saas", "semiconductors", "power", "bigtech"), default="general")
    parser.add_argument("--framework-version", choices=("v4", "v5", "v6"), default="v6")
    parser.add_argument("--view", choices=("comparison", "evidence"), default="comparison")
    parser.add_argument("--timing", action="store_true", help="Report read/render seconds to stderr")
    parser.add_argument("--refresh-plan", action="store_true", help="Print targeted refresh plan")
    parser.add_argument("-o", "--output", help="Save derived output to file")
    parser.add_argument("--markdown-output", help="Also save Markdown from the same in-memory evidence")
    parser.add_argument("--comparison-output", help="Also save compact sector comparison from the same evidence")
    args = parser.parse_args(argv)
    started = time.perf_counter()
    try:
        root = _root(args.data_dir)
        symbols = [_symbol(value) for value in args.symbols]
        output_path = _safe_output(args.output)
        markdown_path = _safe_output(args.markdown_output)
        comparison_path = _safe_output(args.comparison_output)
        data = analyze_symbols(
            symbols,
            root,
            earnings_only=args.earnings_only,
            period=args.period,
            fixture_dir=args.fixture_dir,
        )
        if args.sector == "saas" and not args.earnings_only:
            if args.framework_version == "v6":
                from data.saas_research import research_row

                for record in data:
                    record["analysis_framework"] = {"name": "saas", "version": "v6", "basis": "SEC_QUARTER_AND_FY"}
                    record["saas_research"] = research_row(record)
            else:
                from data.sector_metrics import comparison_rows

                for record, metrics in zip(data, comparison_rows(data)):
                    record["analysis_framework"] = {"name": "saas", "version": args.framework_version, "basis": "FY_FCF"}
                    record["derived_metrics"] = {key: metrics[key] for key in ("rule_of_x_2_points",)}
        if args.sector == "bigtech" and not args.earnings_only:
            for record in data:
                record["analysis_framework"] = {"name": "bigtech", "version": "v2", "basis": "SEC_ANNUAL_AND_CANONICAL_QUARTERLY"}
                record["bigtech_research"] = bigtech_research_row(record)
        if args.sector == "saas" and args.framework_version == "v6":
            from data.saas_research import research_refresh_plan

            jobs = research_refresh_plan(data) if args.refresh_plan else []
        elif args.sector == "bigtech":
            jobs = bigtech_refresh_plan(data) if args.refresh_plan else []
        else:
            jobs = refresh_plan(data, args.sector) if args.refresh_plan else []
        output = (
            json.dumps({"data_dir": str(root), "set_env": {"INVERSION_DATA_DIR": str(root)}, "jobs": jobs}, ensure_ascii=False, indent=2)
            if args.refresh_plan
            else json.dumps(data, indent=2, ensure_ascii=False, allow_nan=False)
            if args.json
            else (
                format_markdown_table(data)
                if args.view == "evidence" or args.earnings_only
                else format_bigtech_tables(data)
                if args.sector == "bigtech"
                else _render_scorecard(data, args.sector, args.framework_version)
            )
        )
        comparison = format_bigtech_tables(data) if args.sector == "bigtech" else _render_scorecard(data, args.sector, args.framework_version)
        for path, content in ((output_path, output), (markdown_path, format_markdown_table(data)), (comparison_path, comparison)):
            if path:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding="utf-8")
        if not output_path:
            print(output)
        if args.timing:
            print(f"Research read/render: {time.perf_counter() - started:.3f}s; {len(data)} symbols", file=sys.stderr)
        return 0
    except (DataError, ValueError, OSError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
