# Changelog

All notable changes to **Inversion** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-20

### Added
- **Clean-Room Open-Core Skeleton**: Built Inversion as a modular Open-Core Monorepo (`src/data_provider/`, `data/`, `strategies/`, `electron/`, `frontend/`, `.agents/skills/`) backed by typed `DataProvider` boundaries (`OmdoProvider` + `FixtureProvider`).
- **`DataProvider` Abstraction**: Added `OmdoProvider` (HTTP gateway client), `FixtureProvider` (offline deterministic JSON fixtures), and strict `ProviderStatus` states (`OK`, `EMPTY`, `MISSING`, `UNSUPPORTED_FORM`, `TRANSIENT_FAILURE`, `PERMANENT_FAILURE`).
- **Verifiable Research Graph Core**: Migrated and adapted `thesis.py`, `evidence_index.py`, `earnings_context.py`, `earnings_fact_check.py`, `saas_research.py`, `bigtech_research.py`, and `sector_metrics.py` onto `DataProvider` and `INVERSION_DATA_DIR`.
- **Converged 4-View Frontend (`frontend/`)**: Focused UI on `/` (**Agent Alpha** + right-side **Ticker Graph** drawer), `/graph` (**Ticker Graph**), `/skills` (**Playbooks & Skills**), and `/settings` (**Settings & Connectors**).
- **Agent Alpha Electron Runtime (`electron/`)**: Lightweight runtime with sandboxed preload, `0600` + `safeStorage` credential storage, `omdo` / AI / IBKR / Moomoo read-only configuration, and PKCE IBKR MCP bridge staging (`create_order_instruction` with `REVIEW_AND_APPROVE` gating).
- **Harness & Hygiene Gates (`scripts/`)**: Added Open-Core hygiene scanner (`bun run check:harness`), cross-workspace `.mjs` ESM enforcement (`check-cross-workspace-esm.mjs`), and Node syntax checker (`check-electron-syntax.mjs`).

### Changed
- Upgraded repository toolchain to **Bun 1.5.0** across root, `electron/`, and `frontend/` while keeping Electron (`^45.2.1`) and Python `3.12` (`uv`).

### Fixed
- Hardened IBKR non-chat settings (`readIbSettings()` field allowlist, `allowOrders: false` enforcement on `ib:listMcpTools` / `ib:callMcpTool`) and `AgyRunner` child-process env stripping, prompt log redaction, and `SIGTERM` -> `SIGKILL` cleanup.
- Fixed `/` starred-ticker submission format mismatch with `/api/starred`, added CSRF `Origin` + path-traversal validation to `/skills` / `toggleSkillStatus`, blocked protocol-relative `//` links in `resolveSafeHref`, and made `Sidebar` state updaters pure.
- Eliminated look-ahead period/close fallbacks in `FixtureProvider.get_sec_canonical_quarter` and `batch_scanner.py`, enforced finite `Decimal` & timestamp checks in `earnings_fact_check.py` and `short_term_options`, and expanded Open-Core hygiene regex/directory coverage.
