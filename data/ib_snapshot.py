"""IBKR read-only snapshot adapter — short-lived connection for account + positions.

Usage:
  ./.venv/bin/python data/ib_snapshot.py status --env paper --host 127.0.0.1 --port 4002 --client-id 111
  ./.venv/bin/python data/ib_snapshot.py snapshot --env paper --host 127.0.0.1 --port 4002 --client-id 111

stdout  → JSON result
stderr  → diagnostics
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import re
import sys
from contextlib import redirect_stdout
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from io import StringIO
from typing import Any


class IBConnectionError(RuntimeError):
    """Raised when an IBKR connection or communication fails."""
    pass

DEFAULT_PAPER_PORT = 4002
DEFAULT_LIVE_PORT = 4001
DEFAULT_PAPER_CLIENT_ID = 111
DEFAULT_LIVE_CLIENT_ID = 11
DEFAULT_HOST = "127.0.0.1"
DEFAULT_TIMEOUT = 10

_IB_ACCOUNT_ID_PATTERN = re.compile(r"\b(?:DU|U)\d{4,}\b")
_IB_LOGGER_NAMES = ("ib_async.ib", "ib_async.wrapper")


def _redact_account_ids(text: str) -> str:
    """Mask account-like identifiers from broker diagnostics before logging."""
    return _IB_ACCOUNT_ID_PATTERN.sub(lambda match: mask_account_id(match.group(0)), text)


class _IBLogRedactionFilter(logging.Filter):
    """Redact broker messages before the ib_async logger propagates them."""

    def filter(self, record: logging.LogRecord) -> bool:
        message = record.getMessage()
        redacted = _redact_account_ids(message)
        if redacted != message:
            record.msg = redacted
            record.args = ()
        return True


def _configure_ib_log_redaction() -> None:
    for logger_name in _IB_LOGGER_NAMES:
        logger = logging.getLogger(logger_name)
        if not any(isinstance(item, _IBLogRedactionFilter) for item in logger.filters):
            logger.addFilter(_IBLogRedactionFilter())


def _make_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="IBKR read-only snapshot adapter")
    sub = p.add_subparsers(dest="command", required=True)

    for cmd in ("status", "snapshot"):
        sp = sub.add_parser(cmd)
        sp.add_argument("--env", choices=("paper", "live"), default="paper")
        sp.add_argument("--host", default=DEFAULT_HOST)
        sp.add_argument("--port", type=int)
        sp.add_argument("--client-id", type=int)
        sp.add_argument("--account", default=None)
        sp.add_argument("--account-allowlist", default=None, help="comma-separated")
        sp.add_argument("--timeout", type=float, default=DEFAULT_TIMEOUT)

    return p


def _resolve_port(env: str, port_arg: int | None) -> int:
    if port_arg is not None:
        return port_arg
    return DEFAULT_PAPER_PORT if env == "paper" else DEFAULT_LIVE_PORT


def _resolve_client_id(env: str, cid_arg: int | None) -> int:
    if cid_arg is not None:
        return cid_arg
    return DEFAULT_PAPER_CLIENT_ID if env == "paper" else DEFAULT_LIVE_CLIENT_ID


def _parse_allowlist(raw: str | None) -> tuple[str, ...]:
    if not raw:
        return ()
    return tuple(a.strip() for a in raw.split(",") if a.strip())


def _die(message: str) -> None:
    result = {"ok": False, "error": message}
    json.dump(result, sys.stdout)
    sys.stdout.write("\n")
    sys.exit(1)


def _log_stderr(message: str) -> None:
    print(f"[ib_snapshot] {message}", file=sys.stderr)


def _safe_str(value: Any) -> str:
    """Convert IB value to string, returning '' for None."""
    if value is None:
        return ""
    return str(value)


def _safe_opt_str(value: Any) -> str:
    """Convert IB value to string, returning '' for None (use for optional fields)."""
    if value is None:
        return ""
    return str(value)


def _import_ib_async():
    try:
        import ib_async

        return ib_async
    except ImportError as exc:
        raise IBConnectionError("ib_async is not installed. Run: uv sync") from exc


def _connect(ib_async, host, port, client_id, timeout) -> Any:
    _configure_ib_log_redaction()
    ib = ib_async.IB()
    ib.RaiseRequestErrors = False
    try:
        ib.RequestTimeout = float(timeout)
    except Exception:
        pass
    try:
        ib.setTimeout(float(timeout))
    except Exception:
        pass

    # Register error listener before connect to capture connection errors
    error_codes: list[int] = []
    ib.errorEvent += lambda _req_id, code, _msg, _contract, codes=error_codes: codes.append(code)

    try:
        ib.connect(host, port, clientId=client_id, timeout=timeout)
    except Exception as exc:
        try:
            ib.disconnect()
        except Exception:
            pass
        last_code = error_codes[-1] if error_codes else 0
        if last_code == 326:
            raise IBConnectionError(f"clientId {client_id} already in use at {host}:{port}") from exc
        if last_code:
            raise IBConnectionError(
                f"Connection failed at {host}:{port} — IB error code {last_code}: {exc}"
            ) from exc
        raise IBConnectionError(f"Connection refused at {host}:{port} — {exc}") from exc

    # Check for post-connect errors
    if error_codes:
        _log_stderr(f"Connection established; IB codes during connect: {error_codes}")

    return ib


def _build_connection(ib, env, host, port, client_id, account_id=None) -> dict:
    masked = mask_account_id(account_id) if account_id else None
    return {
        "env": env,
        "host": host,
        "port": port,
        "clientId": client_id,
        "accountId": masked,
        "maskedAccountId": masked or "UNKNOWN",
        "connected": ib.isConnected() if hasattr(ib, "isConnected") else False,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


def mask_account_id(account_id: str | None) -> str:
    """Mask IB account ID for safe privacy display in reports (e.g. U1***567)."""
    if not account_id:
        return "UNKNOWN"
    s = str(account_id).strip()
    if "***" in s:
        return s
    if len(s) <= 4:
        return "****"
    if len(s) <= 6:
        return f"{s[:1]}***{s[-2:]}"
    return f"{s[:2]}***{s[-3:]}"


def _resolve_account(ib: Any, allowlist: tuple[str, ...] | list[str] | set[str] | None, explicit_account: str | None = None) -> str:
    accounts = ib.managedAccounts()
    if not accounts:
        raise RuntimeError("No managed accounts found. Ensure IB Gateway/TWS is logged in.")
    if explicit_account:
        matched = [a for a in accounts if a == explicit_account or mask_account_id(a) == explicit_account]
        if not matched:
            masked_accounts = [mask_account_id(a) for a in accounts]
            raise RuntimeError(
                f"Account {mask_account_id(explicit_account)} not found in managed accounts: {', '.join(masked_accounts)}"
            )
        if len(matched) > 1:
            masked_matched = [mask_account_id(a) for a in matched]
            raise RuntimeError(
                f"Ambiguous account selection {mask_account_id(explicit_account)} matches multiple accounts: {', '.join(masked_matched)}"
            )
        account = matched[0]
    else:
        if len(accounts) > 1:
            masked_accounts = [mask_account_id(a) for a in accounts]
            raise RuntimeError(
                f"Multiple managed accounts found ({', '.join(masked_accounts)}). "
                f"Explicit account selection is required; refusing to select first or aggregate."
            )
        account = accounts[0]

    parsed_allow = allowlist if isinstance(allowlist, (tuple, list, set)) else _parse_allowlist(allowlist)
    if parsed_allow:
        allowed = any(a == account or a == mask_account_id(account) for a in parsed_allow)
        if not allowed:
            masked_allow = [mask_account_id(a) for a in parsed_allow]
            raise RuntimeError(
                f"Account {mask_account_id(account)} is not in the configured allowlist "
                f"({', '.join(masked_allow)}). Update IBKR settings."
            )
    return account


def _fetch_account_summary(ib: Any, account: str) -> dict[str, Any]:
    _log_stderr(f"Fetching account summary for {mask_account_id(account)}...")
    summary = ib.accountSummary(account)
    raw_tags: dict[str, list[tuple[str, str]]] = {}
    all_currencies: set[str] = set()
    by_currency: dict[str, dict[str, str]] = {}

    for item in summary:
        tag = getattr(item, "tag", "")
        val = str(getattr(item, "value", "")).strip() if getattr(item, "value", None) is not None else ""
        curr = str(getattr(item, "currency", "")).strip() if getattr(item, "currency", None) else ""
        if val != "" and tag:
            if tag not in raw_tags:
                raw_tags[tag] = []
            raw_tags[tag].append((curr, val))
            if curr and curr != "BASE":
                all_currencies.add(curr)
                if curr not in by_currency:
                    by_currency[curr] = {}
                by_currency[curr][tag] = val

    # Base currency determination
    base_currency = "USD"
    if "Currency" in raw_tags and raw_tags["Currency"]:
        base_currency = raw_tags["Currency"][0][1]
    elif "NetLiquidation" in raw_tags:
        for c, _ in raw_tags["NetLiquidation"]:
            if c and c != "BASE":
                base_currency = c
                break

    warnings: list[str] = []
    if len(all_currencies) > 1:
        warnings.append(
            f"MULTI_CURRENCY_DETECTED: Account contains multiple currencies ({', '.join(sorted(all_currencies))}). "
            f"Values cannot be aggregated without verified FX rates."
        )

    def _val(tag: str) -> str | None:
        entries = raw_tags.get(tag, [])
        if not entries:
            return None
        # Preference: 1) BASE, 2) base_currency, 3) empty currency
        chosen_val: str | None = None
        for curr, val in entries:
            if curr == "BASE":
                chosen_val = val
                break
            elif curr == base_currency:
                chosen_val = val
                break
            elif not curr and chosen_val is None:
                chosen_val = val

        if chosen_val is None:
            # Tag exists only in foreign currencies (e.g. EUR in USD account)
            foreign_currs = [c for c, _ in entries if c]
            warnings.append(
                f"CURRENCY_MISMATCH: {tag} only present in foreign currency ({', '.join(foreign_currs)}), omitted from base {base_currency} summary."
            )
            return None

        if chosen_val.lower() in ("none", "nan"):
            return None
        try:
            d = Decimal(chosen_val)
            if not d.is_finite():
                return None
            return str(d)
        except (InvalidOperation, ValueError):
            return chosen_val

    net_liq = _val("NetLiquidation")
    total_cash = _val("TotalCashValue")
    avail_funds = _val("AvailableFunds")
    excess_liq = _val("ExcessLiquidity")
    init_margin = _val("InitMarginReq")
    maint_margin = _val("MaintMarginReq")
    buying_pow = _val("BuyingPower")
    gross_pos = _val("GrossPositionValue")

    result = {
        "net_liquidation": net_liq,
        "total_cash_value": total_cash,
        "available_funds": avail_funds,
        "excess_liquidity": excess_liq,
        "init_margin_req": init_margin,
        "maint_margin_req": maint_margin,
        "buying_power": buying_pow,
        "gross_position_value": gross_pos,
        "currency": base_currency,
        "currencies_detected": sorted(list(all_currencies)) if all_currencies else [base_currency],
        "by_currency": by_currency,
        "warnings": warnings,
        # Backward-compatible camelCase keys for CLI consumers
        "netLiquidation": net_liq or "",
        "totalCashValue": total_cash or "",
        "availableFunds": avail_funds or "",
        "buyingPower": buying_pow or "",
        "grossPositionValue": gross_pos or "",
        "excessLiquidity": excess_liq or "",
    }
    _log_stderr(f"Account summary: NetLiq={result['net_liquidation']}, Currency={result['currency']}")
    return result


def _fetch_positions(ib: Any, account: str) -> list[dict[str, Any]]:
    """Read account-scoped position facts without fabricating valuations.

    ``portfolio(account)`` can be empty for a valid managed account.  IBKR's
    ``positions(account)`` is therefore the source of truth for contract,
    quantity, and average-cost facts.  It has no live market-value fields, so
    valuation and concentration fields are intentionally null.
    """
    _log_stderr(f"Fetching positions for {mask_account_id(account)}...")
    position_items = list(ib.positions(account))
    _log_stderr(f"Positions returned {len(position_items)} items")

    items: list[dict[str, Any]] = []
    for item in position_items:

        contract = getattr(item, "contract", None)
        pos_raw = getattr(item, "position", None)
        sec_type = str(getattr(contract, "secType", "")).upper() if getattr(contract, "secType", None) else ""
        sym = str(getattr(contract, "symbol", "")).upper() if getattr(contract, "symbol", None) else ""

        is_fractional = False
        is_short = False
        pos_str: str | None = None
        if pos_raw is not None:
            pos_str = str(pos_raw)
            try:
                pos_dec = Decimal(pos_str)
                if pos_dec < 0:
                    is_short = True
                if pos_dec % 1 != 0:
                    is_fractional = True
            except Exception:
                pass

        pos_dict: dict[str, Any] = {
            "symbol": sym,
            "sec_type": sec_type,
            "currency": _safe_opt_str(getattr(contract, "currency", "")),
            "exchange": _safe_opt_str(getattr(contract, "exchange", "")),
            "primaryExchange": _safe_opt_str(getattr(contract, "primaryExchange", "")),
            "position": pos_str,
            "is_short": is_short,
            "is_fractional": is_fractional,
            "average_cost": _safe_opt_str(getattr(item, "avgCost", None)) or None,
            "market_price": None,
            "market_value": None,
            "unrealized_pnl": None,
            "realized_pnl": None,
            "weight": None,
            # Legacy keys
            "secType": sec_type,
            "averageCost": _safe_str(getattr(item, "avgCost", None)),
            "marketPrice": "",
            "marketValue": "",
            "unrealizedPnl": "",
            "realizedPnl": "",
        }

        if sec_type == "OPT":
            mult = getattr(contract, "multiplier", None)
            mult_str = str(mult).strip() if mult is not None and str(mult).strip() else None
            pos_dict.update({
                "strike": str(getattr(contract, "strike", "")) if getattr(contract, "strike", None) is not None else None,
                "right": str(getattr(contract, "right", "")).upper() if getattr(contract, "right", None) else None,
                "expiry": _safe_str(getattr(contract, "lastTradeDateOrContractMonth", "")),
                "multiplier": mult_str,
                "con_id": getattr(contract, "conId", None),
                "local_symbol": getattr(contract, "localSymbol", None),
            })
        elif sec_type not in ("STK", "OPT"):
            pos_dict["unsupported"] = True

        items.append(pos_dict)

    return items



def fetch_account_snapshot(
    host: str = DEFAULT_HOST,
    port: int | None = None,
    client_id: int | None = None,
    env: str = "paper",
    account: str | None = None,
    allowlist: str | tuple[str, ...] | list[str] | None = None,
    timeout: float = DEFAULT_TIMEOUT,
    ib_client: Any = None,
) -> dict[str, Any]:
    """Fetch read-only account summary and normalized positions from IBKR.

    Bounded timeout and guaranteed disconnect.
    """
    started_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    resolved_port = _resolve_port(env, port)
    resolved_client_id = _resolve_client_id(env, client_id)
    allowlist_tuple = allowlist if isinstance(allowlist, (tuple, list, set)) else _parse_allowlist(allowlist)

    own_client = False
    ib = ib_client
    warnings: list[str] = []

    if ib is None:
        try:
            ib_async = _import_ib_async()
            _log_stderr(f"Connecting to {host}:{resolved_port} clientId={resolved_client_id} env={env}...")
            ib = _connect(ib_async, host, resolved_port, resolved_client_id, timeout)
            own_client = True
        except Exception as exc:
            return {
                "ok": False,
                "error": _redact_account_ids(f"Connection failed at {host}:{resolved_port}: {exc}"),
                "connection": {
                    "env": env,
                    "host": host,
                    "port": resolved_port,
                    "clientId": resolved_client_id,
                    "accountId": None,
                    "maskedAccountId": "UNKNOWN",
                    "connected": False,
                    "timestamp": started_at,
                },
                "account": {},
                "positions": [],
                "account_status": "failed",
                "positions_status": "failed",
                "source_asof": None,
                "fetched_at": started_at,
                "warnings": [f"IB_CONNECTION_FAILED: {exc}"],
            }

    try:
        try:
            ib.RequestTimeout = float(timeout)
            ib.setTimeout(float(timeout))
        except Exception:
            pass

        resolved_account = _resolve_account(ib, allowlist_tuple, account)
        conn_dict = _build_connection(ib, env, host, resolved_port, resolved_client_id, resolved_account)

        acc_summary: dict[str, Any] = {}
        positions: list[dict[str, Any]] = []
        account_status = "ok"
        positions_status = "ok"

        stdout_buf = StringIO()
        with redirect_stdout(stdout_buf):
            # 1. Fetch account summary independently
            try:
                acc_summary = _fetch_account_summary(ib, resolved_account)
                if acc_summary.get("warnings"):
                    warnings.extend(acc_summary["warnings"])
            except (TimeoutError, asyncio.TimeoutError) as exc:
                account_status = "timeout"
                msg = f"Account summary request timed out after {timeout}s: {exc}"
                _log_stderr(msg)
                warnings.append(f"IB_ACCOUNT_SUMMARY_TIMEOUT: {msg}")
            except Exception as exc:
                account_status = "failed"
                msg = str(exc)
                if "timeout" in msg.lower():
                    account_status = "timeout"
                    warnings.append(f"IB_ACCOUNT_SUMMARY_TIMEOUT: {msg}")
                else:
                    warnings.append(f"IB_ACCOUNT_SUMMARY_FAILED: {msg}")
                _log_stderr(f"Account summary failed: {msg}")

            # 2. Fetch positions independently (DO NOT SKIP IF ACCOUNT SUMMARY FAILED)
            try:
                positions = _fetch_positions(ib, resolved_account)
            except (TimeoutError, asyncio.TimeoutError) as exc:
                positions_status = "timeout"
                msg = f"Positions request timed out after {timeout}s: {exc}"
                _log_stderr(msg)
                warnings.append(f"IB_POSITIONS_TIMEOUT: {msg}")
            except Exception as exc:
                positions_status = "failed"
                msg = str(exc)
                if "timeout" in msg.lower():
                    positions_status = "timeout"
                    warnings.append(f"IB_POSITIONS_TIMEOUT: {msg}")
                else:
                    warnings.append(f"IB_POSITIONS_FETCH_FAILED: {msg}")
                _log_stderr(f"Positions fetch failed: {msg}")

        captured = stdout_buf.getvalue().strip()
        if captured:
            _log_stderr(f"ibapi captured stdout ({len(captured)} chars)")

        is_ok = (account_status == "ok" or positions_status == "ok")
        error_msg = None if is_ok else "Both account summary and positions fetch failed"

        return {
            "ok": is_ok,
            "error": error_msg,
            "account_status": account_status,
            "positions_status": positions_status,
            "connection": conn_dict,
            "account": acc_summary,
            "positions": positions,
            "source_asof": None,
            "fetched_at": started_at,
            "warnings": warnings,
        }
    except Exception as exc:
        masked_account = mask_account_id(account) if account else "UNKNOWN"
        return {
            "ok": False,
            "error": _redact_account_ids(str(exc)),
            "account_status": "failed",
            "positions_status": "failed",
            "connection": {
                "env": env,
                "host": host,
                "port": resolved_port,
                "clientId": resolved_client_id,
                "accountId": masked_account if account else None,
                "maskedAccountId": masked_account,
                "connected": ib.isConnected() if hasattr(ib, "isConnected") else False,
                "timestamp": started_at,
            },
            "account": {},
            "positions": [],
            "source_asof": None,
            "fetched_at": started_at,
            "warnings": [str(exc)],
        }
    finally:
        if own_client and ib is not None:
            try:
                ib.disconnect()
            except Exception:
                pass


def merge_ib_context(
    symbol: str,
    user_context: dict[str, Any],
    ib_snapshot: dict[str, Any] | None,
    historical_clues: list[dict[str, Any]] | None = None,
) -> tuple[dict[str, Any], list[str]]:
    """Merge live IBKR facts into user scenario context following strict precedence.

    - Explicit user scenario values retain their source.
    - IB fills only genuinely missing facts (when user field is None/absent).
    - Conflicts between user explicit values and IB are recorded as warnings.
    - Historical clues are recorded as metadata/warnings and NEVER fill live state or double-count.
    - Missing/invalid/fractional/short stock quantities are preserved as facts/warnings,
      never converted to executable share counts.
    - Partial/failed IB positions never imply has_open_options = False.
    - IB data is never written back to long-lived config.
    """
    ctx = dict(user_context)
    warnings: list[str] = []
    symbol = symbol.upper()

    # 1. Historical clues check
    if historical_clues:
        for clue in historical_clues:
            if str(clue.get("symbol", "")).upper() == symbol:
                shares = clue.get("shares")
                cost = clue.get("cost_per_share_usd")
                src = clue.get("source", "historical clue")
                warnings.append(
                    f"UNVERIFIED_HISTORICAL_CLUE: {shares} shares @ {cost} USD ({src}). "
                    f"Not used as live position or risk authorization."
                )

    if not ib_snapshot or not ib_snapshot.get("ok"):
        if ib_snapshot and ib_snapshot.get("error"):
            warnings.append(f"IB_SNAPSHOT_UNAVAILABLE: {ib_snapshot['error']}")
        return ctx, warnings

    positions = ib_snapshot.get("positions", [])
    positions_status = ib_snapshot.get("positions_status", "ok")

    # 2. Check stock position
    stk_positions = [
        p for p in positions
        if p.get("sec_type") == "STK" and str(p.get("symbol", "")).upper() == symbol
    ]

    ib_shares: Decimal | int | None = None
    if stk_positions:
        stk = stk_positions[0]
        pos_raw = stk.get("position")
        if pos_raw is None:
            warnings.append(f"IB_STOCK_POSITION_UNKNOWN: IB reports stock position for {symbol} but quantity is unknown/null.")
        else:
            try:
                pos_dec = Decimal(str(pos_raw))
                ctx["actual_shares"] = str(pos_raw)
                ctx["ib_stock_position"] = str(pos_raw)
                if pos_dec < 0:
                    warnings.append(
                        f"IB_SHORT_STOCK_POSITION: IB reports short position of {pos_raw} shares for {symbol}; "
                        f"short shares cannot be used for covered or long strategies."
                    )
                else:
                    ib_shares = int(pos_dec) if pos_dec % 1 == 0 else pos_dec
                    std_contracts = int(pos_dec // 100)
                    hedging_shares = std_contracts * 100
                    excess_shares = pos_dec - Decimal(hedging_shares)
                    ctx["hedging_shares"] = hedging_shares
                    ctx["excess_shares"] = str(excess_shares)
                    ctx["standard_contracts"] = std_contracts

                    if excess_shares > 0 and std_contracts >= 1:
                        warnings.append(
                            f"IB_POSITION_PARTIAL_HEDGE: IB reports actual position of {pos_raw} shares for {symbol}; "
                            f"options hedging covers {hedging_shares} whole shares ({std_contracts} contracts), "
                            f"leaving {excess_shares} excess shares uncovered."
                        )
                    elif std_contracts == 0 and pos_dec > 0:
                        warnings.append(
                            f"IB_ODD_LOT_POSITION: IB reports actual position of {pos_raw} shares for {symbol}; "
                            f"less than 1 standard option contract (100 shares), standard hedging cannot be sized."
                        )
            except Exception:
                warnings.append(f"IB_INVALID_STOCK_POSITION: Cannot parse position value '{pos_raw}' for {symbol}.")
    elif positions_status == "ok":
        ib_shares = 0

    user_shares = ctx.get("shares")
    if user_shares is not None:
        # Explicit user scenario value remains as-is
        if ib_shares is not None and user_shares != ib_shares:
            warnings.append(
                f"IB_SHARES_CONFLICT: user context has explicit {user_shares} shares, but IB reports {ib_shares} shares"
            )
    else:
        # Genuinely absent/missing user shares
        if ib_shares is not None:
            ctx["shares"] = ib_shares
            ctx["shares_source"] = "IBKR"
        else:
            ctx["shares"] = None

    # 3. Check option positions
    user_open_opts = ctx.get("has_open_options")
    if positions_status == "ok":
        opt_positions = [
            p for p in positions
            if p.get("sec_type") == "OPT" and str(p.get("symbol", "")).upper() == symbol
        ]
        active_opts = [p for p in opt_positions if str(p.get("position", "0")) not in ("0", "0.0", "", "None")]
        if active_opts:
            for opt in active_opts:
                if opt.get("multiplier") is None:
                    warnings.append(
                        f"IB_OPTION_MULTIPLIER_UNKNOWN: IB option contract for {symbol} has missing multiplier; "
                        f"contract delivery terms cannot be assumed."
                    )
            if user_open_opts is False:
                warnings.append(
                    f"IB_OPTIONS_CONFLICT: user context has explicit has_open_options=False, but IB reports {len(active_opts)} open option contract(s) for {symbol}"
                )
            else:
                ctx["has_open_options"] = True
                ctx["open_options_source"] = "IBKR"
                warnings.append(
                    f"IB_EXISTING_OPTIONS: IB reports {len(active_opts)} open option contract(s) for {symbol}"
                )
        else:
            if user_open_opts is True:
                warnings.append(
                    f"IB_OPTIONS_CONFLICT: user context has explicit has_open_options=True, but IB reports 0 open option contracts for {symbol}"
                )
            elif user_open_opts is None:
                ctx["has_open_options"] = False
                ctx["open_options_source"] = "IBKR"
    else:
        # Positions failed or partial: MUST NOT assert no open options
        if user_open_opts is None:
            ctx["has_open_options"] = None
            warnings.append("IB_POSITIONS_FETCH_FAILED: cannot verify whether open options exist")

    return ctx, warnings


def _run_status(args: argparse.Namespace) -> None:
    ib_async = _import_ib_async()
    port = _resolve_port(args.env, args.port)
    client_id = _resolve_client_id(args.env, args.client_id)
    allowlist = _parse_allowlist(args.account_allowlist)

    _log_stderr(f"Connecting to {args.host}:{port} clientId={client_id} env={args.env}...")
    try:
        ib = _connect(ib_async, args.host, port, client_id, args.timeout)
    except Exception as exc:
        _die(str(exc))
    try:
        account = _resolve_account(ib, allowlist, args.account)
        connection = _build_connection(ib, args.env, args.host, port, client_id, account)
        result = {"ok": True, "connection": connection}
        json.dump(result, sys.stdout)
        sys.stdout.write("\n")
    except Exception as exc:
        _die(str(exc))
    finally:
        ib.disconnect()



def _run_snapshot(args: argparse.Namespace) -> None:
    result = fetch_account_snapshot(
        host=args.host,
        port=args.port,
        client_id=args.client_id,
        env=args.env,
        account=args.account,
        allowlist=args.account_allowlist,
        timeout=args.timeout,
    )
    json.dump(result, sys.stdout)
    sys.stdout.write("\n")
    if not result.get("ok"):
        sys.exit(1)


def main() -> None:
    parser = _make_parser()
    args = parser.parse_args()

    try:
        if args.command == "status":
            _run_status(args)
        elif args.command == "snapshot":
            _run_snapshot(args)
    except Exception as exc:
        _die(_redact_account_ids(f"Unexpected error: {exc}"))


if __name__ == "__main__":
    main()
