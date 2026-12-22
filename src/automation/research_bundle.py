"""Pre-fetch research bundle builder for automated Inversion pipelines.

Called by the trusted Electron main process (holding OMDO credentials) before
launching unprivileged Agent Alpha CLI turns so agents never need OMDO_API_KEY
or ad-hoc SEC/TTM/Reverse-DCF scripts.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile
from typing import Any
from zoneinfo import ZoneInfo

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from data.reverse_expectations import solve_from_company_snapshot, solve_from_provider
from src.automation.pipeline_detector import (
    _latest_analyst_report,
    _latest_earnings_report,
    _sha256_file,
)
from src.core.config import DATA_DIR
from src.data_provider import DataProvider, ProviderStatus, create_data_provider
from src.screener.snapshot import persist_daily_bars_cache

NY_TZ = ZoneInfo("America/New_York")
_SAFE_SYMBOL_RE = re.compile(r"^[A-Z0-9][A-Z0-9.-]{0,11}\Z")
LOCAL_REFRESH_TTL_SECONDS = 6 * 3600


def _validate_symbol(symbol: str) -> str:
    clean = str(symbol or "").strip().upper()
    if not clean or ".." in clean or not _SAFE_SYMBOL_RE.fullmatch(clean):
        raise ValueError(f"Invalid ticker symbol: {symbol!r}")
    return clean


def _finite_float(raw: Any) -> float | None:
    if raw is None or isinstance(raw, bool):
        return None
    try:
        val = float(raw)
    except (TypeError, ValueError):
        return None
    return val if math.isfinite(val) else None


def _finite_positive_float(raw: Any) -> float | None:
    val = _finite_float(raw)
    return val if val is not None and val > 0 else None


def _safe_decimal(raw: Any) -> Decimal | None:
    if raw is None or isinstance(raw, bool):
        return None
    try:
        dec = Decimal(str(raw).strip())
    except (InvalidOperation, ValueError):
        return None
    return dec if dec.is_finite() else None


def _round_pct_decimal(numerator: Decimal | None, denominator: Decimal | None) -> float | None:
    if numerator is None or denominator is None or denominator <= 0:
        return None
    pct = (numerator / denominator * Decimal(100)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return float(pct)


def _pick_decimal(mapping: dict[str, Any], *keys: str) -> Decimal | None:
    for key in keys:
        if key in mapping:
            val = _safe_decimal(mapping[key])
            if val is not None:
                return val
    return None


def _extract_period_values(record: Any) -> dict[str, str | None]:
    out: dict[str, str | None] = {}
    if getattr(record, "values", None):
        for k, v in record.values.items():
            out[str(k)] = v
    if getattr(record, "metrics", None):
        for k, metric in record.metrics.items():
            if str(k) not in out or out[str(k)] is None:
                out[str(k)] = getattr(metric, "value", None)
    return out


def _serialize_period_record(record: Any) -> dict[str, Any]:
    prov = getattr(record, "provenance", None)
    prov_dump = prov.model_dump() if prov is not None and hasattr(prov, "model_dump") else None
    return {
        "fiscal_year": getattr(record, "fiscal_year", None),
        "fiscal_period": getattr(record, "fiscal_period", None),
        "period_kind": getattr(record, "period_kind", None),
        "period_start": getattr(record, "period_start", None),
        "period_end": getattr(record, "period_end", None),
        "provenance": prov_dump,
        "values": _extract_period_values(record),
        "missing_fields": list(getattr(record, "missing_fields", []) or []),
    }


def _compute_derived_ttm_summary(ttm_values: dict[str, Any]) -> dict[str, Any]:
    rev = _pick_decimal(ttm_values, "revenue_usd", "total_revenue", "revenues")
    gp = _pick_decimal(ttm_values, "gross_profit_usd", "gross_profit")
    op_inc = _pick_decimal(ttm_values, "operating_income_usd", "operating_income", "operating_income_loss")
    ocf = _pick_decimal(
        ttm_values,
        "ocf_usd",
        "operating_cash_flow_usd",
        "operating_cash_flow",
        "ocf",
        "net_cash_provided_by_operating_activities",
    )
    capex_raw = _pick_decimal(
        ttm_values,
        "capex_usd",
        "capital_expenditure",
        "capex",
        "payments_to_acquire_property_plant_and_equipment",
    )
    capex_abs = abs(capex_raw) if capex_raw is not None else None
    da = _pick_decimal(
        ttm_values,
        "depreciation_and_amortization_usd",
        "depreciation_amortization_usd",
        "da_usd",
        "depreciation_and_amortization",
    )
    fcf = _pick_decimal(ttm_values, "fcf_usd", "free_cash_flow")
    if fcf is None and ocf is not None and capex_abs is not None:
        fcf = ocf - capex_abs

    return {
        "revenue_usd": str(rev) if rev is not None else None,
        "gross_profit_usd": str(gp) if gp is not None else None,
        "operating_income_usd": str(op_inc) if op_inc is not None else None,
        "operating_cash_flow_usd": str(ocf) if ocf is not None else None,
        "capex_abs_usd": str(capex_abs) if capex_abs is not None else None,
        "da_usd": str(da) if da is not None else None,
        "fcf_usd": str(fcf) if fcf is not None else None,
        "gross_margin_pct": _round_pct_decimal(gp, rev),
        "operating_margin_pct": _round_pct_decimal(op_inc, rev),
        "fcf_margin_pct": _round_pct_decimal(fcf, rev),
        "capex_to_rev_pct": _round_pct_decimal(capex_abs, rev),
        "da_to_rev_pct": _round_pct_decimal(da, rev),
    }


def compute_upstream_lineage_fields(
    symbol: str,
    *,
    data_dir: Path,
    price_anchor_usd: float | None = None,
) -> dict[str, Any]:
    """Compute exact SHA256 hashes & file metadata for upstream artifacts without reading narrative prose."""
    sym = _validate_symbol(symbol)
    resolved = data_dir.expanduser().resolve()

    earnings_rep = _latest_earnings_report(resolved, sym)
    analyst_rep = _latest_analyst_report(resolved, sym)
    nar_path = resolved / "research" / "narratives" / sym / "latest.json"

    earnings_period: str | None = None
    if earnings_rep is not None:
        parts = earnings_rep.stem.split("_")
        earnings_period = parts[-1] if len(parts) > 1 else earnings_rep.stem

    narrative_date: str | None = None
    narrative_hash: str | None = None
    if nar_path.is_file():
        try:
            nar_meta = json.loads(nar_path.read_text(encoding="utf-8"))
            if isinstance(nar_meta, dict):
                raw_date = str(nar_meta.get("as_of_date") or "").strip()
                narrative_date = raw_date[:10] if raw_date else None
                raw_hash = nar_meta.get("content_sha256")
                narrative_hash = str(raw_hash).strip() if isinstance(raw_hash, str) and raw_hash.strip() else None
        except (OSError, json.JSONDecodeError):
            narrative_date = None
            narrative_hash = None

    return {
        "earnings_report_path": str(earnings_rep) if earnings_rep is not None else None,
        "earnings_period": earnings_period,
        "earnings_hash": _sha256_file(earnings_rep) if earnings_rep is not None else None,
        "analyst_report_path": str(analyst_rep) if analyst_rep is not None else None,
        "analyst_report_id": analyst_rep.stem if analyst_rep is not None else None,
        "analyst_hash": _sha256_file(analyst_rep) if analyst_rep is not None else None,
        "narrative_path": str(nar_path) if nar_path.is_file() else None,
        "narrative_date": narrative_date,
        "narrative_hash": narrative_hash,
        "price_anchor_usd": price_anchor_usd,
    }


def _atomic_write_private_json(target: Path, payload: dict[str, Any]) -> Path:
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        os.chmod(target.parent, 0o700)
    except OSError:
        pass
    tmp_path: str | None = None
    try:
        fd, tmp_name = tempfile.mkstemp(
            dir=str(target.parent),
            prefix=f".{target.name}.",
            suffix=".tmp",
        )
        tmp_path = tmp_name
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=2, allow_nan=False)
            fh.write("\n")
        os.chmod(tmp_path, 0o600)
        os.replace(tmp_path, target)
        try:
            os.chmod(target, 0o600)
        except OSError:
            pass
        return target
    except Exception:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        raise


def _reject_non_finite_json_const(token: str) -> Any:
    raise ValueError(f"Non-finite JSON constant not allowed: {token}")


def _parse_utc_timestamp(raw: Any) -> datetime | None:
    if not isinstance(raw, str):
        return None
    text = raw.strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _try_refresh_local_only_bundle(sym: str, resolved_dir: Path) -> dict[str, Any] | None:
    """Fast local-only hash refresh when a fresh, valid bundle JSON already exists on disk."""
    research_dir = resolved_dir / "research"
    cache_dir = research_dir / "cache"
    if research_dir.is_symlink() or cache_dir.is_symlink():
        return None
    output_path = cache_dir / f"{sym}_bundle.json"
    if output_path.is_symlink() or not output_path.is_file():
        return None
    try:
        if not output_path.resolve().is_relative_to(resolved_dir):
            return None
        raw_text = output_path.read_text(encoding="utf-8")
        existing = json.loads(raw_text, parse_constant=_reject_non_finite_json_const)
    except (OSError, json.JSONDecodeError, ValueError):
        return None
    if not isinstance(existing, dict) or existing.get("schema_version") != "research-bundle/v1":
        return None
    if existing.get("symbol") != sym:
        return None

    omdo_obj = existing.get("omdo_snapshot")
    stage0_obj = existing.get("stage0_reverse_dcf")
    market_obj = existing.get("market_price")
    if not isinstance(omdo_obj, dict) or not isinstance(stage0_obj, dict) or not isinstance(market_obj, dict):
        return None

    gen_dt = _parse_utc_timestamp(existing.get("generated_at_utc"))
    if gen_dt is None:
        return None
    age_seconds = (datetime.now(timezone.utc) - gen_dt).total_seconds()
    if age_seconds < -300 or age_seconds > LOCAL_REFRESH_TTL_SECONDS:
        return None

    omdo_status = omdo_obj.get("status")
    stage0_status = stage0_obj.get("status")
    spot_price = _finite_positive_float(market_obj.get("spot_price_usd"))
    if omdo_status != ProviderStatus.OK.value or stage0_status != ProviderStatus.OK.value or spot_price is None:
        return None

    local_lineage = compute_upstream_lineage_fields(
        sym,
        data_dir=resolved_dir,
        price_anchor_usd=spot_price,
    )
    existing["local_refreshed_at_utc"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    existing["local_artifacts"] = {
        **local_lineage,
        "transcript_path": str(resolved_dir / "earnings" / "transcripts" / sym),
        "evidence_dir": str(resolved_dir / "earnings" / "evidence"),
    }
    _atomic_write_private_json(output_path, existing)
    return {
        "status": "OK",
        "symbol": sym,
        "bundle_path": str(output_path),
        "omdo_status": omdo_status,
        "stage0_status": stage0_status,
        "refreshed_local_only": True,
    }


def build_research_bundle(
    symbol: str,
    *,
    data_dir: Path | None = None,
    provider: DataProvider | None = None,
    fixture_dir: Path | None = None,
    refresh_local_only: bool = False,
) -> dict[str, Any]:
    """Fetch OMDO SEC financials/events + Stage 0 Reverse-DCF + local hashes into cache JSON."""
    sym = _validate_symbol(symbol)
    resolved_dir = (data_dir or DATA_DIR).expanduser().resolve()
    if refresh_local_only:
        fast_result = _try_refresh_local_only_bundle(sym, resolved_dir)
        if fast_result is not None:
            return fast_result

    active_provider = provider or create_data_provider(fixture_dir=fixture_dir)

    ny_today = datetime.now(NY_TZ).date()
    start_date = (ny_today - timedelta(days=365)).isoformat()
    end_date = ny_today.isoformat()

    bars_env = active_provider.get_daily_bars(sym, start_date, end_date)
    spot_price: float | None = None
    latest_bar_date: str | None = None
    latest_bar_quote_time: str | None = None
    if bars_env.ok and bars_env.data:
        persist_daily_bars_cache(resolved_dir, sym, bars_env.data)
        for bar in sorted(bars_env.data, key=lambda b: b.date, reverse=True):
            valid_close = _finite_positive_float(bar.close)
            if valid_close is not None:
                spot_price = valid_close
                latest_bar_date = bar.date
                latest_bar_quote_time = bar.source_timestamp or bar.date
                break

    omdo_status = ProviderStatus.MISSING.value
    omdo_error: str | None = None
    quarters_payload: list[dict[str, Any]] = []
    latest_annual_payload: dict[str, Any] | None = None
    ttm_payload: dict[str, Any] | None = None
    ttm_derived: dict[str, Any] | None = None
    ratios_payload: dict[str, Any] | None = None
    valuation_payload: dict[str, Any] | None = None
    quality_alerts: list[str] = []
    snap_obj: Any = None

    if hasattr(active_provider, "get_company_snapshot"):
        snap_env = active_provider.get_company_snapshot(
            sym,
            share_price=str(spot_price) if spot_price is not None else None,
        )
        omdo_status = snap_env.status.value
        omdo_error = snap_env.error
        if snap_env.ok and snap_env.data is not None:
            snap = snap_env.data
            snap_obj = snap
            ordered_q = sorted(snap.latest_quarters, key=lambda q: q.period_end, reverse=True)[:8]
            quarters_payload = [_serialize_period_record(q) for q in ordered_q]
            if snap.latest_annual is not None:
                latest_annual_payload = _serialize_period_record(snap.latest_annual)
            ttm_payload = snap.ttm.model_dump()
            ttm_derived = _compute_derived_ttm_summary(snap.ttm.values)
            ratios_payload = dict(snap.ratios)
            valuation_payload = snap.valuation.model_dump() if snap.valuation is not None else None
            quality_alerts = list(snap.quality_alerts)
    else:
        fin_env = active_provider.get_sec_canonical_quarter(sym)
        fund_env = active_provider.get_fundamentals(sym)
        omdo_status = fin_env.status.value if fin_env.status != ProviderStatus.OK else fund_env.status.value
        omdo_error = fin_env.error or fund_env.error
        if fund_env.ok and fund_env.data is not None:
            fund_d = fund_env.data.model_dump()
            valuation_payload = {
                "market_cap_usd": _finite_float(fund_d.get("market_cap")),
                "enterprise_value_usd": _finite_float(fund_d.get("enterprise_value")),
                "pe_ttm": _finite_float(fund_d.get("pe_ttm")),
                "ps_ttm": _finite_float(fund_d.get("ps_ttm")),
                "p_fcf_ttm": _finite_float(fund_d.get("p_fcf_ttm")),
                "fcf_yield": _finite_float(fund_d.get("fcf_yield")),
            }
            if spot_price is None:
                spot_price = _finite_positive_float(fund_d.get("price"))
        if fin_env.ok and fin_env.data is not None:
            quarters_payload = [fin_env.data.model_dump()]

    events_status = ProviderStatus.MISSING.value
    events_error: str | None = None
    events_payload: list[dict[str, Any]] = []
    if hasattr(active_provider, "get_company_events_8k"):
        ev_env = active_provider.get_company_events_8k(sym, limit=5)
        events_status = ev_env.status.value
        events_error = ev_env.error
        if ev_env.ok and ev_env.data is not None:
            ordered_ev = sorted(ev_env.data.events, key=lambda e: e.accepted_at_utc, reverse=True)[:5]
            events_payload = [ev.model_dump() for ev in ordered_ev]

    if snap_obj is not None and spot_price is not None and latest_bar_quote_time:
        stage0_result = solve_from_company_snapshot(
            sym,
            snapshot=snap_obj,
            price_usd=spot_price,
            as_of_quote_time=latest_bar_quote_time,
        )
    else:
        stage0_result = solve_from_provider(sym, provider=active_provider)
    stage0_dump = stage0_result.model_dump()
    if spot_price is None:
        spot_price = _finite_positive_float(stage0_result.price_usd)

    local_lineage = compute_upstream_lineage_fields(
        sym,
        data_dir=resolved_dir,
        price_anchor_usd=spot_price,
    )

    bundle_payload: dict[str, Any] = {
        "schema_version": "research-bundle/v1",
        "symbol": sym,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "market_price": {
            "status": bars_env.status.value,
            "error": bars_env.error,
            "spot_price_usd": spot_price,
            "latest_bar_date": latest_bar_date,
        },
        "omdo_snapshot": {
            "status": omdo_status,
            "error": omdo_error,
            "latest_quarters": quarters_payload,
            "latest_annual": latest_annual_payload,
            "ttm": ttm_payload,
            "ttm_derived_decimal": ttm_derived,
            "ratios": ratios_payload,
            "valuation": valuation_payload,
            "quality_alerts": quality_alerts,
        },
        "sec_events_8k": {
            "status": events_status,
            "error": events_error,
            "events": events_payload,
        },
        "stage0_reverse_dcf": stage0_dump,
        "local_artifacts": {
            **local_lineage,
            "transcript_path": str(resolved_dir / "earnings" / "transcripts" / sym),
            "evidence_dir": str(resolved_dir / "earnings" / "evidence"),
        },
    }

    output_path = resolved_dir / "research" / "cache" / f"{sym}_bundle.json"
    _atomic_write_private_json(output_path, bundle_payload)
    return {
        "status": "OK",
        "symbol": sym,
        "bundle_path": str(output_path),
        "omdo_status": omdo_status,
        "stage0_status": stage0_result.status,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("symbol", help="Ticker symbol (e.g. NVDA)")
    parser.add_argument("--data-dir", default=None, help="Override INVERSION_DATA_DIR")
    parser.add_argument("--fixture-dir", default=None, help="Optional offline FixtureProvider directory")
    parser.add_argument(
        "--refresh-local-only",
        action="store_true",
        help="Recompute only local artifact lineage/SHA256 hashes when a complete bundle cache already exists",
    )
    args = parser.parse_args(argv)

    target_dir = Path(args.data_dir).expanduser().resolve() if args.data_dir else DATA_DIR
    fixture = Path(args.fixture_dir).expanduser().resolve() if args.fixture_dir else None

    result = build_research_bundle(
        args.symbol,
        data_dir=target_dir,
        fixture_dir=fixture,
        refresh_local_only=bool(args.refresh_local_only),
    )
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
