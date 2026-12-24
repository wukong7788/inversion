# Inversion Code Review — High-Signal Checklist & Pre-Scan

Project-specific pitfalls and exact verification patterns across the 5 pillars.

---

## Pillar 1: Quant Correctness, Verifiable Research Graph & Test Integrity

1. **Look-Ahead & Source Timestamps**: Lag features explicitly for open-time decisions; never use `datetime.now()` or `new Date().toISOString()` as market freshness (use source observation timestamps in `America/New_York`).
2. **Precision & Ratio Boundary**: Integer minor units / `Decimal` + explicit rounding for money/settlement/notional; finite-checked floats (`np.isfinite` / `Number.isFinite`) + explicit test tolerances for analytics; convert ratio `[0, 1]` ↔ percentage `0–100` once at a named boundary. Reject LLM mental math for financial ratios, TTM bridges, or Reverse-DCF.
3. **Research Graph Verification Gates**:
   - Four-way claim isolation (`fact`, `management_statement`, `calculation`, `inference`) enforced in `evidence-index/v2`.
   - Call claims match continuous byte excerpts against SHA256-fingerprinted sources; GAAP claims pass `omdo` SEC canonical reconciliation (`earnings_fact_check`).
   - Pillars with `< 10%` revenue share cannot be rated S-tier; `logic-chain/v1` includes quantitative `kill_switches` and observable leading signals (reject generic macro/competition boilerplate).
4. **No Silent Substitution or Swallowed Errors**: Preserve `EMPTY`/`MISSING` vs `TRANSIENT_FAILURE` vs `PERMANENT_FAILURE`; reject proxy fallbacks and bare `except Exception: pass`.
5. **Test Integrity**: Reject tests that mock away the core function or `DataProvider` verification logic without asserting outputs, boundary values (`0`, `NaN`, `Inf`, empty fixtures), and failure paths.
6. **Economic Invariants & Stress-Regime Checks**: For any DCF, valuation, or quantitative factor formula, audit (a) steady-state corporate finance identities (e.g., terminal reinvestment converges to `g / ROIC`, never freezing peak CapEx minus D&A into perpetuity), (b) directional monotonicity and order-of-magnitude sanity bounds (e.g., higher WACC strictly lowers fair value and strictly raises market-implied CAGR; ~20x EV/EBIT under standard WACC cannot require >35% 5Y CAGR), and (c) stress-regime unit tests (peak CapEx >30% of revenue, negative OPM, net debt — never only moderate steady-state fixtures).

---

## Pillar 2: Open-Core `omdo` Boundary, Privacy Isolation & First-Principles Engine

### 2.1 Typed `DataProvider` Boundary & Open-Core Hygiene
- Reject any import, dependency, or reference to private ETL backends, legacy local DB warehouses, or local generation GC.
- All external data must enter through `DataProvider` (`OmdoProvider` / `FixtureProvider` / BYOK protocol).

```python
# ✅ GOOD: Depend on the DataProvider boundary, never provider SDK internals
def load_quarterly_facts(provider: DataProvider, symbol: str) -> CanonicalQuarters:
    return provider.get_sec_quarters(symbol)
```

### 2.2 Strict Privacy Isolation
- Personal holdings, IBKR account state, Moomoo scans, option orders, and API keys stay in Git-external `userData` — never in default prompts, Git fixtures, or opt-in `omdo` publish payloads.

### 2.3 First-Principles × Inversion Pipeline Integrity
- `Stage 0` (`reverse_expectations.py`) & `Stage 1` (atomic decomposition): primary data only; flag **P0** if contaminated with web-search/sell-side consensus.
- `Stage 2` (Variant Perception Gate): outputs `NO_EDGE` when no concrete mismatch beats the Stage 0 Implied Bar.
- `Stage 3` (Red-Team Pre-Mortem): executes in an isolated context (**default**: Agy dual independent Subagents `Builder` vs `Red-Team`; **optional**: Agy vs Codex cross-CLI) — flag **P0** if the Builder context simply critiques itself.

---

## Pillar 3: Frontend (`Agent Alpha` / `Ticker Graph`), React Router SSR & Modular Cohesion

1. **6-View Scope Guard**: Only `/` (`Agent Alpha` + right-side `Ticker Graph` drawer), `/screener` (`Screener & Watchlist`), `/graph` (`Ticker Graph`), `/schedule` (`Schedule & Pipelines` + batch draft approval), `/skills` (`Playbooks & Skills`), and `/settings` (`Settings & Connectors`). Reject legacy CN/US ETF dashboards, TradingView embeds, or local ETL views.
2. **Strict TypeScript & `unknown` Validation**: External `omdo`, IPC, and Agent card JSON (`implied-bar-card`, `hurdle-matrix-card`, `logic-chain-card`, `redteam-card`, `option-card`) enter as `unknown` and are runtime-validated (zero `any`, `as any`, `@ts-ignore`). DB/fs/Node APIs stay in `*.server.ts`; loaders use generated `Route.*` types and return plain serializable objects.

```typescript
// ✅ GOOD: Parse Agent card or omdo payloads from unknown with runtime checks
export function parseLogicChainCard(raw: unknown): LogicChainCard | null {
  if (typeof raw !== "object" || raw === null) return null;
  // validate required fields and finite numbers before rendering
  ...
}
```

3. **SSR Hydration & Pure State Updaters**: Never read `localStorage`, `window`, `Date.now()`, or `Math.random()` during initial render (`useState(...)` init); defer to `useEffect`. Keep `setState(prev => ...)` pure.
4. **Async & Lifecycle Cleanup**: Verify `AbortController`, `setTimeout`/`setInterval`, window/IPC listeners, and `URL.revokeObjectURL` cleanup on unmount/cancellation.
5. **Charts, Confirmations & Modular Cohesion**: Lightweight Charts sets `CrosshairMode.Normal` and `localization: { dateFormat: "yyyy-MM-dd" }`. Destructive actions require explicit confirmation. Flag **P1** when a file mixes unrelated concerns or adds **>100 net lines** of unextracted responsibility to an oversized file (>800 `.tsx` or >1,000 module lines).

---

## Pillar 4: Electron Runtime, Subagent Orchestration & Broker Safety

- **Lifecycle & Paths**: Keep `electron/main.js` thin; kill only owned child processes; mutable data goes in `app.getPath("userData")`, packaged assets in `process.resourcesPath`; embedded SSR binds `127.0.0.1`.
- **Credentials & IPC**: Secrets reside in `userData/integration-settings.json` (`0600`) + `safeStorage` (`*Async` preferred, IPC exposes masked status only). Verify channel parity across `electron/lib/*.{js,mjs}`, `electron/preload.js`, and `frontend/app/types/global.d.ts`.
- **Cross-Workspace ESM**: `frontend/` must NEVER import CommonJS (`module.exports`) `.js` files from `electron/`; shared pure helpers belong in zero-dependency `.mjs` ESM modules under `electron/lib/` without top-level `await` (`electron/preload.js` keeps `sandbox: true` and no local `require`).
- **Subagents & Brokers**: Verify Builder/Red-Team Subagent context isolation and audit logging in `agent-runtime.js`. Non-chat broker paths remain strictly read-only; **Agent Alpha** exposes OAuth-authorized order-workflow tools on enabled broker MCP connectors (IBKR `create_order_instruction` staging; Longbridge and Robinhood official MCP order tools) and Moomoo CLI account/order/sim trading commands on explicit user intent, while auth/config mutations and non-order fund transfers remain blocked.

---

## Pillar 5: Toolchain, Skills & Open-Source Cleanliness

- **Deps**: Bun only (`bun.lock`, no `package-lock.json`/`yarn.lock`/`pnpm-lock.yaml`/`bun.lockb` or manual lock edits); Python 3.12 via `uv` (`pyproject.toml` + `uv.lock`).
- **Skills & Hygiene**: Skill scripts belong under `.agents/skills/<name>/scripts/` (`.agent` symlinks to `.agents`). Zero `rtk` references in code/skills/docs; zero personal paths/positions; no leftover `console.log`, `debugger`, `print()`, or stray temp scripts outside `tests/temp/` / `frontend/tests/temp/`.

---

## 6. Automated Pre-Scan Commands

Run before deep reading (deletion-safe and avoids command substitution):

```bash
# 1. Changed files & net diff line counts
git diff --numstat
git diff --diff-filter=ACMR --name-only

# 2. Code quality & quant anti-pattern scan across added diff lines
git diff -U0 | rg '^\+[^+]' | rg '(@ts-ignore|@ts-nocheck|\bas any\b|:\s*any\b|console\.log\(|iterrows\(|new Date\(\)\.toISOString\(|except\s+.*:\s*pass)'

# 3. Open-Core & privacy hygiene scan across added diff lines
git diff -U0 | rg '^\+[^+]' | rg '(duckdb|pyarrow|rtk\s+proxy|\brtk\b|watchlist_config\.json|data_config\.json|/Users/)'
```
