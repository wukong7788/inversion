"""Validate cached earnings-call summaries against captured source excerpts."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any

_PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(_PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(_PROJECT_ROOT))


_CLAIM_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$")


def load_call_context(root: Path, symbol: str, period: str) -> dict[str, Any]:
    if not re.fullmatch(r"[A-Z0-9.\-]+", symbol) or not re.fullmatch(r"(?:FY)?20[0-9]{2}Q[1-4]", period):
        return {"status": "missing", "claims": []}
    summary = root / "earnings/summaries" / symbol / f"{symbol}_{period}.json"
    if not summary.is_file():
        return {"status": "not_summarized", "claims": []}
    try:
        if summary.stat().st_size > 50_000:
            raise ValueError("summary too large")
        data = json.loads(summary.read_text())
        if data.get("symbol") != symbol or data.get("fiscal_period") != period:
            raise ValueError("summary identity mismatch")
        source = (root / data["source_path"]).resolve()
        transcripts = (root / "earnings/transcripts").resolve()
        if transcripts not in source.parents or source.stat().st_size > 2_000_000:
            raise ValueError("invalid transcript path/size")
        raw = source.read_bytes()
        digest = hashlib.sha256(raw).hexdigest()
        meta = json.loads(source.with_suffix(".source.json").read_text())
        if digest != data["source_sha256"] or digest != meta["sha256"]:
            raise ValueError("transcript fingerprint changed")
        if meta.get("symbol") != symbol or meta.get("fiscal_period") != period or not meta.get("source_url", "").startswith("https://"):
            raise ValueError("captured source metadata mismatch")
        if meta.get("capture_method") != "http_trafilatura":
            raise ValueError("source capture method missing")
        claims = data.get("claims")
        if not isinstance(claims, list) or not 1 <= len(claims) <= 4:
            raise ValueError("expected 1–4 sourced claims")
        text = raw.decode("utf-8")
        claim_ids: set[str] = set()
        for claim in claims:
            if not isinstance(claim, dict) or not isinstance(claim.get("summary"), str) or not 1 <= len(claim["summary"]) <= 180:
                raise ValueError("invalid claim summary")
            claim_id = claim.get("id")
            if claim_id is not None:
                if not isinstance(claim_id, str) or not _CLAIM_ID.fullmatch(claim_id) or claim_id in claim_ids:
                    raise ValueError("invalid or duplicate claim id")
                claim_ids.add(claim_id)
            if "locator" in claim and (not isinstance(claim["locator"], (str, int)) or isinstance(claim["locator"], bool) or not str(claim["locator"]).strip()):
                raise ValueError("invalid claim locator")
            quote = claim.get("quote")
            if not isinstance(quote, str) or not 20 <= len(quote) <= 600 or quote not in text:
                raise ValueError("claim quote absent from captured transcript")
        kind = data.get("source_kind")
        if kind not in {"transcript", "earnings_release"}:
            raise ValueError("invalid source kind")
        return {
            "status": "source_linked",
            "verification_scope": "quote_match_only",
            "source_kind": kind,
            "source_url": meta["source_url"],
            "summary_path": str(summary),
            "source_sha256": digest,
            "claims": claims,
        }
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return {"status": "needs_review", "claims": []}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("symbol")
    parser.add_argument("period")
    parser.add_argument("--data-dir", type=Path, required=True)
    args = parser.parse_args()
    result = load_call_context(args.data_dir, args.symbol, args.period)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    raise SystemExit(0 if result["status"] == "source_linked" else 2)
