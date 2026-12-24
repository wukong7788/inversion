---
name: code-review
description: Institutional-grade code review for Inversion. Enforces AGENTS.md invariants across Open-Core omdo boundaries (strict data/privacy isolation), Living Verifiable Research Graph gates, First-Principles × Inversion Red-Team isolation, strict TypeScript/React Router SSR, modular cohesion, Electron safety, and deterministic validation.
---

# Code Review Skill (`code-review`)

Rigorous, high-signal code review tailored for **Inversion**. Enforces [`AGENTS.md`](../../../AGENTS.md) and [`docs/MIGRATION_BLUEPRINT.md`](../../../docs/MIGRATION_BLUEPRINT.md) (and `docs/SPECS.md` once established).

## When to Use

- User asks for a code review (`"review"`, `"code review"`, `"CR"`, `"审查当前代码改动"`, `"检查改动是否有隐患"`), pre-commit review, or migration/architecture diff audit across Python, TypeScript/React Router, Electron, or Skills.
- **Mandatory pre-commit gate (`AGENTS.md` §4)**: Before any authorized non-trivial code commit, run this audit inside an isolated, read-only subagent (never self-review in the author's own context), routing `Gemini Hydrogen (High)` for simple/localized changes and `Gemini Neon (High)` for complex, cross-surface, architecture, quant/DCF, SSR, or Electron IPC/security changes. Clear all P0 blockers and resolve or explicitly dispose of P1 findings before committing; localized fixes resolving those findings (with all validation gates green) do not require a second review round unless broad new modules or architecture changes are introduced.

---

## Workflow

1. **Scope & Pre-Scan**: Inspect `git status --short`, `git diff --numstat`, and target diff (`--cached`, `HEAD~1`, or file list). Separate unrelated dirty files from the review target, then run [references/checklist.md § Automated Pre-Scan](./references/checklist.md#6-automated-pre-scan-commands).
2. **Large-File Discipline (>800 lines)**: Do not read giant files top-to-bottom blindly; read diff hunks, enclosing functions, and boundary contracts (`preload.js`, `*.server.ts`, `DataProvider`, exported schemas) first, expanding only to trace shared state or concurrency.
3. **Deterministic Validation Gates**: Run the non-browser gates matching existing touched surfaces (never weaken gates to make them pass):

| Touched Surface | Required Gate Command | Notes |
| :--- | :--- | :--- |
| **Docs / Harness / Skills** | Path/hygiene inspection + `git diff --check` | Run `bun run check:harness` once wired |
| **Frontend / TS** (non-behavioral) | `cd frontend && bun run check:quick` | `oxfmt`, `oxlint`, `react-router typegen && tsc --noEmit` |
| **Frontend Behavior / Routes / UI** | `cd frontend && bun run check` | Adds Vitest unit suite + client/SSR `vite build` |
| **Python / Research Engine** | `uv run --extra dev pytest tests/...` | Python 3.12 via `uv`/`.venv`; compile/import smoke + `FixtureProvider` dry run |
| **Electron / IPC / Lifecycle** | `cd electron && bun run test` + `node --check` | Report sandbox `EPERM` accurately if loopback/spawn is restricted |

4. **Deep Five-Pillar Audit**: Audit diff, callers, and new tests against the 5 pillars below (concrete patterns in [references/checklist.md](./references/checklist.md)).
5. **Report**: Output via [references/review_template.md](./references/review_template.md) — keep pre-Findings context to **a single summary line** (verdict + gates/pillar overview, no multi-table preamble before `Findings & Recommendations`); omit empty severity tiers, and if nothing is found emit only the verdict/gate line plus the clean banner.

---

## Five-Pillar Audit Criteria

### Pillar 1: Quant Correctness, Verifiable Research Graph & Test Integrity
- **No Look-Ahead & Timestamp Purity**: Decisions consume only data `<= as_of`; freshness/"Last Updated" uses source observation timestamps (`America/New_York` for US defaults), never execution time (`datetime.now()` / `new Date().toISOString()`).
- **Precision & Ratio Boundary**: Balances, fees, settlement, and accounting amounts use integer minor units or `Decimal` with explicit rounding; analytics use IEEE-754 floats with finite checks (`NaN`/`Inf` rejection) and explicit tolerances. Convert ratio vs. percent once at a named boundary; LLMs never compute Reverse-DCF, YoY, or TTM by mental math.
- **Four-Way Claim Isolation & Verification Gates**: Strictly isolate `fact`, `management_statement`, `calculation`, and `inference` (`evidence-index/v2`). Quote-anchored summaries match SHA256-fingerprinted sources (`earnings_context`); GAAP claims reconcile against `omdo` SEC canonical actuals (`earnings_fact_check`); `< 10%` revenue-share pillars cannot be S-tier (`thesis-contract/v3`); `logic-chain/v1` requires quantitative `kill_switches` and observable leading signals (reject generic macro/competition clichés).
- **No Silent Substitution, Swallowed Errors & Vectorization**: Preserve `EMPTY`/`MISSING`, `TRANSIENT_FAILURE`, and `PERMANENT_FAILURE`; reject proxy fallbacks, bare `except Exception: pass`, and `iterrows()`/nested loops over large scans.
- **Test Integrity (Anti-Mock-Hollowing)**: Verify tests exercise real boundaries (`0`, `NaN`, empty inputs, failure paths) and deterministic verification gates rather than mocking away the system under test or relaxing tolerances.
- **Economic Invariants, Stress Regimes & Real-Data Dogfooding**: Audit valuation/DCF/factor formulas for steady-state corporate finance identities (e.g., terminal reinvestment converging to `g / ROIC`, never freezing peak CapEx minus D&A into perpetuity), directional monotonicity, and order-of-magnitude sanity bounds. Require stress-regime tests (`CapEx/Rev > 30%`, negative OPM, net debt) rather than moderate steady-state fixtures alone, and verify new formulas/charts against real live-company data before merge.

### Pillar 2: Open-Core `omdo` Boundary, Privacy Isolation & First-Principles Engine
- **Open-Core Data Boundary**: Reject any import, dependency, URL, or reference to private ETL backends, legacy local DB warehouses, or local generation leases/GC. All external market/SEC/news/supply-chain/13F data must flow through the typed `DataProvider` boundary (`OmdoProvider` / `FixtureProvider` / BYOK protocol).
- **Strict Privacy Isolation**: Personal holdings, IBKR account state, Moomoo scans, option orders, API keys, and private notes stay in Git-external `userData` and MUST NEVER leak into Git, default prompts, or opt-in `omdo` research publish payloads.
- **First-Principles × Inversion Pipeline Integrity**: Enforce information isolation in `Stage 0` (`reverse_expectations.py`) and `Stage 1` (primary data only — no sell-side consensus contamination), enforce `NO_EDGE` output in `Stage 2` when no variant perception exists, and enforce isolated context in `Stage 3` Red-Team Pre-Mortem (**default**: Agy dual independent Subagents `Builder` vs `Red-Team`; **optional**: Agy vs Codex cross-CLI — never self-critiquing in the same context).

### Pillar 3: Frontend (`Agent Alpha` / `Ticker Graph`), React Router SSR & Modular Cohesion
- **6-View Scope Guard**: Keep UI converged on `/` (**Agent Alpha** + right-side **Ticker Graph** drawer), `/screener` (**Screener & Watchlist**), `/graph` (**Ticker Graph**), `/schedule` (**Schedule & Pipelines** + batch draft approval), `/skills` (**Playbooks & Skills**), and `/settings` (**Settings & Connectors**). Reject re-introduction of CN ETFs, 5-Tab US ETFs, TradingView embeds, or local ETL dashboards.
- **Strict TypeScript & `unknown` Validation**: Zero unjustified `any`, `as any`, `@ts-ignore`, `@ts-nocheck`; external `omdo`, IPC, and Agent card payloads (`implied-bar-card`, `hurdle-matrix-card`, `logic-chain-card`, `redteam-card`, `option-card`) enter as `unknown` and are runtime-validated.
- **React Router SSR, Purity & Resource Cleanup**: Generated `Route.*` types, plain JSON-serializable loader returns, server-only IO in `*.server.ts`; never branch initial SSR render on `localStorage`/`window`/`Date.now()`/`Math.random()`; keep `setState(prev => ...)` updaters pure; clean up `AbortController`, timers, listeners, and `URL.revokeObjectURL`.
- **Modular Cohesion & Ratchet**: Judge by responsibility cohesion rather than arbitrary line splits; flag **P1** when a change mixes unrelated concerns (UI + parsing + math/storage) or adds **>100 net lines** of unextracted responsibility to an already oversized file (>800 `.tsx` or >1,000 module lines).
- **Reuse, Charts & Confirmations**: Reuse `frontend/app/components/ui/` (no business logic inside); preserve light/dark semantic tokens; Lightweight Charts uses `CrosshairMode.Normal` and `yyyy-MM-dd`; destructive actions require explicit confirmation (scope, reversibility, resulting state).

### Pillar 4: Electron Runtime, Subagent Orchestration & Broker Safety
- **Process Lifecycle, Sandbox & Cross-Workspace ESM**: Keep `electron/main.js` thin; single instance; kill only owned child processes; keep context isolation, renderer sandboxing, `nodeIntegration: false`, origin checks, CSP, and `127.0.0.1` SSR binding intact. Shared pure helpers between `electron/` and `frontend/` MUST use zero-dependency `.mjs` ESM (`electron/lib/*.mjs`, no top-level `await`), never CommonJS `.js` imported into `frontend/`.
- **Credentials & Storage Paths**: Secrets stay in `userData/integration-settings.json` (`0600`) + `safeStorage` (`*Async` preferred); IPC exposes masked status only and stays aligned across `electron/lib/*.{js,mjs}`, `electron/preload.js`, and `frontend/app/types/global.d.ts`. Mutable state uses `userData`; packaged assets use `process.resourcesPath`; missing Python never blocks read-only startup.
- **Subagent Isolation & Broker Safety**: Verify Builder/Red-Team Subagent context isolation and audit logging in `agent-runtime.js`. Non-chat broker diagnostic/snapshot paths remain strictly read-only; **Agent Alpha** exposes OAuth-authorized order-workflow tools on enabled broker MCP connectors (IBKR `create_order_instruction` staging; Longbridge and Robinhood official MCP order tools) and Moomoo CLI account/order/sim trading commands on explicit user intent, while auth/config mutations and non-order fund transfers remain blocked.

### Pillar 5: Toolchain, Skill Hygiene & Open-Source Cleanliness
- **Bun & Python Exclusivity**: `bun.lock` only (never npm/yarn/pnpm/`bun.lockb` or manual lock edits); Python 3.12 via `uv run` / `.venv/bin/python`.
- **Open-Source Cleanliness & Skill Encapsulation**: Zero developer-local `rtk` references in code, skills, or docs; zero hardcoded personal paths (`/Users/...`), personal positions, or private configs; skill scripts live under `.agents/skills/<name>/scripts/` (`.agent` symlinks to `.agents`).
- **Git & Diff Hygiene**: No leftover `console.log`, `debugger`, `print()`, or stray temp scripts outside `tests/temp/` / `frontend/tests/temp/`. On authorized commit/release reviews only, verify `CHANGELOG.md`, root `package.json`, and `bun run sync-version`.

---

## Severity Classification

| Level | Criteria |
| :--- | :--- |
| **P0 (Blocker)** | Invariant violations, secret/personal-position/private-backend leaks, broken SEC/SHA256 verification gates, broken Red-Team context isolation, look-ahead bias, precision/unit bugs, silent failure masking, SSR/IPC security crashes, mock-hollow/weakened tests, or failing gates |
| **P1 (Warning)** | Missing `unknown` validation, SSR hydration mismatch, impure state updater, leaked timers/listeners, missing destructive confirmation, duplicated logic, non-orchestration code in `main.js`, legacy view scope creep, or **oversized-file ratchet / responsibility bloat** (>100 net lines mixed into >800/>1,000-line files) |
| **P2 (Suggestion)** | Minor readability, missing docstrings/edge-case tests, or non-blocking polish |

## References

- [Checklist & Pre-Scan Commands](./references/checklist.md)
- [Standard Review Template](./references/review_template.md)
