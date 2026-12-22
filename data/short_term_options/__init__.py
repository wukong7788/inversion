"""Read-only short-term options scanner package using the local Moomoo CLI.

Uses Python 3.12 standard library only. Never modifies local warehouses,
databases, or Moomoo order/account state.
"""

from .chain_selector import select_target_option_contracts
from .events import (
    MACRO_TITLE_RE,
    US_MACRO_COUNTRIES,
    build_earnings_date_chunks,
    compute_underlying_oi_delta,
    filter_event_risk_radar,
    filter_unusual_option_events,
    get_us_market_holidays,
    summarize_trade_interest_distribution,
    summarize_us_market_holidays,
)
from .moomoo_client import (
    ALLOWED_SINGLE_SUBCOMMANDS,
    ALLOWED_TWO_TOKEN_SUBCOMMANDS,
    NY_TZ,
    MoomooRunner,
    make_subprocess_runner,
    normalize_symbol,
    parse_as_of_date,
    parse_symbols_arg,
    resolve_moomoo_bin,
    to_us_code,
    validate_read_only_moomoo_args,
)
from .report import format_scan_text
from .scanner import build_arg_parser, main, scan_short_term_options
from .spreads import compute_expected_move_and_spreads
from .technicals import compute_technicals

__all__ = [
    "ALLOWED_SINGLE_SUBCOMMANDS",
    "ALLOWED_TWO_TOKEN_SUBCOMMANDS",
    "MACRO_TITLE_RE",
    "MoomooRunner",
    "NY_TZ",
    "US_MACRO_COUNTRIES",
    "build_arg_parser",
    "build_earnings_date_chunks",
    "compute_expected_move_and_spreads",
    "compute_technicals",
    "compute_underlying_oi_delta",
    "filter_event_risk_radar",
    "filter_unusual_option_events",
    "format_scan_text",
    "get_us_market_holidays",
    "main",
    "make_subprocess_runner",
    "normalize_symbol",
    "parse_as_of_date",
    "parse_symbols_arg",
    "resolve_moomoo_bin",
    "scan_short_term_options",
    "select_target_option_contracts",
    "summarize_trade_interest_distribution",
    "summarize_us_market_holidays",
    "to_us_code",
    "validate_read_only_moomoo_args",
]
