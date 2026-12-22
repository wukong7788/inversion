"""Batch execution and summary reporting for Options Advisor v2.

Adheres to:
- Single shared IB snapshot per batch run with bounded timeout and guaranteed disconnect
- Reuse quote clients across symbols
- Local daily first via DataProvider; no local ETL warehouse or database
- Strict per-symbol failure isolation
- Missing risk authorization produces complete WATCH output, not empty batch
- No independent allocation of one global budget across multiple candidates
- Distinct DEMO / SNAPSHOT / LIVE modes
- Privacy: masked account IDs in all reports
"""

from __future__ import annotations

import json
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from data.ib_snapshot import fetch_account_snapshot, mask_account_id, merge_ib_context
from data.option_config import OptionConfigError, get_option_config_path, load_option_config
from .batch_report import (
    REPORT_SCHEMA_VERSION,
    assess_protection,
    build_batch_summary_data,
    classify_symbol_result,
    generate_summary_markdown,
)
from .batch_scanner import (
    acquire_ib_snapshot_and_summary,
    create_batch_run_dir,
    filter_enabled_symbols,
    process_single_symbol,
)
from .data import live_snapshot, load_fixture, local_daily
from .engine import RULES_VERSION, analyze_snapshot
from .models import InputError
from .report import _json, _text, markdown

__all__ = [
    "REPORT_SCHEMA_VERSION",
    "RULES_VERSION",
    "InputError",
    "OptionConfigError",
    "_data_root",
    "analyze_snapshot",
    "assess_protection",
    "classify_symbol_result",
    "fetch_account_snapshot",
    "generate_summary_markdown",
    "get_option_config_path",
    "live_snapshot",
    "load_fixture",
    "load_option_config",
    "local_daily",
    "mask_account_id",
    "merge_ib_context",
    "run_batch_scan",
]


def _data_root(value: str | Path | None) -> Path:
    if value:
        p = Path(value).expanduser()
        return p if p.is_absolute() else p.resolve()
    from src.core.config import DATA_DIR

    return DATA_DIR


def run_batch_scan(
    config_path: str | Path | None = None,
    symbols_filter: list[str] | None = None,
    limit: int | None = None,
    offline: bool = False,
    fixture_path: str | Path | None = None,
    props_path: str | None = None,
    data_dir: str | Path | None = None,
    account_override: str | None = None,
    no_ib: bool = False,
    now_dt: datetime | None = None,
) -> tuple[dict[str, Any], Path, Path]:
    """Execute batch scan across configured options symbols and persist structured reports."""
    batch_started = time.monotonic()
    root_data_dir = _data_root(data_dir)
    cfg = load_option_config(config_path)

    analysis_dt = now_dt or datetime.now(timezone.utc)
    analysis_at = analysis_dt.isoformat().replace("+00:00", "Z")
    fetched_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    symbols_config = cfg.get("symbols", [])
    user_risk_policy = cfg.get("user_risk_policy", {})
    historical_clues = cfg.get("historical_clues", [])
    account_cfg = cfg.get("account", {}) or {}

    # 1. Filter enabled symbols
    enabled_items = filter_enabled_symbols(symbols_config, symbols_filter, limit)

    # 2. Acquire shared IB snapshot (exactly once for whole batch)
    stats = {
        "local_daily_hits": 0,
        "remote_daily_fetches": 0,
        "ib_connections": 0,
        "provider_calls": 0,
    }
    selected_account = account_override or account_cfg.get("account_id")
    account_env = account_cfg.get("environment", "paper")

    ib_snapshot, account_summary, ib_timings = acquire_ib_snapshot_and_summary(
        offline=offline,
        no_ib=no_ib,
        account_env=account_env,
        selected_account=selected_account,
        fetched_at=fetched_at,
        stats=stats,
        fetch_account_snapshot_fn=fetch_account_snapshot,
        mask_account_id_fn=mask_account_id,
    )

    # 3. Create unique run directory for this batch
    run_dir, run_id = create_batch_run_dir(root_data_dir)

    # 4. Process each enabled symbol with failure isolation
    data_mode = "DEMO" if offline else "SNAPSHOT"

    # Option chain acquisition in live mode is delegated to Moomoo CLI / IBKR MCP via Agent Alpha.
    resolved_props_path = props_path
    tiger_client = None
    tiger_market = "US"

    symbol_results = [
        process_single_symbol(
            sym_item=sym_item,
            user_risk_policy=user_risk_policy,
            account_summary=account_summary,
            ib_snapshot=ib_snapshot,
            historical_clues=historical_clues,
            root_data_dir=root_data_dir,
            run_dir=run_dir,
            analysis_dt=analysis_dt,
            analysis_at=analysis_at,
            fetched_at=fetched_at,
            offline=offline,
            data_mode=data_mode,
            fixture_path=fixture_path,
            resolved_props_path=resolved_props_path,
            tiger_client=tiger_client,
            tiger_market=tiger_market,
            stats=stats,
            merge_ib_context_fn=merge_ib_context,
            local_daily_fn=local_daily,
            load_fixture_fn=load_fixture,
            live_snapshot_fn=live_snapshot,
            analyze_snapshot_fn=analyze_snapshot,
            json_encode_fn=_json,
            text_escape_fn=_text,
            markdown_fn=markdown,
        )
        for sym_item in enabled_items
    ]

    total_batch_seconds = round(time.monotonic() - batch_started, 6)

    # 5. Compute summary metrics and persist reports
    summary_data = build_batch_summary_data(
        data_mode=data_mode,
        run_id=run_id,
        analysis_at=analysis_at,
        fetched_at=fetched_at,
        total_elapsed_seconds=total_batch_seconds,
        account_summary=account_summary,
        symbol_results=symbol_results,
        historical_clues=historical_clues,
        stats=stats,
        ib_timings=ib_timings,
        classify_fn=classify_symbol_result,
        assess_protection_fn=assess_protection,
    )

    summary_json_path = run_dir / "summary.json"
    summary_md_path = run_dir / "summary.md"

    summary_json_path.write_text(
        json.dumps(_json(summary_data), indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    summary_md_path.write_text(generate_summary_markdown(summary_data), encoding="utf-8")

    return summary_data, summary_json_path, summary_md_path
