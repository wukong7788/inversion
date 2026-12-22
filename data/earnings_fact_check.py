"""Read-only reconciliation of declared report amounts with omdo/SEC facts.

The claim file is an explicit extraction from the Markdown report. All SEC
canonical facts are retrieved via the DataProvider abstraction (OmdoProvider
in production, FixtureProvider for deterministic offline tests).
"""

from __future__ import annotations

import argparse
from datetime import date, datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import tempfile
from typing import Any

_PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(_PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(_PROJECT_ROOT))

from src.data_provider import DataProvider, FixtureProvider, ProviderStatus, create_data_provider


_SYMBOL = re.compile(r"[A-Z][A-Z0-9.-]{0,14}\Z")
_PERIOD = re.compile(r"(?:FY)?20\d{2}Q[1-4]\Z")
_METRICS = {
    "revenue": "total_revenue_latest",
    "gross_profit": "gross_profit_latest",
    "operating_income": "operating_income_latest",
    "revenue_prior_year": "total_revenue_prev_year",
    "gross_profit_prior_year": "gross_profit_prev_year",
    "operating_income_prior_year": "operating_income_prev_year",
    "revenue_ttm": "revenue_ttm",
    "revenue_yoy_pct": "total_revenue_latest",
}
_SCALES = {"USD": Decimal(1), "USD_M": Decimal(1_000_000), "USD_B": Decimal(1_000_000_000), "PCT": Decimal(1)}
_SUFFIXES = {"USD": "", "USD_M": " M", "USD_B": " B", "PCT": "%"}


class FactCheckError(ValueError):
    """The claim file or SEC fact source cannot be safely interpreted."""


def _decimal(value: Any, label: str) -> Decimal:
    if not isinstance(value, str) or not re.fullmatch(r"-?(?:0|[1-9]\d*)(?:\.\d+)?", value):
        raise FactCheckError(f"{label} must be a plain decimal string")
    try:
        result = Decimal(value)
    except InvalidOperation as exc:
        raise FactCheckError(f"{label} is invalid") from exc
    if not result.is_finite():
        raise FactCheckError(f"{label} must be finite")
    return result


def _display_tokens(value: str, unit: str) -> tuple[str, str]:
    sign = "-" if value.startswith("-") else ""
    amount = value.removeprefix("-")
    grouped = format(Decimal(amount), ",")
    if unit == "PCT":
        return (f"{sign}{amount}%", f"{sign}{grouped}%")
    return (f"{sign}\\${amount}{_SUFFIXES[unit]}", f"{sign}\\${grouped}{_SUFFIXES[unit]}")


def _load_claims(path: Path, report_text: str) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise FactCheckError(f"cannot read claim file: {exc}") from exc
    if not isinstance(data, dict) or data.get("schema_version") != "earnings-facts/v1":
        raise FactCheckError("schema_version must be earnings-facts/v1")
    symbol, period = data.get("symbol"), data.get("fiscal_period")
    if not isinstance(symbol, str) or not _SYMBOL.fullmatch(symbol):
        raise FactCheckError("invalid symbol")
    if not isinstance(period, str) or not _PERIOD.fullmatch(period):
        raise FactCheckError("invalid fiscal_period")
    try:
        period_end = datetime.strptime(data["period_end"], "%Y-%m-%d").date().isoformat()
    except (KeyError, TypeError, ValueError) as exc:
        raise FactCheckError("invalid period_end") from exc
    if symbol not in report_text or not any(p in report_text for p in (period, period.replace("Q", " Q"))):
        raise FactCheckError("report must identify the claim symbol and fiscal period")
    scope = data.get("scope")
    if scope not in {"quarter", "ttm"}:
        raise FactCheckError("scope must be quarter or ttm")
    claims = data.get("claims")
    if not isinstance(claims, list) or not claims:
        raise FactCheckError("claims must be a nonempty list")
    seen: set[str] = set()
    for claim in claims:
        if not isinstance(claim, dict) or claim.get("metric") not in _METRICS:
            raise FactCheckError("unsupported or missing metric")
        metric = claim["metric"]
        if metric in seen:
            raise FactCheckError(f"duplicate metric: {metric}")
        seen.add(metric)
        if claim.get("basis") != "GAAP":
            raise FactCheckError(f"{metric}: only GAAP amounts can be compared with SEC facts")
        unit = claim.get("unit")
        if unit not in _SCALES or (metric == "revenue_yoy_pct") != (unit == "PCT"):
            raise FactCheckError(f"{metric}: invalid unit (revenue_yoy_pct uses PCT; amounts use USD, USD_M, or USD_B)")
        value = claim.get("value")
        _decimal(value, metric)
        excerpt = claim.get("report_excerpt")
        if not isinstance(excerpt, str) or not excerpt.strip() or excerpt not in report_text:
            raise FactCheckError(f"{metric}: report_excerpt absent from report")
        sign_pattern = "" if value.startswith("-") else r"\+?"
        displayed = (
            re.search(rf"(?<![\d.,]){sign_pattern}{re.escape(value)}%(?!\d)", excerpt)
            if unit == "PCT"
            else any(token in excerpt for token in _display_tokens(value, unit))
        )
        if not displayed:
            raise FactCheckError(f"{metric}: displayed amount absent from report_excerpt")
    required = "revenue" if scope == "quarter" else "revenue_ttm"
    if required not in seen:
        raise FactCheckError(f"{scope} report requires {required} claim")
    return {"symbol": symbol, "fiscal_period": period, "period_end": period_end, "scope": scope, "claims": claims}


def _resolve_provider(data_dir: Path, provider: DataProvider | None, fixture_dir: Path | None) -> DataProvider:
    if provider is not None:
        return provider
    if fixture_dir is not None:
        return FixtureProvider(fixture_dir)
    local_sec_dir = data_dir / "research" / "sec_quarters"
    if local_sec_dir.is_dir():
        return FixtureProvider(data_dir / "research")
    return create_data_provider()


def _sec_decimal(value: Any) -> Decimal:
    if value is None or isinstance(value, bool):
        raise ValueError("missing or boolean SEC numeric value")
    parsed = Decimal(str(value).strip())
    if not parsed.is_finite():
        raise ValueError("non-finite SEC numeric value")
    return parsed


def _load_sec_row(
    root: Path,
    symbol: str,
    period_end: str | None = None,
    *,
    provider: DataProvider | None = None,
    fixture_dir: Path | None = None,
) -> tuple[dict[str, Any] | None, str | None, ProviderStatus]:
    active_provider = _resolve_provider(root, provider, fixture_dir)
    envelope = active_provider.get_sec_canonical_quarter(symbol, period_end=period_end)
    if envelope.status in {ProviderStatus.MISSING, ProviderStatus.EMPTY}:
        return None, "omdo/SEC cache missing", envelope.status
    if envelope.status == ProviderStatus.UNSUPPORTED_FORM:
        return None, envelope.error or "SEC filing form unsupported", envelope.status
    if envelope.status != ProviderStatus.OK or envelope.data is None:
        return None, envelope.error or f"omdo/SEC provider unavailable ({envelope.status.value})", envelope.status
    row = envelope.data.model_dump()
    if row.get("symbol") != symbol:
        raise FactCheckError("omdo/SEC record must match requested symbol")
    return row, None, ProviderStatus.OK


def _bound_evidence_status(row: dict[str, Any], metric: str, period_end: str) -> tuple[bool, str | None]:
    """Check that compared fields are backed by the named SEC filing."""
    raw_evidence = row.get("sec_evidence_json")
    try:
        evidence = raw_evidence if isinstance(raw_evidence, dict) else json.loads(raw_evidence or "{}")
    except (TypeError, json.JSONDecodeError):
        return False, "SEC bound-fact evidence is unreadable"
    if not isinstance(evidence, dict) or evidence.get("accession_number") != row.get("income_accession"):
        return False, "SEC bound-fact filing identity is missing or different"
    if metric == "revenue_ttm":
        if evidence.get("period_end") is not None and str(evidence.get("period_end"))[:10] != period_end:
            return False, "SEC TTM bridge period differs"
        try:
            component_total = (
                _sec_decimal(evidence["ttm_annual_revenue"])
                + _sec_decimal(evidence["ttm_current_ytd"])
                - _sec_decimal(evidence["ttm_prior_ytd"])
            )
            if not evidence.get("ttm_annual_accession") or not evidence.get("ttm_method"):
                return False, "SEC TTM bridge evidence is incomplete"
            if component_total != _sec_decimal(row.get("revenue_ttm")):
                return False, "SEC TTM bridge differs from cached amount"
        except (KeyError, InvalidOperation, TypeError, ValueError):
            return False, "SEC TTM bridge evidence is incomplete"
        return True, None
    slots = (
        ("total_revenue_latest", "total_revenue_prev_year")
        if metric == "revenue_yoy_pct"
        else (_METRICS[metric],)
    )
    bound = evidence.get("bound_facts")
    if not isinstance(bound, dict):
        return False, "SEC bound-fact evidence is missing"
    for slot in slots:
        fact = bound.get(slot)
        if not isinstance(fact, dict) or not fact.get("fact_identity") or not fact.get("context_ref"):
            return False, f"SEC bound fact missing for {slot}"
        if slot.endswith("_latest") and fact.get("period_end") != period_end:
            return False, f"SEC bound fact period differs for {slot}"
        if slot.endswith("_prev_year"):
            try:
                age_days = (date.fromisoformat(period_end) - date.fromisoformat(fact["period_end"])).days
            except (KeyError, TypeError, ValueError):
                return False, f"SEC bound fact period missing for {slot}"
            if not 330 <= age_days <= 400:
                return False, f"SEC bound fact comparison period differs for {slot}"
        if str(fact.get("unit", "")).upper().removeprefix("ISO4217:") != "USD":
            return False, f"SEC bound fact unit differs for {slot}"
        try:
            if _sec_decimal(fact["value"]) != _sec_decimal(row.get(slot)):
                return False, f"SEC bound fact differs from cached {slot}"
        except (KeyError, InvalidOperation, TypeError, ValueError):
            return False, f"SEC bound fact value missing for {slot}"
    return True, None


def check_report(
    claim_path: Path,
    report_path: Path,
    data_dir: Path,
    *,
    provider: DataProvider | None = None,
    fixture_dir: Path | None = None,
) -> dict[str, Any]:
    try:
        report_text = report_path.read_text(encoding="utf-8")
    except OSError as exc:
        raise FactCheckError(f"cannot read report: {exc}") from exc
    data = _load_claims(claim_path, report_text)
    row, missing, provider_status = _load_sec_row(
        data_dir,
        data["symbol"],
        period_end=data["period_end"],
        provider=provider,
        fixture_dir=fixture_dir,
    )
    results: list[dict[str, Any]] = []
    for claim in data["claims"]:
        metric = claim["metric"]
        result: dict[str, Any] = {"metric": metric, "reported": claim["value"], "unit": claim["unit"]}
        if missing:
            result.update(status="not_checked", reason=missing, provider_status=provider_status.value)
        elif str(row.get("report_date"))[:10] != data["period_end"]:
            result.update(status="not_checked", reason="omdo/SEC cache has a different period")
        elif not str(row.get("income_source") or "").startswith("SEC_") or not row.get("income_accession"):
            result.update(status="not_checked", reason="cache is not bound to a SEC filing")
        else:
            raw_val = row.get(_METRICS[metric])
            prior_val = row.get("total_revenue_prev_year") if metric == "revenue_yoy_pct" else None
            try:
                raw_dec = _sec_decimal(raw_val) if raw_val is not None else None
                prior_dec = _sec_decimal(prior_val) if (metric == "revenue_yoy_pct" and prior_val is not None) else None
            except (InvalidOperation, TypeError, ValueError):
                raw_dec = None
                prior_dec = None
            if raw_dec is None or (metric == "revenue_yoy_pct" and (prior_dec is None or prior_dec <= 0)):
                result.update(status="not_checked", reason="omdo/SEC has no matching field")
            else:
                bound, reason = _bound_evidence_status(row, metric, data["period_end"])
                if not bound:
                    result.update(status="not_checked", reason=reason)
                    results.append(result)
                    continue
                source = (
                    (raw_dec / prior_dec - 1) * 100
                    if metric == "revenue_yoy_pct"
                    else raw_dec / _SCALES[claim["unit"]]
                )
                display = _decimal(claim["value"], metric)
                decimals = len(claim["value"].partition(".")[2]) if "." in claim["value"] else 0
                quant = Decimal(1).scaleb(-decimals)
                rounded = source.quantize(quant, rounding=ROUND_HALF_UP)
                result.update(
                    status="match" if rounded == display else "mismatch",
                    sec_value=str(source),
                    sec_value_rounded=str(rounded),
                    accession=str(row["income_accession"]),
                    source_url=row.get("income_source_url"),
                )
        results.append(result)
    checked = sum(item["status"] in {"match", "mismatch"} for item in results)
    mismatched = sum(item["status"] == "mismatch" for item in results)
    return {
        "symbol": data["symbol"],
        "fiscal_period": data["fiscal_period"],
        "period_end": data["period_end"],
        "scope": data["scope"],
        "checked": checked,
        "mismatched": mismatched,
        "not_checked": len(results) - checked,
        "status": "failed" if mismatched else ("passed" if checked == len(results) else "not_checked"),
        "results": results,
    }


def _structural_issues(report_path: Path, *, require_quarter_for_ttm: bool) -> list[str]:
    """Run the publication Markdown validator without importing the skill as a package."""
    validator_path = (
        Path(__file__).resolve().parent.parent
        / ".agents/skills/earnings/scripts/validate_report.py"
    )
    if not validator_path.is_file():
        return [f"structural validator missing: {validator_path}"]
    spec = importlib.util.spec_from_file_location("earnings_report_validator", validator_path)
    if spec is None or spec.loader is None:
        return [f"cannot load structural validator: {validator_path}"]
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    try:
        return list(module.validate_report_file(report_path, require_quarter_for_ttm=require_quarter_for_ttm))
    except OSError as exc:
        return [f"cannot read report: {exc}"]


def _scan_report(
    report_path: Path,
    reports_dir: Path,
    data_dir: Path,
    *,
    provider: DataProvider | None = None,
    fixture_dir: Path | None = None,
) -> dict[str, Any]:
    """Audit one Markdown report without changing reports, evidence, or caches."""
    structural = _structural_issues(
        report_path,
        require_quarter_for_ttm=True,
    )
    fact_path = data_dir / "earnings/evidence" / report_path.stem / "financial-facts.json"
    fact_declarations: dict[str, Any] = {
        "status": "present" if fact_path.is_file() else "missing",
        "path": str(fact_path),
    }
    sec_facts: dict[str, Any]
    if not fact_path.is_file():
        sec_facts = {
            "status": "not_checked",
            "cache_status": "not_applicable",
            "reason": "fact declarations missing",
        }
    else:
        try:
            result = check_report(
                fact_path,
                report_path,
                data_dir,
                provider=provider,
                fixture_dir=fixture_dir,
            )
            unavailable_reasons = {
                "omdo/SEC cache missing",
                "omdo/SEC cache has a different period",
                "cache is not bound to a SEC filing",
                "SEC filing form unsupported",
            }
            unavailable_statuses = {
                ProviderStatus.MISSING.value,
                ProviderStatus.EMPTY.value,
                ProviderStatus.UNSUPPORTED_FORM.value,
                ProviderStatus.TRANSIENT_FAILURE.value,
                ProviderStatus.PERMANENT_FAILURE.value,
            }
            reasons = {item.get("reason") for item in result["results"]}
            provider_statuses = {item.get("provider_status") for item in result["results"] if item.get("provider_status")}
            cache_status = (
                "unavailable"
                if result["status"] == "not_checked"
                and (
                    (reasons and reasons <= unavailable_reasons)
                    or bool(provider_statuses & unavailable_statuses)
                )
                else "available"
            )
            sec_facts = {
                "status": result["status"],
                "cache_status": cache_status,
                "result": result,
            }
        except FactCheckError as exc:
            reason = str(exc)
            if reason.startswith(("cannot read omdo/SEC", "omdo/SEC record must")):
                sec_facts = {
                    "status": "not_checked",
                    "cache_status": "unavailable",
                    "reason": reason,
                }
            else:
                fact_declarations["status"] = "invalid"
                sec_facts = {
                    "status": "failed",
                    "cache_status": "unknown",
                    "reason": reason,
                }

    if structural:
        overall = "failed"
    elif fact_declarations["status"] in {"missing", "invalid"}:
        overall = "not_checked" if fact_declarations["status"] == "missing" else "failed"
    elif sec_facts["status"] != "passed":
        overall = sec_facts["status"]
    else:
        overall = "passed"

    try:
        report_label = str(report_path.relative_to(reports_dir))
    except ValueError:
        report_label = str(report_path)
    return {
        "report": report_label,
        "path": str(report_path),
        "status": overall,
        "structural": {"status": "failed" if structural else "passed", "issues": structural},
        "fact_declarations": fact_declarations,
        "sec_facts": sec_facts,
    }


def scan_reports(
    reports_dir: Path,
    data_dir: Path,
    *,
    provider: DataProvider | None = None,
    fixture_dir: Path | None = None,
) -> dict[str, Any]:
    """Return a deterministic, read-only audit of all non-analyst Markdown reports."""
    if not reports_dir.is_dir():
        raise FactCheckError(f"reports directory missing: {reports_dir}")
    paths = sorted(
        path
        for path in reports_dir.glob("*/*.md")
        if path.parent.name != "analyst"
    )
    reports = [
        _scan_report(path, reports_dir, data_dir, provider=provider, fixture_dir=fixture_dir)
        for path in paths
    ]
    counts = {
        "total": len(reports),
        "passed": sum(item["status"] == "passed" for item in reports),
        "failed": sum(item["status"] == "failed" for item in reports),
        "not_checked": sum(item["status"] == "not_checked" for item in reports),
        "structural_invalid": sum(item["structural"]["status"] == "failed" for item in reports),
        "missing_fact_declarations": sum(
            item["fact_declarations"]["status"] == "missing" for item in reports
        ),
        "cache_unavailable": sum(
            item["sec_facts"].get("cache_status") == "unavailable" for item in reports
        ),
    }
    status = "failed" if counts["failed"] else ("passed" if counts["not_checked"] == 0 else "not_checked")
    return {"status": status, "reports_dir": str(reports_dir), "data_dir": str(data_dir), "counts": counts, "reports": reports}


def _atomic_write_json(target: Path, payload: dict[str, Any]) -> Path:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=str(target.parent),
            prefix=f".{target.name}.",
            suffix=".tmp",
            delete=False,
        ) as fh:
            tmp_path = fh.name
            json.dump(payload, fh, ensure_ascii=False, indent=2, allow_nan=False)
            fh.write("\n")
        os.replace(tmp_path, target)
        return target
    except Exception:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        raise


def _persist_fact_check_result(target: Path, result: dict[str, Any]) -> bool:
    """Persist fact-check.json atomically without overwriting an existing passed audit with not_checked."""
    if target.is_symlink() or (target.exists() and not target.is_file()):
        return False
    if target.parent.is_symlink():
        return False
    if result.get("status") not in {"passed", "failed"}:
        if target.exists():
            return False
    _atomic_write_json(target, result)
    return True


def _candidate_evidence_sort_key(
    entry: Path,
    facts_path: Path,
    report_path: Path,
    *,
    resolved_root: Path,
    reports_root_safe: bool,
) -> tuple[bool, bool, str, int, str]:
    period_end = ""
    scope = ""
    try:
        payload = json.loads(facts_path.read_text(encoding="utf-8"))
        if isinstance(payload, dict):
            raw_pe = str(payload.get("period_end") or "").strip()[:10]
            if len(raw_pe) == 10:
                date.fromisoformat(raw_pe)
                period_end = raw_pe
            scope = str(payload.get("scope") or "").strip().lower()
    except (OSError, json.JSONDecodeError, ValueError):
        period_end = ""
        scope = ""

    is_single_quarter = scope == "quarter" and "_TTM" not in entry.name.upper()
    has_report = False
    if reports_root_safe:
        try:
            has_report = (
                not report_path.is_symlink()
                and report_path.is_file()
                and report_path.resolve().is_relative_to(resolved_root)
            )
        except OSError:
            has_report = False
    try:
        mtime_ns = facts_path.stat().st_mtime_ns
    except OSError:
        mtime_ns = 0
    return (has_report, is_single_quarter, period_end, mtime_ns, entry.name)


def reconcile_latest_symbol_evidence(
    symbol: str,
    data_dir: Path,
    *,
    provider: DataProvider | None = None,
    fixture_dir: Path | None = None,
    write: bool = False,
) -> dict[str, Any]:
    """Reconcile the latest `<DATA_DIR>/earnings/evidence/<SYMBOL>_*` folder and optionally write `fact-check.json`."""
    clean_sym = str(symbol or "").strip().upper()
    if not clean_sym or ".." in clean_sym or not _SYMBOL.fullmatch(clean_sym):
        raise FactCheckError(f"invalid symbol: {symbol!r}")

    resolved_root = data_dir.resolve()
    earnings_root = resolved_root / "earnings"
    evidence_root = earnings_root / "evidence"
    reports_root = earnings_root / "reports"
    symbol_reports_dir = reports_root / clean_sym

    if (
        earnings_root.is_symlink()
        or evidence_root.is_symlink()
        or not evidence_root.is_dir()
        or not evidence_root.resolve().is_relative_to(resolved_root)
    ):
        return {"status": "missing_evidence", "symbol": clean_sym, "written": False, "fact_check_path": None}

    reports_root_safe = (
        not reports_root.is_symlink()
        and not symbol_reports_dir.is_symlink()
        and symbol_reports_dir.is_dir()
        and symbol_reports_dir.resolve().is_relative_to(resolved_root)
    )

    prefix = f"{clean_sym}_"
    ranked: list[tuple[tuple[bool, bool, str, int, str], Path, Path, Path, bool]] = []
    for entry in evidence_root.iterdir():
        if not entry.is_dir() or entry.is_symlink() or not entry.name.upper().startswith(prefix):
            continue
        facts_path = entry / "financial-facts.json"
        if facts_path.is_symlink() or not facts_path.is_file():
            continue
        try:
            if not entry.resolve().is_relative_to(resolved_root):
                continue
            if not facts_path.resolve().is_relative_to(resolved_root):
                continue
        except OSError:
            continue
        report_path = symbol_reports_dir / f"{entry.name}.md"
        sort_key = _candidate_evidence_sort_key(
            entry,
            facts_path,
            report_path,
            resolved_root=resolved_root,
            reports_root_safe=reports_root_safe,
        )
        ranked.append((sort_key, entry, facts_path, report_path, sort_key[0]))

    if not ranked:
        return {"status": "missing_evidence", "symbol": clean_sym, "written": False, "fact_check_path": None}

    ranked.sort(key=lambda item: item[0], reverse=True)
    _, folder, facts_path, report_path, has_report = ranked[0]
    if not has_report:
        return {
            "status": "missing_report",
            "symbol": clean_sym,
            "evidence_dir": folder.name,
            "written": False,
            "fact_check_path": None,
        }

    result = check_report(facts_path, report_path, resolved_root, provider=provider, fixture_dir=fixture_dir)
    written = False
    target = folder / "fact-check.json"
    if write:
        written = _persist_fact_check_result(target, result)
    return {
        **result,
        "evidence_dir": folder.name,
        "written": written,
        "fact_check_path": str(target) if written else None,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("claims", nargs="?", type=Path, help="earnings-facts/v1 JSON")
    parser.add_argument("--report", type=Path)
    parser.add_argument("--scan", type=Path, help="audit all earnings Markdown reports in a directory")
    parser.add_argument("--latest-symbol", help="reconcile latest evidence/report pair for a symbol")
    parser.add_argument("--write", action="store_true", help="persist fact-check.json alongside financial-facts.json")
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--fixture-dir", type=Path, help="optional offline FixtureProvider directory")
    args = parser.parse_args()
    try:
        if args.scan is not None:
            if args.claims is not None or args.report is not None or args.latest_symbol is not None:
                parser.error("--scan cannot be combined with claims, --report, or --latest-symbol")
            result = scan_reports(args.scan, args.data_dir, fixture_dir=args.fixture_dir)
            print(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False))
            return 0 if result["status"] == "passed" else 2
        if args.latest_symbol is not None:
            if args.claims is not None or args.report is not None:
                parser.error("--latest-symbol cannot be combined with a claim file or --report")
            result = reconcile_latest_symbol_evidence(
                args.latest_symbol,
                args.data_dir,
                fixture_dir=args.fixture_dir,
                write=bool(args.write),
            )
            print(json.dumps(result, ensure_ascii=False, allow_nan=False))
            return 0
        if args.claims is None or args.report is None:
            parser.error("single-report mode requires CLAIMS and --report")
        result = check_report(args.claims, args.report, args.data_dir, fixture_dir=args.fixture_dir)
        if args.write:
            _persist_fact_check_result(args.claims.parent / "fact-check.json", result)
        print(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False))
        return 0 if result["status"] == "passed" else 2
    except FactCheckError as exc:
        print(str(exc), file=sys.stderr)
        print(json.dumps({"status": "failed", "error": str(exc)}, ensure_ascii=False))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
