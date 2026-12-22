---
name: earnings
description: 获取并总结财报电话会议，输出可复用的有原文引用的指引、业务动能和风险摘要；财务数字通过 DataProvider（omdo API / FixtureProvider）获取与对账，缺失时显式标记状态。
---

# Earnings

遵循项目 `AGENTS.md` 与 `DataProvider` 数据契约（`src/data_provider/protocol.py`）。财务实际值统一由 `omdo` API 或离线 Fixture 提供；
电话会原文和来源关联摘要允许抓取与缓存，供 analyst 复用。不要把模型数字回灌 SEC 事实源。

## 流程

1. 确认 `INVERSION_DATA_DIR`（`DATA_DIR`）、标的和真实财季；latest 以已披露事件为准，不能按月份猜 FY。
2. 先查询现有结构化事实与 `earnings/summaries/{SYMBOL}/{SYMBOL}_{PERIOD}.json`。
   已有有效摘要就直接使用。财务缺口通过 `DataProvider`（`OmdoProvider` / `--fixture-dir`）按期间拉取或显式标注缺失，不使用已移除的本地同步脚本。
3. 摘要缺失时，优先已抓取且有 `.source.json` 指纹的原文；否则寻找公司IR或可靠电话会全文。
   抓取后再总结，不把网页标题、搜索摘要或模型记忆写成管理层原话。

```bash
uv run python .agents/skills/earnings/scripts/fetcher.py "$SOURCE_URL" --symbol "$SYMBOL" --period "$PERIOD" -o "$DATA_DIR/earnings/transcripts/$SYMBOL/${SYMBOL}_${PERIOD}.md"
```

抓取器会自动跟随并校验公开 HTTP/HTTPS 重定向（包括 `vertexaisearch` 等检索跳转链接），并在终端打印 `Resolved URL:` 及 `.source.json`（URL、时间、标的、财季、SHA256）；不要额外用 `curl`/`urllib` 手工试探跳转。旧文件没有抓取证据时，
不能仅补写元数据就升级可信度，应重新取得原文。SEC 财报/业绩公告不等于完整电话会 Q&A。

## 可复用摘要

供 analyst/行业专家使用时，摘要优先补充财务表无法解释的信息：客户预算与销售周期、
消费/席位/定价变化、产品与竞争、AI付费方式、指引变动原因、Q&A分歧。
每条围绕一个“变化及原因”，保留支持它的原文；不要四条都复述营收/EPS/利润率。
无可靠原文时不编原因；管理层预期标明为其陈述。行业专家负责跨公司取舍和最终优先级，
earnings 不给所有公司固定评级，也不把摘要数字写回标准财务表。

保存到 `<DATA_DIR>/earnings/summaries/{SYMBOL}/{SYMBOL}_{PERIOD}.json`：

```json
{
  "symbol": "实际标的",
  "fiscal_period": "实际财季",
  "source_kind": "transcript",
  "source_path": "earnings/transcripts/标的/原文.md",
  "source_sha256": "抓取器生成的指纹",
  "claims": [{"summary": "简短的业务动能/指引变化/风险/问答结论", "quote": "原文中连续且完整匹配的证据摘录"}]
}
```

最多4条，每条 summary 不超过180字；quote为20–600字符。数值分析仍引用共享财务表。
新建摘要可选加稳定 `id` 和 `locator`；已有无这些字段的摘要仍然有效，
不得仅为补字段而将其标为新来源或改变其语义。当前校验器验证可选 `id` 的格式和唯一性；
`locator` 是供读者定位的说明，不作为额外来源证明或行号真实性校验。
公司特有 ARR/NRR/调整后指标可作为带口径的来源陈述，不写入标准化财务实际值。
若来源为业绩公告，source_kind填 `earnings_release`，明确标注公告，不能称为电话会问答。
校验：`uv run python data/earnings_context.py SYMBOL PERIOD --data-dir "$DATA_DIR"`。
校验只证明摘录与原文关联，不证明所有分析推断正确；保存前检查语义与上下文。

## 输出

先建立本次报告的事实底稿，再写叙述。每个会影响投资判断的数字都记录标的、真实财季、期间起止、
币种/单位、GAAP 或调整口径、实际/指引/一致预期、来源链接与定位、抓取时间和计算式。
季度 GAAP 营收/利润等先对同期间预拉取数据包（`<DATA_DIR>/research/cache/{SYMBOL}_bundle.json`）或 `DataProvider` 的
`income_accession`、`sec_evidence_json.bound_facts` 及共享财报表复核；遇到不同申报期、
XBRL 概念、单位或来源冲突时停止使用该数字并显式列为待核。SEC/omdo 是实际值的佐证，
不能验证 Non-GAAP、公司下一季指引、卖方一致预期或电话会解读；这些分别核对公司公告/指引、
带时间戳的预期来源和有指纹的原文。缺失或冲突不能用旧报告 JSON、模型记忆或推测补齐。
同比、环比、TTM、Beat/Miss 与利润率由 Decimal/现有数据程序复算，保存未舍入输入；
10-Q 的 YTD 现金流不得冒充单季，TTM 只用四个已核实且不重叠的季度或已实现的公式。

默认包含“重大五星事件全景速览（置顶高亮）、实际业绩对前次指引/已核实一致预期、指引变化、核心业务摘要、正面信息与亮点、负面信息与潜在风险”，每项依据来源写明期间和口径：
- **顶部五星事件全景速览 (Executive 5-Star Highlights)**：紧随标题与会议元数据之后置顶展示。提炼本季颠覆估值中枢、打破天花板或造成不可逆重创的核心五星级催化/风险。若本季无结构性五星事件，明确标注“本季无结构性五星事件，属于常规经营波动季（3星主导）”。
- **正负面信息星级与标签规范**：
  - **正面信息与亮点**：
    - `🚀【五星·突破】`：在手订单/ARR/Backlog断层破纪录暴增、大体量逆势再加速+指引连续大幅拔高、FCF自由现金流造血突破战略门槛（如FCF率破30%）、新范式商业化百亿美元级闭环。
    - `【三星·稳健】`：单季业绩稳健超预期 (Beat 2-5%)、新模块/产品矩阵发布、常规客户留存改善、股票回购稳步实施等（无需添加额外emoji）。
    - `【一星·常规】`：偶发外汇微幅顺风、非核心细分业务微幅向好等细节。
  - **负面信息与潜在风险**：
    - `🚨【五星·重创】`：地缘政治断供/不可抗力制裁、反垄断分拆重罚/停工令、核心业务引擎失速+指引断崖式下修、刚性供应链/产能卡脖子数年、CapEx恶性失控抽干现金流、股权恶意增发稀释/重大减值。
    - `【三星·逆风】`：大订单交付与实施周期延长、新老计费模式转型阵痛、阶段性算力推理成本推高、渠道返点挤压短期利润率等（无需添加额外emoji）。
    - `【一星·杂音】`：单季非核心差旅/行政支出增加、轻微一次性非经营损失等。
即使总体 Beat，也要列出环比回落、低于指引、现金流转弱等有证据的不利项。没有核实到的 Miss 明说未核实，不能编造。
正面和负面各有独立标题及至少一条有来源的具体结论；电话会 Q&A 只在取得完整电话会原文时编写。
公告来源只能标为业绩公告，不称为电话会议逐字稿。公司指引与华尔街一致预期分列，不能互称。
金额和 EPS 先与原始公告/共享财务表核对，计算 Beat/Miss 时写明比较基准并复算差额与百分比。
单标的季度或 TTM MD 保存到 `earnings/reports/{SYMBOL}/`；保留 symbols/date、链接到原文和摘要。
报告标题命名严格统一：
- **单季度报告**：统一使用 `# 公司中文名 (SYMBOL) 财季 业绩与指引分析报告`（如 `# 英特尔 (INTC) FY2025 Q4 业绩与指引分析报告`）。
  即使是 Q4，因其定位为独立的单季度财季对比研报（`scope: "quarter"`），标题统一不附加“及全年”，保持单季度报告结构纯粹。
  禁止在标题尾部附加“（公告口径）”或“（公告与 SEC 严格核验口径）”等易造成困惑的后缀；口径与校验状态统一定义在报告正文顶部的“来源边界”与“自动校验边界”元数据中。
- **四季度 TTM 趋势报告**：统一使用 `# 公司中文名 (SYMBOL) 最近四个季度 TTM 趋势核实报告`。

TTM 先汇总四个已核实季度的同口径事实；发布 TTM 前，最新财季的单季 Markdown 必须已存在并可从 TTM 链接。
缺失时先补单季，不得仅凭旧摘要或未核验草稿生成；发布后运行
`.venv/bin/python .agents/skills/earnings/scripts/validate_report.py --check-ttm-pairs "$DATA_DIR/earnings/reports"` 检查配对。
行业或多标的横向报告不属于 earnings 输出；需要时由 analyst 保存到 `earnings/reports/analyst/`。
无需每次重新生成长篇研报。缺失先尝试取得原文，失败说明原因，不能编造参会人或Q&A。
历史 `reports/*.json` 数字导入链已下线；季度结构化财务数字统一经 `DataProvider` 对账。

写 Markdown 时用 `apply_patch` 或单引号 heredoc；不要让 `$` 金额经过未引用的 shell 文本。
正文金额写作 `\$771.8 M` 这样的 Markdown 转义，避免阅读器把同一行的两个 `$` 当作公式分隔符。
先在 `${DATA_DIR}/research/.tmp/` 草稿校验（切勿写入 `tests/temp/`），执行 `.venv/bin/python .agents/skills/earnings/scripts/validate_report.py <草稿路径>`；
返回零且人工核对数值来源后才移入报告目录。校验器检查残缺金额、正负面结构、原始来源链接和修订历史格式；链接存在不证明财务事实正确。
同一草稿直接建立事实底稿并保存到 `<DATA_DIR>/earnings/evidence/{REPORT_ID}/financial-facts.json`（`earnings-facts/v1` 最小完整示例如下，直接套用，勿翻看其他标的文件对字段）：

```json
{
  "schema_version": "earnings-facts/v1",
  "symbol": "AMD",
  "fiscal_period": "FY2026Q3",
  "period_end": "2026-09-26",
  "scope": "quarter",
  "claims": [
    {"metric": "revenue", "basis": "GAAP", "value": "13377.0", "unit": "USD_M", "report_excerpt": "| 总营收 | \\$13,377.0 M |"}
  ]
}
```

校验通过后可用 `metric` 覆盖：`revenue`、`gross_profit`、`operating_income`、`revenue_prior_year`、`gross_profit_prior_year`、`operating_income_prior_year`、`revenue_ttm`、`revenue_yoy_pct`。
季度报告至少声明 `revenue`；若正文写总营收同比，还须声明 `revenue_yoy_pct`（单位 `PCT`，按同份 SEC 申报的本期与上年同季营收复算）。TTM 报告至少声明 `revenue_ttm`。
事实底稿按 `earnings-facts/v1` JSON 格式保存至 `<DATA_DIR>/earnings/evidence/{REPORT_ID}/financial-facts.json`（参见 `data/earnings_fact_check.py`）。

```bash
.venv/bin/python data/earnings_fact_check.py "$DRAFT_FACTS" --report "$DRAFT_REPORT" --data-dir "$DATA_DIR"
```

脚本通过 `DataProvider`（`OmdoProvider` 或显式 `--fixture-dir` / `<DATA_DIR>/research/sec_quarters/`）读取 SEC 规范季度事实，要求同期间、SEC 申报编号和按正文显示精度
四舍五入后的数值一致。全部声明字段均匹配且 `status=passed` 才算 SEC 数值闸门通过；
`mismatch` 阻断发布；`MISSING`、`EMPTY`、`UNSUPPORTED_FORM`、`TRANSIENT_FAILURE` 与 `PERMANENT_FAILURE` 均保持 `not_checked`，不得写成“已核验”。
批量审计用 `.venv/bin/python data/earnings_fact_check.py --scan "$DATA_DIR/earnings/reports" --data-dir "$DATA_DIR"`；
JSON 分开列结构问题、事实底稿缺失、SEC 匹配与源可用性状态。退出码 2 表示至少一份失败或未核验；
缺底稿的历史报告不能据此判为数字错误，也不能算作通过。
`get_sec_canonical_quarter` 按 `period_end` 精确匹配同期间申报事实；只有在无对应财季记录或上游失败时
才表现为 `not_checked`。
若仅因缺少同期间记录而 `not_checked`，可从同季 SEC 备案中的公司业绩公告/财务表
逐项核对后发布，正文与证据附件必须明示自动校验未覆盖；
异期记录、来源冲突或未取得原始财务表不适用此回退。补齐对应财季数据源后可重新运行核验升级为 `status: passed`。
若引用卖方一致预期，仅供前瞻参考，并须保留独立来源与抓取时间戳，绝不可回填为已披露季度的历史 Beat/Miss 基准。
事实底稿必须覆盖报告中所有可由上述 SEC 字段核对的关键数值；脚本无法自动证明自由文本没有遗漏。
旧报告若校验失败，须按原始来源重做；不能按 `.8 M` 或 `zsh.29` 猜回缺失数字。
校验器只拦格式和结构；事实底稿与原始资料的逐项勾稽是发布前的必要步骤，不能把通过校验器表述为财务数据已核实。

每份新报告和每次实质修订都在正文最末尾维护 `## 修订历史`，追加一行，不覆盖旧记录。
表头为 `修订时间（ISO 8601，含时区） | 负责模型 | 标识来源 | 修订内容与核验`。
负责模型写实际执行内容修改的模型精确标识（含版本/推理档位，如有），不得根据语言风格猜测；
运行环境未提供时写“未提供”，用户提供的别名须在“标识来源”注明“用户提供”，不能伪称运行时核实。
首次生成也记一行；多人或多模型接力时，每次修改分别记行。修订内容简述改了什么、核对了哪些来源或校验，
历史报告原作者未知时保留“未知”，不得追认 Gemini 等模型。修订历史用于追溯，不能单凭模型名判定错误成因。
