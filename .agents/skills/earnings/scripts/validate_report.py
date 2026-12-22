"""Reject visibly corrupted or incomplete earnings Markdown before publication."""

from __future__ import annotations

import argparse
import re
from pathlib import Path


BROKEN_CURRENCY = re.compile(r"zsh\.\d|(?<![\w$\\])(?:[+-])?\.\d+", re.IGNORECASE)
POSITIVE_HEADING = re.compile(r"^#{2,3}\s+.*(?:正面|亮点|做得好|优势|Positive|Bullish)", re.I | re.M)
NEGATIVE_HEADING = re.compile(r"^#{2,3}\s+.*(?:负面|不足|风险|隐忧|做得不好|Negative|Bearish|Risk)", re.I | re.M)
NEXT_HEADING = re.compile(r"^#{1,3}\s+", re.M)
LIST_ITEM = re.compile(r"^\s*(?:[-*]|\d+[.、])\s+\S", re.M)
SOURCE_LINK = re.compile(r"\]\(https://[^\s)]+\)", re.I)
REVISION_HEADING = re.compile(r"^##\s+修订历史\s*$", re.M)
REVISION_HEADER = re.compile(
    r"^\|\s*修订时间[^|]*\|\s*负责模型\s*\|\s*标识来源\s*\|\s*修订内容与核验\s*\|$",
    re.M,
)
REVISION_ROW = re.compile(
    r"^\|\s*20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}\s*\|\s*[^|]+\|\s*[^|]+\|\s*[^|]+\|\s*$",
    re.M,
)


def _has_items_after_heading(content: str, pattern: re.Pattern[str]) -> bool:
    heading = pattern.search(content)
    if heading is None:
        return False
    next_heading = NEXT_HEADING.search(content, heading.end())
    section = content[heading.end() : next_heading.start() if next_heading else None]
    return LIST_ITEM.search(section) is not None


def validate_report(content: str) -> list[str]:
    issues: list[str] = []
    for number, line in enumerate(content.splitlines(), 1):
        if BROKEN_CURRENCY.search(line):
            issues.append(f"line {number}: broken currency or leading decimal")
    if not _has_items_after_heading(content, POSITIVE_HEADING):
        issues.append("missing positive findings section with list items")
    if not _has_items_after_heading(content, NEGATIVE_HEADING):
        issues.append("missing negative findings section with list items")
    revision_heading = REVISION_HEADING.search(content)
    source_content = content[: revision_heading.start()] if revision_heading else content
    if SOURCE_LINK.search(source_content) is None:
        issues.append("missing source link before revision history")
    if revision_heading is None or REVISION_ROW.search(content, revision_heading.end()) is None:
        issues.append("missing revision history with timestamp, model, provenance, and validation")
    elif REVISION_HEADER.search(content, revision_heading.end()) is None:
        issues.append("missing revision history columns for model and provenance")
    return issues


def validate_report_file(path: Path, *, require_quarter_for_ttm: bool = False) -> list[str]:
    issues = validate_report(path.read_text(encoding="utf-8"))
    if require_quarter_for_ttm and "_TTM_" in path.name:
        quarter = path.with_name(path.name.replace("_TTM_", "_", 1))
        if not quarter.is_file():
            issues.append(f"TTM report missing latest-quarter Markdown: {quarter.name}")
    return issues


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", nargs="?", type=Path, help="Markdown report to validate")
    parser.add_argument("--scan", type=Path, help="Audit all earnings Markdown reports in a directory")
    parser.add_argument("--check-ttm-pairs", type=Path, help="Check that each TTM report has its latest-quarter Markdown")
    args = parser.parse_args()
    if sum(value is not None for value in (args.report, args.scan, args.check_ttm_pairs)) != 1:
        parser.error("provide a report path, --scan DIRECTORY, or --check-ttm-pairs DIRECTORY")

    if args.check_ttm_pairs is not None:
        paths = sorted(args.check_ttm_pairs.glob("*/*_TTM_*.md"))
        missing = [path for path in paths if not path.with_name(path.name.replace("_TTM_", "_", 1)).is_file()]
        for path in missing:
            print(f"{path}: missing latest-quarter Markdown")
        print(f"ttm_checked={len(paths)} missing={len(missing)}")
        return 1 if missing else 0

    paths = (
        [args.report]
        if args.report
        else sorted(
            p
            for p in args.scan.glob("*/*.md")
            if p.parent.name != "analyst" and not p.name.upper().endswith("_THESIS.MD")
        )
    )
    invalid = 0
    for path in paths:
        issues = validate_report_file(path, require_quarter_for_ttm=bool(args.scan))
        if issues:
            invalid += 1
            print(f"{path}: {'; '.join(issues)}")
    print(f"checked={len(paths)} invalid={invalid}")
    return 1 if invalid else 0


if __name__ == "__main__":
    raise SystemExit(main())
