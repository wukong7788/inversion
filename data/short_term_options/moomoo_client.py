"""Read-only Moomoo CLI runner and shared coercion/date utilities."""

from __future__ import annotations

import json
import math
import os
import re
import shutil
import subprocess
from datetime import date, datetime
from pathlib import Path
from typing import Any, Callable
from zoneinfo import ZoneInfo

NY_TZ = ZoneInfo("America/New_York")

ALLOWED_SINGLE_SUBCOMMANDS: frozenset[str] = frozenset(
    {
        "kline",
        "snapshot",
        "option-underlying-overview",
        "option-gamma-exposure",
        "option-max-pain",
        "option-trade-interest-distribution",
        "option-underlying-his-statistic",
        "option-event",
        "earnings-calendar",
        "economic-calendar-list",
    }
)

ALLOWED_TWO_TOKEN_SUBCOMMANDS: frozenset[tuple[str, str]] = frozenset(
    {
        ("option", "chain"),
        ("unusual", "technical-signals"),
    }
)

MoomooRunner = Callable[[list[str]], Any]


def _to_float(value: Any) -> float | None:
    """Coerce numeric inputs safely; reject booleans and non-finite values."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        f = float(value)
        return f if math.isfinite(f) else None
    if isinstance(value, str):
        cleaned = value.strip().replace(",", "")
        if not cleaned:
            return None
        try:
            f = float(cleaned)
        except ValueError:
            return None
        return f if math.isfinite(f) else None
    return None


def _to_int(value: Any) -> int | None:
    """Coerce integer-like inputs safely via finite float conversion."""
    f = _to_float(value)
    if f is None:
        return None
    return int(round(f))


def _round_opt(value: float | None, digits: int = 4) -> float | None:
    if value is None or not math.isfinite(value):
        return None
    return round(value, digits)


def normalize_symbol(raw: str) -> str:
    """Normalize a US ticker symbol (strip optional US. prefix and uppercase)."""
    sym = raw.strip().upper()
    if sym.startswith("US."):
        sym = sym[3:]
    sym = sym.strip()
    if not sym or not re.fullmatch(r"[A-Z0-9.\-]+", sym):
        raise ValueError(f"Invalid symbol: {raw!r}")
    return sym


def to_us_code(symbol: str) -> str:
    return f"US.{normalize_symbol(symbol)}"


def parse_symbols_arg(raw: str) -> list[str]:
    """Parse comma-separated symbols while preserving order and deduplicating."""
    seen: set[str] = set()
    result: list[str] = []
    for part in raw.split(","):
        if not part.strip():
            continue
        sym = normalize_symbol(part)
        if sym not in seen:
            seen.add(sym)
            result.append(sym)
    if not result:
        raise ValueError("At least one valid symbol is required")
    return result


def parse_as_of_date(raw: str | None) -> date:
    if raw is None or not raw.strip():
        return datetime.now(NY_TZ).date()
    return date.fromisoformat(raw.strip())


def _parse_date_prefix(value: Any) -> date | None:
    if value is None:
        return None
    text = str(value).strip()
    if len(text) < 10:
        return None
    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        return None


def resolve_moomoo_bin(moomoo_bin: str | None = None) -> str:
    """Resolve the Moomoo CLI path according to precedence rules."""
    candidates: list[str] = []
    if moomoo_bin and moomoo_bin.strip():
        candidates.append(moomoo_bin.strip())
    env_bin = os.environ.get("MOOMOO_BIN", "").strip()
    if env_bin:
        candidates.append(env_bin)

    for candidate in candidates:
        expanded = str(Path(candidate).expanduser())
        if Path(expanded).is_file():
            return expanded
        which_hit = shutil.which(candidate)
        if which_hit:
            return which_hit
        raise FileNotFoundError(f"Moomoo CLI binary not found: {candidate}")

    which_default = shutil.which("moomoo")
    if which_default:
        return which_default

    home_default = Path.home() / ".moomoo" / "bin" / "moomoo"
    if home_default.is_file():
        return str(home_default)

    raise FileNotFoundError(
        "Moomoo CLI binary not found via --moomoo-bin, MOOMOO_BIN, PATH, or ~/.moomoo/bin/moomoo"
    )


def validate_read_only_moomoo_args(args: list[str]) -> None:
    """Enforce strictly read-only Moomoo CLI subcommands."""
    if not args:
        raise ValueError("Empty moomoo command arguments")
    if len(args) >= 2 and (args[0], args[1]) in ALLOWED_TWO_TOKEN_SUBCOMMANDS:
        return
    if args[0] in ALLOWED_SINGLE_SUBCOMMANDS:
        return
    raise ValueError(f"Disallowed non-read-only or unsupported moomoo subcommand: {' '.join(args[:2])}")


def make_subprocess_runner(moomoo_bin: str | None = None, timeout_sec: float = 35.0) -> MoomooRunner:
    """Build a read-only subprocess runner for the Moomoo CLI."""
    resolved_bin: str | None = None

    def _run(args: list[str]) -> Any:
        nonlocal resolved_bin
        validate_read_only_moomoo_args(args)
        if resolved_bin is None:
            resolved_bin = resolve_moomoo_bin(moomoo_bin)
        cmd = [resolved_bin, *args]
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout_sec,
            check=False,
        )
        if proc.returncode != 0:
            err = (proc.stderr or proc.stdout or "").strip()
            raise RuntimeError(f"moomoo {' '.join(args[:3])} exited {proc.returncode}: {err[:300]}")
        raw_out = (proc.stdout or "").strip()
        if not raw_out:
            raise RuntimeError(f"moomoo {' '.join(args[:3])} returned empty output")
        try:
            return json.loads(raw_out)
        except json.JSONDecodeError as exc:
            raise RuntimeError(f"moomoo {' '.join(args[:3])} returned invalid JSON: {exc}") from exc

    return _run


def _extract_list(payload: Any, keys: tuple[str, ...]) -> list[dict[str, Any]]:
    """Extract a list of dicts from common Moomoo JSON payload envelopes."""
    if isinstance(payload, list):
        return [item for item in payload if isinstance(item, dict)]
    if not isinstance(payload, dict):
        return []
    for key in keys:
        val = payload.get(key)
        if isinstance(val, list):
            return [item for item in val if isinstance(item, dict)]
    data_node = payload.get("data")
    if isinstance(data_node, dict):
        for key in keys:
            val = data_node.get(key)
            if isinstance(val, list):
                return [item for item in val if isinstance(item, dict)]
    elif isinstance(data_node, list):
        return [item for item in data_node if isinstance(item, dict)]
    return []


def _safe_run(
    runner: MoomooRunner,
    args: list[str],
    warnings: list[str],
    context: str,
) -> Any | None:
    try:
        validate_read_only_moomoo_args(args)
        return runner(args)
    except Exception as exc:  # noqa: BLE001
        warnings.append(f"{context} failed: {exc}")
        return None


def _chunked(items: list[str], size: int) -> list[list[str]]:
    return [items[i : i + size] for i in range(0, len(items), size)]
