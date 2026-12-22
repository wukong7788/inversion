#!/usr/bin/env python3
"""Convenience CLI entry point for the thesis skill."""

import sys
from pathlib import Path

# Add project root to sys.path so data.thesis can be imported
PROJECT_ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(PROJECT_ROOT))

from data.thesis import main

if __name__ == "__main__":
    sys.exit(main())
