# Inversion Agent Constitution

## 1. Instruction routing

Precedence: current user scope → `AGENTS.md` → `docs/SPECS.md` (during Phase 0–1 migration, [the Migration Blueprint](docs/MIGRATION_BLUEPRINT.md)) → domain docs/skills → plans/history.

Before code changes, inspect `git status --short` and preserve unrelated edits. Keep work converged on **Inversion** (**Agent Alpha** `/` + **Ticker Graph** `/graph` + `omdo`-backed Open-Core architecture). Default to concise Chinese (中文): lead with outcome, one-line passing validation (expand only on failure or request), and material limits.

## 2. Project-wide invariants

### Toolchain and open-source cleanliness

- Bun is the only JS package manager and script launcher (`bun.lock`; reproducible installs use `bun ci`; no npm, Yarn, pnpm, or `bun.lockb`; never hand-edit lockfiles). Do not force Node-declared CLIs, Electron, React Router SSR, Vite, Vitest, or Playwright onto the Bun runtime without separate compatibility evidence.
- Python uses Python 3.12 via `uv run` or `.venv/bin/python`, never system Python. Keep test-only tools in `dev` extras.
- Never depend on, invoke, or document developer-only CLI proxies inside Inversion runtime code, packaged scripts, Agent Alpha prompts, or project skills/docs.
- Root `package.json` owns the release version; propagate changes with `bun run sync-version` once workspaces are scaffolded.
- Skill scripts live under `.agents/skills/<skill-name>/scripts/` (`.agent` symlinks to `.agents`), never scattered in top-level `data/` or `scripts/`.

### Open-Core boundary (`omdo` API first) & privacy isolation

- **Open-Core Data Boundary**: Inversion MUST NEVER import, depend on, bundle, or reference closed-source ETL backends, external scraping packages, or legacy local SQL/embedded analytical warehouses.
- All external SEC, 13F, 8-K, FX, and BYOK valuation data enter through `DataProvider` (`OmdoProvider` backed by `https://omdo.dev` HTTP/MCP + `FixtureProvider` for offline deterministic tests); on-demand US daily bars and spot prices use the encapsulated client-side `YFinanceMarketProvider` (never SEC actuals or local warehouses), and NYSE sessions use deterministic local `xnys_calendar.py`.
- Preserve distinct `EMPTY`/`MISSING`, `TRANSIENT_FAILURE`, and `PERMANENT_FAILURE` states — never silently substitute proxies or swallow upstream failures behind empty returns.
- **Strict Local-vs-Publishable boundary**: Personal holdings, IBKR account state, Moomoo scans, option orders, API keys, and private notes live strictly in Git-external `userData` and MUST NEVER enter default prompts, Git, or `omdo` research publish payloads. Only explicitly opt-in, anonymized public research graph artifacts may sync back to `omdo`.

### Living Verifiable Research Graph & quantitative correctness

- **Four-way claim isolation**: Strictly separate `fact`, `management_statement`, `calculation`, and `inference` (`evidence-index/v2`). Unverified commentary or call summaries never overwrite or impersonate SEC canonical facts; LLMs never do mental math for financial ratios, YoY/TTM, or Reverse-DCF.
- **Deterministic verification gates**: Quote-anchored transcripts require continuous byte-matched excerpts against SHA256-fingerprinted sources (`earnings_context`); GAAP claims require deterministic reconciliation against `omdo` SEC canonical actuals (`earnings_fact_check`); pillars with `< 10%` revenue share cannot be rated S-tier (`thesis-contract/v3`); published logic chains (`logic-chain/v1`) must include quantitative `kill_switches` and observable leading signals (reject generic macro/competition clichés).
- **Quantitative rigor**: No look-ahead (`<= as_of`); never silently substitute assets, inputs, thresholds, or strategy definitions; monetary/accounting amounts use integer minor units or `Decimal` with explicit rounding; statistical analytics use finite-checked IEEE-754 doubles (`NaN`/`Inf` rejection) with explicit tolerances; convert ratio vs. percent once at a named boundary; freshness/"Last Updated" uses source observation timestamps (`America/New_York` for US defaults), never execution time. Heavy scans use vectorized pandas/NumPy or equivalent exact algorithms. Valuation/DCF and factor models MUST satisfy steady-state corporate finance identities (e.g., terminal reinvestment converges to `g / ROIC` rather than freezing peak CapEx minus D&A into perpetuity), directional monotonicity, and order-of-magnitude sanity bounds.

### First-Principles × Inversion Red-Team engine

- **Information isolation (Stage 0–1)**: `Stage 0` (`reverse_expectations.py` Implied Bar) and `Stage 1` (First-Principles atomic decomposition) consume primary data only — never contaminate them with sell-side commentary or web-search consensus summaries.
- **Variant Perception Gate (Stage 2)**: When no concrete structural mismatch beats the Stage 0 Implied Bar, force output `NO_EDGE` rather than fabricating conviction.
- **Isolated Red-Team context (Stage 3)**: Pre-Mortem attacks MUST run in an isolated context — **default primary mode**: Agy dual independent Subagents (`Builder Subagent` vs isolated `Red-Team Subagent`); **optional enhancement mode**: Agy vs Codex cross-CLI/cross-model — never self-critiquing inside the Builder's same context window.

### Frontend and UI (`Agent Alpha` & `Ticker Graph`)

- Product scope stays strictly converged on 6 core views: `/` (**Agent Alpha** + right-side **Ticker Graph** drawer), `/screener` (**Screener & Watchlist**), `/graph` (**Ticker Graph**), `/schedule` (**Schedule & Pipelines** + batch draft approval), `/skills` (**Playbooks & Skills**), and `/settings` (**Settings & Connectors**). Do not re-introduce CN ETFs, 5-Tab US ETF dashboards, TradingView embeds, or local ETL dashboards.
- React Router runs Framework Mode with SSR and strict TypeScript: generated `Route.*` types, plain JSON-serializable loader returns, server-only IO in `*.server.ts`. External `omdo`/IPC/Agent card JSON (`implied-bar-card`, `hurdle-matrix-card`, `logic-chain-card`, `redteam-card`, `option-card`) enters as `unknown` and is runtime-validated (zero `any`, `@ts-ignore`, `@ts-nocheck`).
- Preserve SSR hydration purity (never read `localStorage`, `window`, `Date.now()`, or `Math.random()` during initial render), pure `setState(prev => ...)` updaters, and cleanup of `AbortController`, timers, listeners, and object URLs.
- Reuse `frontend/app/components/ui` shadcn/ui primitives (zero business logic inside), preserve light/dark tokens, follow [DESIGN.md](DESIGN.md) for visual hierarchy, `max-w-5xl` reading cadence, flat hairline containment (no box-in-box clutter), and progressive disclosure; Lightweight Charts uses `CrosshairMode.Normal` and `localization.dateFormat = "yyyy-MM-dd"`, and destructive actions require explicit confirmation (scope, reversibility, resulting state).
- Modular cohesion & ratchet: judge by responsibility cohesion; extract before mixing unrelated concerns or adding >100 net lines of unextracted logic to >800-line `.tsx` or >1,000-line modules.

### Electron and operational safety

- `electron/main.js` is a thin composition layer; managers live in `electron/lib/`. Shared pure helpers between `electron/` and `frontend/` MUST use zero-dependency `.mjs` ESM (`electron/lib/*.mjs`, no top-level `await`), never CommonJS `.js` imported into `frontend/`.
- Embedded SSR binds `127.0.0.1`; keep single-instance ownership, kill only owned child processes, and enforce context isolation, renderer sandboxing, `nodeIntegration: false`, origin checks, CSP, and encrypted `0600` credentials via `safeStorage` (`*Async` preferred; IPC exposes masked status only). Mutable runtime data lives under `userData`; packaged assets resolve from `process.resourcesPath`; missing Python must not block read-only startup.
- Optional broker connectors (IBKR / Longbridge / Robinhood MCP & Moomoo CLI): non-chat broker settings/snapshot/diagnostic paths remain strictly read-only; **Agent Alpha** exposes OAuth-authorized order-workflow tools on enabled broker MCP connectors (IBKR `create_order_instruction` staging; Longbridge and Robinhood official MCP order-placement/modification/cancellation tools, relying on broker-side App confirmation / Agentic account isolation) and Moomoo CLI account/order/sim commands (`moomoo account`, `moomoo position`, `moomoo order` with preview/`--execute` confirmation, `moomoo sim`) on explicit user intent, while auth/config mutations and non-order account/funds transfers (transfers, withdrawals, deposits, credential/settings changes) remain blocked.

## 3. Validation contract

During Phase 0–1 bootstrapping, run the gates matching surfaces that exist in the repo; never pass gates by deleting tests, weakening TS/linters, mocking away core logic, or bypassing security/lifecycle checks.

| Surface | Required default validation |
| --- | --- |
| Docs / harness / skills | Referenced path/command inspection; Open-Core hygiene grep; `git diff --check` (`bun run check:harness` once added) |
| Frontend (non-behavioral / TS) | `cd frontend && bun run check:quick` (`oxfmt`, `oxlint`, `react-router typegen && tsc --noEmit`) |
| Frontend (behavior / routes / SSR / UI) | `cd frontend && bun run check` (adds Vitest unit suite + client/SSR `vite build`); targeted E2E only when authorized |
| Python / research engine / verification gates | Relevant `uv run --extra dev pytest ...`; compile/import smoke; offline `FixtureProvider` dry run |
| Quant / research contracts | Determinism, tolerance, look-ahead, claim-isolation, economic-invariant & stress-regime tests (peak CapEx, negative OPM, net debt), verification gates, and real-data sanity dogfooding on formula/chart changes |
| Electron IPC / lifecycle | `cd electron && bun run test`; `node --check`; frontend build; unpacked packaging when resources change |
| Release | All affected gates; `CHANGELOG.md`; version sync; explicit user authorization before commit/push/sign/distribute |

`bun run check:full` / Playwright E2E is user-opt-in unless reproducing a browser-specific defect; report skipped browser gates explicitly.

## 4. Git, release, and documentation

- Do not commit, push, release, sign, or distribute unless explicitly requested. Before authorized commits, inspect `git status`, diff, and recent history; stage only intended files and report the commit hash.
- **Mandatory pre-commit independent review**: Before any authorized non-trivial code commit, run an isolated, read-only independent `code-review` subagent (`.agents/skills/code-review/SKILL.md`) — never self-review in the author's own context — and clear all P0 blockers and resolve or explicitly dispose of P1 findings before committing. Route reviewer model by complexity: `Gemini Hydrogen (High)` for simple, localized changes; `Gemini Neon (High)` for complex, cross-surface, architecture, quant/DCF, SSR, or Electron IPC/security changes. Localized fixes that directly address findings from that review (once all validation gates pass) do not require a second review round unless they introduce broad architectural changes or new modules. Trivial typo/comment-only or pure doc-only commits may skip unless requested.
- Update `AGENTS.md` on invariant changes, `docs/MIGRATION_BLUEPRINT.md` or `docs/SPECS.md` on architecture/contract changes, and `README.md` on user-facing install/API changes. Keep temporary scripts in `tests/temp/` or `frontend/tests/temp/`.
