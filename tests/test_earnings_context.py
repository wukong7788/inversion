from __future__ import annotations

import hashlib
import json

from data.earnings_context import load_call_context


def _write_context(root, claims):
    text = "Revenue grew materially this quarter.\n"
    transcript = root / "earnings/transcripts/AAA/AAA_2026Q2.md"
    transcript.parent.mkdir(parents=True, exist_ok=True)
    transcript.write_text(text)
    digest = hashlib.sha256(text.encode()).hexdigest()
    transcript.with_suffix(".source.json").write_text(json.dumps({
        "symbol": "AAA", "fiscal_period": "2026Q2", "sha256": digest,
        "capture_method": "http_trafilatura", "source_url": "https://example.com/call",
    }))
    summary = root / "earnings/summaries/AAA/AAA_2026Q2.json"
    summary.parent.mkdir(parents=True, exist_ok=True)
    summary.write_text(json.dumps({
        "symbol": "AAA", "fiscal_period": "2026Q2", "source_kind": "transcript",
        "source_path": "earnings/transcripts/AAA/AAA_2026Q2.md", "source_sha256": digest,
        "claims": claims,
    }))


def test_optional_claim_id_and_locator_are_checked_without_breaking_summary(tmp_path):
    claim = {"id": "AAA-GROWTH", "locator": "opening remarks", "summary": "Revenue grew materially.", "quote": "Revenue grew materially this quarter."}
    _write_context(tmp_path, [claim])
    linked = load_call_context(tmp_path, "AAA", "2026Q2")
    assert linked["status"] == "source_linked"
    assert linked["verification_scope"] == "quote_match_only"
    duplicate = {**claim, "summary": "Revenue growth was discussed."}
    _write_context(tmp_path, [claim, duplicate])
    assert load_call_context(tmp_path, "AAA", "2026Q2")["status"] == "needs_review"


def test_missing_source_kind_cannot_be_promoted_to_source_linked(tmp_path):
    _write_context(tmp_path, [{"summary": "Revenue grew.", "quote": "Revenue grew materially this quarter."}])
    summary = tmp_path / "earnings/summaries/AAA/AAA_2026Q2.json"
    data = json.loads(summary.read_text())
    del data["source_kind"]
    summary.write_text(json.dumps(data))
    assert load_call_context(tmp_path, "AAA", "2026Q2")["status"] == "needs_review"


def test_earnings_fetcher_ssrf_cgnat_redirect_and_retry(monkeypatch):
    import importlib.util
    import socket
    from pathlib import Path
    from types import SimpleNamespace
    import pytest
    import requests

    fetcher_path = (
        Path(__file__).resolve().parent.parent
        / ".agents"
        / "skills"
        / "earnings"
        / "scripts"
        / "fetcher.py"
    )
    spec = importlib.util.spec_from_file_location("earnings_fetcher", fetcher_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    # 1. Block loopback, private, link-local, CGNAT 100.64.0.0/10, Alibaba metadata, and IPv4-mapped IPv6
    for blocked in [
        "127.0.0.1",
        "10.0.0.1",
        "169.254.169.254",
        "100.64.0.1",
        "100.100.100.200",
        "::1",
        "::ffff:127.0.0.1",
    ]:
        assert mod._is_blocked_ip(blocked) is True, f"expected {blocked} to be blocked"
    assert mod._is_blocked_ip("93.184.216.34") is False

    # 2. Mock DNS resolution for public vs rebinding/internal hosts
    dns_map = {
        "grounding.example": "93.184.216.34",
        "ir.company.example": "93.184.216.35",
        "cgnat.internal.example": "100.64.0.12",
    }

    def fake_getaddrinfo(host, port, type=0):
        del port, type
        ip = dns_map.get(host)
        if not ip:
            raise socket.gaierror("unknown host")
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 443))]

    monkeypatch.setattr(mod.socket, "getaddrinfo", fake_getaddrinfo)
    monkeypatch.setattr(
        mod.trafilatura,
        "extract",
        lambda html_text, **_kw: "Clean transcript body from IR page",
    )

    with pytest.raises(ValueError, match="non-public"):
        mod._resolve_public_http_url("https://cgnat.internal.example/metadata")

    # 3. Redirect follow + transient SSLError retry + pinned IP
    calls = []

    def fake_http_get(clean_url, hostname, pinned_ip, port, *, headers, timeout=30):
        del headers, timeout
        calls.append((clean_url, hostname, pinned_ip, port))
        if len(calls) == 1:
            return SimpleNamespace(
                status_code=302,
                headers={"Location": "https://ir.company.example/q3"},
                text="",
                close=lambda: None,
            )
        if len(calls) == 2:
            raise requests.exceptions.SSLError("EOF")
        return SimpleNamespace(
            status_code=200,
            headers={},
            text="<html><body><p>Clean transcript body from IR page</p></body></html>",
            close=lambda: None,
        )

    monkeypatch.setattr(mod, "_http_get_pinned", fake_http_get)
    md, metrics = mod.fetch_and_clean_transcript(
        "https://grounding.example/jump",
        symbol="AMD",
        fiscal_period="FY2026Q3",
        retry_backoff_seconds=0.0,
    )
    assert "Clean transcript body" in md
    assert metrics["source_url"] == "https://ir.company.example/q3"
    assert metrics["requested_url"] == "https://grounding.example/jump"
    assert calls[0][2] == "93.184.216.34"
    assert calls[1][2] == "93.184.216.35"
    assert len(calls) == 3

    # 4. Reject redirect to non-public target and reject >5 redirect hops
    def redirect_to_cgnat(clean_url, hostname, pinned_ip, port, *, headers, timeout=30):
        del clean_url, hostname, pinned_ip, port, headers, timeout
        return SimpleNamespace(
            status_code=302,
            headers={"Location": "https://cgnat.internal.example/secret"},
            text="",
            close=lambda: None,
        )

    monkeypatch.setattr(mod, "_http_get_pinned", redirect_to_cgnat)
    with pytest.raises(ValueError, match="non-public"):
        mod.fetch_and_clean_transcript("https://grounding.example/jump", retry_backoff_seconds=0.0)

    def endless_redirect(clean_url, hostname, pinned_ip, port, *, headers, timeout=30):
        del clean_url, hostname, pinned_ip, port, headers, timeout
        return SimpleNamespace(
            status_code=301,
            headers={"Location": "https://ir.company.example/loop"},
            text="",
            close=lambda: None,
        )

    monkeypatch.setattr(mod, "_http_get_pinned", endless_redirect)
    with pytest.raises(RuntimeError, match="max redirects"):
        mod.fetch_and_clean_transcript("https://grounding.example/jump", retry_backoff_seconds=0.0)
