"""CLI entrypoint for `python -m data.short_term_options`."""

from __future__ import annotations

from .scanner import main

if __name__ == "__main__":
    raise SystemExit(main())
