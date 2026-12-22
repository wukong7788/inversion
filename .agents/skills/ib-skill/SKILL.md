---
name: ib-skill
description: Use Inversion's read-only IBKR status and account snapshot commands. Trading and standalone quote/order actions are not implemented here.
---

# Inversion IB Adapter

Read the local shared `ib-skill` (`~/.codex/skills/ib-skill/SKILL.md`, if present) before
broker operations. This file owns only the project mapping. If a shared skill
is unavailable, report the missing dependency; do not copy another project's
commands or enable account mutations. Project AGENTS.md remains authoritative.

## Implemented capability

Run from the Inversion repository root with its Python 3.12 environment:

```bash
./.venv/bin/python data/ib_snapshot.py status --env paper
./.venv/bin/python data/ib_snapshot.py snapshot --env paper
```

`status` returns connection and selected-account metadata. `snapshot` adds
account summary and portfolio positions. Both use short-lived connections and
disconnect afterward; neither submits or cancels orders. These commands contact
the broker and can expose account data: run only for the requested observation.

Supported options: `--env paper|live`, `--host`, `--port`, `--client-id`,
`--account`, `--account-allowlist`, `--timeout`. Defaults belong to
`data/ib_snapshot.py`, not the global skill. Resolve the intended connection
from the project's settings; port or `--env` alone is not proof of account mode.
For multiple accounts, select the intended account explicitly rather than
relying on the script's first-account fallback. Do not print credentials or
unnecessary account identifiers.

stdout is JSON and stderr is diagnostic text. Check `ok` and required fields,
not just the exit code: snapshot fetch failures can return `ok: false` without
a nonzero process exit. Missing values are not verified zero balances.

## Unsupported and separate surfaces

- `electron/lib/agent-runtime.js` does not dispatch the Python `ib_snapshot.py` command directly; live Agent Alpha IBKR turns use the configured IBKR MCP connector (`ib-mcp-*`) and enforce explicit `REVIEW_AND_APPROVE` order-staging rules.
- Planned `ib.quote`, `ib.accountSnapshot`, `ib.openOrders`,
  `ib.preflightOrder` and `ib.executeOrder` names are not implemented Agent
  actions. Python `snapshot` is available only through the command above.
- No trading, cancellation or automatic order preflight is exposed by this
  adapter. An options analysis or registration request does not authorize them.

Return the requested observation and any connection, account-selection or data
gap. Do not add a trading probe. Skill validation and CLI help are not Gateway
runtime acceptance.
