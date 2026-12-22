"""Shared option-symbol selection from the project configuration."""

from __future__ import annotations

import json
import os
import re
import uuid
from datetime import datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from src.core.config import OPTION_CONFIG_PATH, get_option_config_path

SYMBOL_REGEX = re.compile(r"^[A-Z][A-Z0-9.\-]{0,31}$")


class OptionConfigError(ValueError):
    """Raised when option_config.json fails schema validation or resolution."""
    pass


def _extract_symbol_option(entry: Any) -> tuple[str | None, str | None]:
    if isinstance(entry, str):
        symbol = entry.strip().upper()
        return (symbol if symbol else None, None)
    if isinstance(entry, dict):
        symbol = str(entry.get("symbol", "")).strip().upper()
        option_val = entry.get("option")
        option_flag = str(option_val).strip().lower() if option_val is not None else None
        return (symbol if symbol else None, option_flag)
    return (None, None)


def load_option_symbols(config_path: Path | None = None) -> list[str]:
    """Return the configured option whitelist from option_config.json or a custom config."""
    path = config_path or OPTION_CONFIG_PATH
    if not path.exists():
        return []

    with path.open("r", encoding="utf-8") as handle:
        config = json.load(handle)

    if isinstance(config, dict) and isinstance(config.get("symbols"), list):
        return sorted(
            {
                str(item.get("symbol", "")).strip().upper()
                for item in config["symbols"]
                if isinstance(item, dict) and item.get("enabled", True) and str(item.get("symbol", "")).strip()
            }
        )

    option_symbols = config.get("option_symbols") if isinstance(config, dict) else None
    if isinstance(option_symbols, list):
        return sorted({str(symbol).strip().upper() for symbol in option_symbols if str(symbol).strip()})

    raw_symbols: set[str] = set()
    disabled_symbols: set[str] = set()
    stocks = config.get("stocks", {}) if isinstance(config, dict) else {}
    if isinstance(stocks, dict):
        for stock_list in stocks.values():
            if not isinstance(stock_list, list):
                continue
            for entry in stock_list:
                symbol, option_flag = _extract_symbol_option(entry)
                if not symbol:
                    continue
                raw_symbols.add(symbol)
                if option_flag == "no":
                    disabled_symbols.add(symbol)
    return sorted(raw_symbols - disabled_symbols)


def _is_strict_bool(val: Any) -> bool:
    return isinstance(val, bool)


def _is_decimal_str(val: Any) -> bool:
    if not isinstance(val, str):
        return False
    try:
        d = Decimal(val.strip())
        return d.is_finite()
    except (InvalidOperation, ValueError):
        return False


def validate_option_config(raw: Any) -> dict[str, Any]:
    """Strictly validate option_config.json structure, types, and values.

    Raises OptionConfigError with field-path information on failure.
    Preserves symbol ordering and returns the validated dict.
    """
    if not isinstance(raw, dict):
        raise OptionConfigError("root: configuration must be a JSON object")

    schema_version = raw.get("schema_version")
    if schema_version != "v2":
        raise OptionConfigError(f"schema_version: unsupported version '{schema_version}', expected 'v2'")

    updated_at = raw.get("updated_at")
    if not isinstance(updated_at, str) or not updated_at.strip():
        raise OptionConfigError("updated_at: must be a non-empty ISO timestamp string")
    try:
        datetime.fromisoformat(updated_at.replace("Z", "+00:00"))
    except Exception as exc:
        raise OptionConfigError(f"updated_at: '{updated_at}' is not a valid ISO timestamp ({exc})") from exc

    source = raw.get("source")
    if not isinstance(source, str) or not source.strip():
        raise OptionConfigError("source: must be a non-empty string")

    symbols = raw.get("symbols")
    if not isinstance(symbols, list):
        raise OptionConfigError("symbols: must be a list")
    if len(symbols) == 0:
        raise OptionConfigError("symbols: must not be empty")

    seen_symbols: set[str] = set()
    for i, item in enumerate(symbols):
        if not isinstance(item, dict):
            raise OptionConfigError(f"symbols[{i}]: must be a JSON object")

        symbol = item.get("symbol")
        if not isinstance(symbol, str):
            raise OptionConfigError(f"symbols[{i}].symbol: must be a string")
        if not SYMBOL_REGEX.fullmatch(symbol):
            raise OptionConfigError(f"symbols[{i}].symbol: '{symbol}' is not a valid US ticker (must be uppercase, no whitespace)")
        if symbol in seen_symbols:
            raise OptionConfigError(f"symbols[{i}].symbol: duplicate symbol '{symbol}'")
        seen_symbols.add(symbol)

        group = item.get("group")
        if not isinstance(group, str) or not group.strip():
            raise OptionConfigError(f"symbols[{i}].group: must be a non-empty string")

        enabled = item.get("enabled")
        if not _is_strict_bool(enabled):
            raise OptionConfigError(f"symbols[{i}].enabled: must be a boolean (true or false)")

        context = item.get("context")
        if context is not None:
            if not isinstance(context, dict):
                raise OptionConfigError(f"symbols[{i}].context: must be a JSON object")

            intent = context.get("intent")
            if intent is not None and intent not in ("auto", "income", "protect", "leap"):
                raise OptionConfigError(f"symbols[{i}].context.intent: invalid intent '{intent}'")

            conviction = context.get("conviction_approved")
            if conviction is not None and not _is_strict_bool(conviction):
                raise OptionConfigError(f"symbols[{i}].context.conviction_approved: must be a boolean")

            allow_risk = context.get("allow_add_risk")
            if allow_risk is not None and not _is_strict_bool(allow_risk):
                raise OptionConfigError(f"symbols[{i}].context.allow_add_risk: must be a boolean")

            has_open_options = context.get("has_open_options")
            if has_open_options is not None and not _is_strict_bool(has_open_options):
                raise OptionConfigError(f"symbols[{i}].context.has_open_options: must be a boolean or null")

            shares = context.get("shares")
            if shares is not None and (_is_strict_bool(shares) or not isinstance(shares, int) or shares < 0):
                raise OptionConfigError(f"symbols[{i}].context.shares: must be a non-negative integer or null")

            pos_state = context.get("position_state")
            if pos_state is not None and pos_state not in ("normal", "heavy", "unknown"):
                raise OptionConfigError(f"symbols[{i}].context.position_state: invalid position_state '{pos_state}'")

            max_new_loss = context.get("max_new_loss_usd")
            if max_new_loss is not None:
                if not _is_decimal_str(max_new_loss):
                    raise OptionConfigError(f"symbols[{i}].context.max_new_loss_usd: must be a decimal string or null")
                if Decimal(max_new_loss) <= 0:
                    raise OptionConfigError(f"symbols[{i}].context.max_new_loss_usd: must be positive")

            costs = context.get("costs")
            if costs is not None:
                if not isinstance(costs, dict):
                    raise OptionConfigError(f"symbols[{i}].context.costs: must be an object")
                fee = costs.get("fee_per_contract_per_side_usd")
                if fee is not None:
                    if not _is_decimal_str(fee):
                        raise OptionConfigError(f"symbols[{i}].context.costs.fee_per_contract_per_side_usd: must be a decimal string or null")
                    if Decimal(fee) < 0:
                        raise OptionConfigError(f"symbols[{i}].context.costs.fee_per_contract_per_side_usd: must be non-negative")

    if "user_risk_policy" in raw:
        policy = raw["user_risk_policy"]
        if not isinstance(policy, dict):
            raise OptionConfigError("user_risk_policy: must be a JSON object")
        allow_risk = policy.get("allow_add_risk")
        if allow_risk is not None and not _is_strict_bool(allow_risk):
            raise OptionConfigError("user_risk_policy.allow_add_risk: must be a boolean")
        for key in ("max_new_loss_usd", "max_portfolio_loss_usd", "risk_budget_nav_fraction"):
            val = policy.get(key)
            if val is not None:
                if not _is_decimal_str(val):
                    raise OptionConfigError(f"user_risk_policy.{key}: must be a decimal string or null")
                if Decimal(val) <= 0:
                    raise OptionConfigError(f"user_risk_policy.{key}: must be positive")
        pos_default = policy.get("position_state_default")
        if pos_default is not None and pos_default not in ("normal", "heavy", "unknown"):
            raise OptionConfigError(f"user_risk_policy.position_state_default: invalid '{pos_default}'")
        costs = policy.get("costs")
        if costs is not None:
            if not isinstance(costs, dict):
                raise OptionConfigError("user_risk_policy.costs: must be an object")
            fee = costs.get("fee_per_contract_per_side_usd")
            if fee is not None:
                if not _is_decimal_str(fee):
                    raise OptionConfigError("user_risk_policy.costs.fee_per_contract_per_side_usd: must be a decimal string or null")
                if Decimal(fee) < 0:
                    raise OptionConfigError("user_risk_policy.costs.fee_per_contract_per_side_usd: must be non-negative")

    if "historical_clues" in raw:
        clues = raw["historical_clues"]
        if not isinstance(clues, list):
            raise OptionConfigError("historical_clues: must be a list")
        for i, clue in enumerate(clues):
            if not isinstance(clue, dict):
                raise OptionConfigError(f"historical_clues[{i}]: must be an object")
            sym = clue.get("symbol")
            if not isinstance(sym, str) or not SYMBOL_REGEX.fullmatch(sym):
                raise OptionConfigError(f"historical_clues[{i}].symbol: '{sym}' is not a valid US ticker (must be uppercase, no whitespace)")
            shares = clue.get("shares")
            if shares is not None and (_is_strict_bool(shares) or not isinstance(shares, int) or shares < 0):
                raise OptionConfigError(f"historical_clues[{i}].shares: must be a non-negative integer")
            cost = clue.get("cost_per_share_usd")
            if cost is not None and not _is_decimal_str(cost):
                raise OptionConfigError(f"historical_clues[{i}].cost_per_share_usd: must be a decimal string or null")
            source_c = clue.get("source")
            if source_c is not None and not isinstance(source_c, str):
                raise OptionConfigError(f"historical_clues[{i}].source: must be a string")
            as_of = clue.get("as_of")
            if as_of is not None and not isinstance(as_of, str):
                raise OptionConfigError(f"historical_clues[{i}].as_of: must be a string or null")
            verified = clue.get("verified")
            if verified is not None and not _is_strict_bool(verified):
                raise OptionConfigError(f"historical_clues[{i}].verified: must be a boolean")

    if "research_preferences" in raw and not isinstance(raw["research_preferences"], dict):
        raise OptionConfigError("research_preferences: must be an object")

    if "broker_resources" in raw and not isinstance(raw["broker_resources"], dict):
        raise OptionConfigError("broker_resources: must be an object")

    if "account" in raw and raw["account"] is not None:
        account = raw["account"]
        if not isinstance(account, dict):
            raise OptionConfigError("account: must be an object or null")
        broker = account.get("broker")
        if broker is not None and (not isinstance(broker, str) or not broker.strip()):
            raise OptionConfigError("account.broker: must be a non-empty string or null")
        acc_id = account.get("account_id")
        if acc_id is not None and (not isinstance(acc_id, str) or not acc_id.strip()):
            raise OptionConfigError("account.account_id: must be a non-empty string or null")
        env = account.get("environment")
        if env is not None and env not in ("paper", "live"):
            raise OptionConfigError(f"account.environment: invalid '{env}' (expected 'paper' or 'live')")

    return raw



DEFAULT_OPTION_CONFIG: dict[str, Any] = {
    "schema_version": "v2",
    "updated_at": "2026-09-14T00:00:00Z",
    "source": "Default Inversion option research configuration",
    "account": {
        "broker": "IBKR",
        "account_id": None,
        "environment": "paper",
    },
    "user_risk_policy": {
        "allow_add_risk": False,
        "max_new_loss_usd": None,
        "max_portfolio_loss_usd": None,
        "risk_budget_nav_fraction": None,
        "position_state_default": "normal",
        "target_concentration": None,
    },
    "research_preferences": {
        "strategy_priorities": [
            "income_risk_compensated_premium",
            "leap_long_term_asymmetric",
        ],
        "income_search_preference": {
            "dte_range": [20, 60],
            "short_delta_abs_range": ["0.10", "0.30"],
            "note": "Search preference only; does not override frozen v2 strategy thresholds.",
        },
        "leap_search_preference": {
            "dte_range": [180, 720],
            "target_dte": 540,
            "max_time_value_fraction": "0.15",
        },
    },
    "broker_resources": {
        "notes": "Quote access only; optional broker connectors remain read-only outside approved Agent Alpha order staging.",
        "collaborative_rules_reference": "AGENTS.md",
    },
    "historical_clues": [],
    "symbols": [
        {"symbol": "AAPL", "group": "Mag 7", "enabled": True},
        {"symbol": "MSFT", "group": "Mag 7", "enabled": True},
        {"symbol": "NVDA", "group": "Mag 7", "enabled": True},
        {"symbol": "GOOGL", "group": "Mag 7", "enabled": True},
        {"symbol": "AMZN", "group": "Mag 7", "enabled": True},
        {"symbol": "META", "group": "Mag 7", "enabled": True},
        {"symbol": "TSLA", "group": "Mag 7", "enabled": True},
        {"symbol": "TSM", "group": "Semiconductors", "enabled": True},
        {"symbol": "AMD", "group": "Semiconductors", "enabled": True},
        {"symbol": "AVGO", "group": "Semiconductors", "enabled": True},
        {"symbol": "SMH", "group": "ETF", "enabled": True},
        {"symbol": "SPY", "group": "ETF", "enabled": True},
        {"symbol": "QQQ", "group": "ETF", "enabled": True},
        {"symbol": "IWM", "group": "ETF", "enabled": True},
        {"symbol": "TLT", "group": "ETF", "enabled": True},
        {"symbol": "GLD", "group": "ETF", "enabled": True},
    ],
}


def init_option_config(
    config_path: str | Path | None = None,
    config_data: dict[str, Any] | None = None,
) -> Path:
    """Idempotently initialize option_config.json with atomic writes.

    Unconditionally refuses to overwrite existing configuration files.
    """
    target_path = get_option_config_path(config_path)
    if target_path.exists():
        raise FileExistsError(
            f"option_config.json already exists at {target_path}. Refusing to overwrite existing configuration."
        )

    target_path.parent.mkdir(parents=True, exist_ok=True)
    payload = config_data if config_data is not None else DEFAULT_OPTION_CONFIG
    validate_option_config(payload)

    # Atomic write to temporary file in the same directory, then rename
    temp_path = target_path.parent / f".{target_path.name}.tmp.{uuid.uuid4().hex[:8]}"
    try:
        with open(temp_path, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2, ensure_ascii=False)
            f.write("\n")
        os.replace(temp_path, target_path)
    finally:
        if temp_path.exists():
            try:
                temp_path.unlink()
            except OSError:
                pass
    return target_path


def load_option_config(config_path: str | Path | None = None) -> dict[str, Any]:
    """Load and strictly validate option_config.json.

    Precedence:
    1. Explicit custom config_path
    2. INVERSION_OPTION_CONFIG_PATH
    3. PROJECT_ROOT / "option_config.json"
    """
    target_path = get_option_config_path(config_path)
    if not target_path.exists():
        raise OptionConfigError(
            f"Option configuration file not found at {target_path}. "
            f"Run initialization or specify a valid --config path."
        )
    try:
        with open(target_path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except json.JSONDecodeError as exc:
        raise OptionConfigError(f"Failed to parse JSON from {target_path}: {exc}") from exc
    except OSError as exc:
        raise OptionConfigError(f"Cannot read {target_path}: {exc}") from exc
    return validate_option_config(data)
