# Inversion Code Review — Standard Report Template

Keep everything before Findings to a single compact overview line (no multi-section preambles or large Gate/Pillar tables before Findings). Always omit empty P0/P1/P2 tiers.

```markdown
# 🛡️ Code Review Report

**Verdict**: `✅ LGTM` | `⚠️ CHANGES_REQUESTED` | `❌ BLOCKED` · **Target**: `<target>` · **Findings**: `P0: X | P1: Y | P2: Z`

**Summary & Gates**: 1–2 句概括审查结论、非零门禁结果（如 Frontend/Python/Electron pass counts 与跳过原因）及五支柱整体情况（含 Open-Core / 隐私隔离核验）。

## Findings & Recommendations

*(If zero P0/P1/P2 issues exist, output ONLY the banner below and omit `### P0 / P1 / P2` and `## Next Steps`):*
> ✅ **未发现阻断性或建议问题 (No P0 / P1 / P2 issues detected)**.

*(Otherwise, include ONLY severity sections that have findings):*

### 🔴 P0: Blockers (Must Fix)
#### [P0-1] Title
- **Location**: `path/to/file.ts:L12-L25`
- **Pillar & Rule**: `Pillar X` · `AGENTS.md` / `docs/MIGRATION_BLUEPRINT.md`
- **Root Cause**: Why this breaks invariants, Open-Core boundaries, verification gates, or runtime safety.
- **Suggested Fix**: Concrete diff or module extraction direction.

### 🟡 P1: Warnings (Strongly Recommended)
#### [P1-1] Title
- **Location**: `path/to/file.py:L40-L48`
- **Pillar**: `Pillar X`
- **Root Cause**: ...
- **Suggested Fix**: ...

### 🟢 P2: Suggestions
- `path/to/file.ts:L88`: Concise suggestion.

## Next Steps
- [ ] Fix P0/P1 findings (if any) and re-run affected validation gates.
```
