---
name: omdo
description: Query Point-in-Time SEC EDGAR financial statements, 20-F ADR ratios, N-PORT fund holdings, Form 8-K events, Form 13F institutional holdings, and run Decimal claim audits via OMDO MCP (https://omdo.dev/mcp) and REST API.
---

# OMDO — Verifiable Point-in-Time SEC Financial Facts & Claim Audit

Use OMDO (`https://omdo.dev`) when researching US-listed equities, ADRs (`20-F`), ETFs/funds (`N-PORT`), historical backtests, or auditing financial claims against official SEC EDGAR filings.

## Core Rules

1. **Never treat `MISSING` as `0`**: If a metric is `null` with `status: "MISSING"`, report it explicitly as unavailable in that filing rather than imputing zero.
2. **Respect Point-in-Time (`as_of`)**: Always pass `as_of` (`YYYY-MM-DD` or ISO-8601 UTC) for historical analysis or backtesting so only filings with `accepted_at <= as_of` are returned.
3. **Always cite provenance**: Include `accession_number`, `accepted_at_utc`, `xbrl_tag`, `fx_status`, `adr_ratio_status`, and `sec_edgar_url` from tool outputs.
4. **Verify numbers before publishing**: Call `audit_financial_claim` (or `POST /v1/audit/claim`) before outputting key financial figures in memos or models.

## Connect via Streamable HTTP MCP

Endpoint: `https://omdo.dev/mcp` (stateless Streamable HTTP).
Auth header: `X-API-Key: <OMDO_API_KEY>` (or `Authorization: Bearer <OMDO_API_KEY>`). Get a free 500 req/mo key at `https://omdo.dev/dashboard/`.

```json
{
  "mcpServers": {
    "omdo": {
      "type": "streamable-http",
      "url": "https://omdo.dev/mcp",
      "headers": {
        "X-API-Key": "YOUR_OMDO_API_KEY"
      }
    }
  }
}
```

## Available MCP Tools (11 Tools)

- `get_company_snapshot`: Latest FY, trailing 4 quarters, strict 4Q TTM, 27 ratios, optional `share_price` BYOK valuation, ADR info, and QC alerts.
- `get_financials_pit`: Historical annual/quarterly SEC statements strictly bounded by `accepted_at <= as_of`.
- `get_restatements_and_qc`: `10-K/A` & `10-Q/A` restatement diffs and accounting identity QC flags.
- `compare_peers`: Side-by-side USD-normalized comparison across up to 10 symbols (`period=annual|quarterly|ttm` and optional `prices` BYOK dict).
- `get_fund_holdings_nport`: ETF/mutual fund portfolio holdings and weights (`SPY`, `QQQ`, `SMH`, etc.).
- `get_security_holders_nport`: Reverse institutional N-PORT fund ownership lookup by ticker.
- `get_company_events_8k`: PIT-bounded Form `8-K` / `8-K/A` event metadata flagging `Item 4.02` (`has_non_reliance`) and `Item 2.02` (`has_earnings_release`).
- `get_institutional_holdings_13f`: Form `13F-HR` institutional manager holdings with `13F-HR/A` amendment precedence, exact `Decimal` QoQ share diffs, and zero CUSIP exposure.
- `get_security_institutional_holders_13f`: Reverse Form `13F-HR` institutional ownership lookup by ticker with QoQ changes and `as_of` cutoff.
- `get_recent_filings`: Recent SEC EDGAR filing feed ordered by `accepted_at` UTC.
- `audit_financial_claim`: Deterministic `Decimal` claim check returning `MATCH`, `SCALE_MISMATCH`, `SIGN_MISMATCH`, `MISMATCH`, `MISSING_IN_FILING`, `FILING_NOT_FOUND`, or `UNKNOWN_ENTITY`.

## REST API v1.1 Split Statements, Ratios, 8-K Events, 13F Holdings & BYOK Valuation

Base URL: `https://omdo.dev` (same `X-API-Key` / `Authorization: Bearer` header and shared monthly quota as `/mcp`):

- `GET /v1/companies/{symbol}/income-statements`: 13 Income Statement fields (`period=annual|quarterly|ttm`).
- `GET /v1/companies/{symbol}/balance-sheets`: 15 Balance Sheet fields (`period=annual|quarterly`; `ttm` is unsupported).
- `GET /v1/companies/{symbol}/cash-flows`: 8 Cash Flow fields (`period=annual|quarterly|ttm`).
- `GET /v1/companies/{symbol}/ratios`: 27 pure SEC-derived ratios (`period=ttm|annual|quarterly`) + optional `share_price` BYOK valuation.
- `GET /v1/companies/{symbol}/events`: PIT-bounded Form `8-K` / `8-K/A` events for a company (`item`, `has_non_reliance`, `has_earnings_release`, `accepted_at_utc`).
- `GET /v1/events/8k`: Market-wide Form `8-K` feed filtered by `item=4.02,2.02`, `symbol`, `amendments_only`, and `as_of`.
- `GET /v1/institutions/search`: Search Form `13F-HR` institutional managers by name or 10-digit CIK.
- `GET /v1/institutions/{manager}/holdings`: Form `13F-HR` holdings with `13F-HR/A` precedence, exact `Decimal` QoQ diffs (`prev_shares`, `shares_change`, `shares_change_pct`, `position_action`), and ticker/CIK/issuer identity (no raw CUSIP).
- `GET /v1/securities/{ticker}/institutional-holders`: Reverse Form `13F-HR` institutional holders lookup with QoQ changes and `as_of` bounds.
- BYOK valuation options: pass `share_price` on `/snapshot` or `/ratios` (and MCP `get_company_snapshot`), `prices=AAPL:248.50,MSFT:442.10` on `GET /v1/peers/compare` (or `prices` dict on MCP `compare_peers`), or `prices: {"AAPL": "248.50"}` on `POST /v1/batch/snapshots`. Responses set `Cache-Control: private, no-store` and skip valuation on unverified 20-F ADR records.

## Docs & Discovery

- Agent Index: `https://omdo.dev/llms.txt`
- Full Reference: `https://omdo.dev/llms-full.txt`
- OpenAPI 3.1 Spec: `https://omdo.dev/openapi.json`
- Interactive Docs: `https://omdo.dev/docs/mcp/`
