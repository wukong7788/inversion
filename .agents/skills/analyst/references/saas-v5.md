# SaaS v5

SaaS v5 retains v4's same-FY financial definitions, inputs, missing-data behavior
and Rule of X 2× formula. The version changes the evidence and judgment chain,
not the formula or a ranking threshold. Keep `saas-v4.md` intact for frozen
replay and comparisons.

除下列证据链和报告识别要求外，分析顺序、已实现公式、摘要补充与缺口、Non-GAAP 边界均直接沿用
[SaaS v4](saas-v4.md) 的“分析顺序”“已实现公式”“摘要补充与缺口”部分。v5 覆盖 v4 的报告识别，
不改变五层分析、同FY Rule of 40 / Rule of X 2×、期间匹配或调整口径要求。

## Required evidence chain

For every material report conclusion, identify it as one of: `fact`,
`management_statement`, `calculation`, or `inference`. Facts and management
statements cite a company-owned source where available, or a captured reliable
full transcript that identifies its publisher, plus a locator. Calculations retain formula,
unrounded inputs, unit and result. Inferences identify the supporting facts or
calculations and state the next observation that could weaken them.

Save `evidence-index.json` beside the report evidence using schema
`evidence-index/v1`:

```json
{
  "schema_version": "evidence-index/v1",
  "framework_version": "v5",
  "sources": [{"id": "SOURCE-ID", "url": "https://…", "locator": "10-K p. 42", "status": "source_linked"}],
  "inputs": [{"id": "INPUT-ID", "source_ids": ["SOURCE-ID"], "value": "123.45", "unit": "USD"}],
  "calculations": [{"id": "CALC-ID", "formula": "CFO - abs(CapEx)", "input_ids": ["INPUT-ID"], "result": "100", "unit": "USD"}],
  "claims": [{"id": "SYMBOL-THESIS", "type": "inference", "source_ids": ["SOURCE-ID"], "input_ids": ["INPUT-ID"], "calculation_ids": ["CALC-ID"]}]
}
```

`url` may be replaced with `path` for a local cached provider record; never
invent a provider URL. `status` is one of `source_linked`,
`filing_index_linked`, `provider_record`, `cached_snapshot`, or `needs_review`.
`filing_index_linked` means the filing and XBRL locator are identified but the
report did not independently verify a page anchor. Use Decimal strings for
accounting inputs.
The index validates reference structure; it does not establish source truth,
semantic interpretation, or future investment outcomes.

Put a hidden `<!-- claim:SYMBOL-THESIS -->` marker next to a material
conclusion and retain a readable evidence link. Validate before delivery:

```bash
uv run python data/evidence_index.py "$DATA_DIR/earnings/evidence/REPORT_ID/evidence-index.json" --report "$DATA_DIR/earnings/reports/analyst/REPORT_V5_DATE.md"
```

## Report identification

Title contains `SaaS v5`, filename contains `_V5_`, and frontmatter has
`framework: saas`, `framework_version: v5`, and the evidence-index path. A
controlled v4/v5 comparison uses the same frozen snapshot and states plainly
whether inputs or formulas changed. Do not call stale prices current.
