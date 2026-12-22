"""Validation and exact-money helpers for options advisor inputs."""
from __future__ import annotations

from decimal import Decimal, InvalidOperation
import re
from typing import Any

SYMBOL = re.compile(r"^[A-Z][A-Z0-9.\-]{0,31}$")

class InputError(ValueError):
    pass

def decimal(value: Any, name: str) -> Decimal:
    if isinstance(value, bool) or value is None:
        raise InputError(f"{name} is required")
    try:
        result = Decimal(str(value))
    except (InvalidOperation, ValueError):
        raise InputError(f"{name} must be a finite decimal") from None
    if not result.is_finite():
        raise InputError(f"{name} must be a finite decimal")
    return result

def money(value: Decimal) -> str:
    return str(value.quantize(Decimal("0.01")))

def normalized_context(raw: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise InputError("context must be an object")
    result = dict(raw)
    symbol = str(result.get("symbol", "")).strip().upper()
    if not SYMBOL.fullmatch(symbol):
        raise InputError("symbol must be a valid US ticker")
    result["symbol"] = symbol
    if result.get("intent", "auto") not in {"auto", "income", "protect", "leap"}:
        raise InputError("intent must be auto, income, protect, or leap")
    result.setdefault("intent", "auto")
    if not isinstance(result.get("conviction_approved"), bool):
        raise InputError("conviction_approved must be explicitly true or false")
    shares = result.get("shares")
    if isinstance(shares, bool) or not isinstance(shares, (int, Decimal, float)):
        raise InputError("shares must be a non-negative integer")
    try:
        shares_dec = Decimal(str(shares))
        if not shares_dec.is_finite() or shares_dec < 0 or shares_dec != shares_dec.to_integral_value():
            raise InputError("shares must be a non-negative integer")
    except InputError:
        raise
    except Exception as exc:
        raise InputError("shares must be a non-negative integer") from exc
    if result.get("position_state") not in {"normal", "heavy", "unknown"}:
        raise InputError("position_state must be normal, heavy, or unknown")
    if not isinstance(result.get("allow_add_risk"), bool):
        raise InputError("allow_add_risk must be explicitly true or false")
    if result.get("has_open_options") is not None and not isinstance(result.get("has_open_options"), bool):
        raise InputError("has_open_options must be true, false, or null")
    max_loss_val = result.get("max_new_loss_usd")
    if max_loss_val is not None:
        result["max_new_loss_usd"] = decimal(max_loss_val, "max_new_loss_usd")
        if result["max_new_loss_usd"] <= 0: raise InputError("max_new_loss_usd must be positive")
    elif result.get("intent") == "protect" or (isinstance(shares, (int, Decimal, float)) and Decimal(str(shares)) > 0 and result.get("position_state") == "heavy"):
        result["max_new_loss_usd"] = None
    else:
        result["max_new_loss_usd"] = decimal(max_loss_val, "max_new_loss_usd")
    costs = dict(result.get("costs") or {})
    if "fee_per_contract_per_side_usd" in costs and costs["fee_per_contract_per_side_usd"] is not None:
        costs["fee_per_contract_per_side_usd"] = decimal(costs["fee_per_contract_per_side_usd"], "fee_per_contract_per_side_usd")
        if costs["fee_per_contract_per_side_usd"] < 0: raise InputError("fee_per_contract_per_side_usd must be non-negative")
    result["costs"] = costs
    hedge = dict(result.get("hedge") or {})
    for key in ("coverage_fraction", "deductible_fraction", "max_premium_usd"):
        if key in hedge: hedge[key] = decimal(hedge[key], key)
    if hedge:
        if not (Decimal("0") < hedge.get("coverage_fraction", Decimal("0")) <= Decimal("1")): raise InputError("coverage_fraction must be in (0, 1]")
        if not (Decimal("0") <= hedge.get("deductible_fraction", Decimal("1")) < Decimal("1")): raise InputError("deductible_fraction must be in [0, 1)")
        if hedge.get("max_premium_usd", Decimal("0")) <= 0: raise InputError("max_premium_usd must be positive")
        if isinstance(hedge.get("horizon_days"), bool) or not isinstance(hedge.get("horizon_days"), int) or hedge["horizon_days"] <= 0: raise InputError("horizon_days must be positive")
    result["hedge"] = hedge
    leap = dict(result.get("leap") or {"target_dte": 540, "max_time_value_fraction": "0.15"})
    if leap:
        leap.setdefault("target_dte", 540); leap.setdefault("max_time_value_fraction", "0.15")
        if isinstance(leap.get("target_dte"), bool) or not isinstance(leap.get("target_dte"), int) or leap["target_dte"] <= 0: raise InputError("target_dte must be positive")
        leap["max_time_value_fraction"] = decimal(leap.get("max_time_value_fraction"), "max_time_value_fraction")
        if leap["max_time_value_fraction"] < 0: raise InputError("max_time_value_fraction must be non-negative")
    result["leap"] = leap
    result["events"] = dict(result.get("events") or {})
    return result
