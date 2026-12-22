"""Deterministic, read-only options structure comparison."""

from .engine import analyze_snapshot

RULES_VERSION = "v2"
REPORT_SCHEMA_VERSION = "v2.1"

__all__ = ["RULES_VERSION", "REPORT_SCHEMA_VERSION", "analyze_snapshot"]
