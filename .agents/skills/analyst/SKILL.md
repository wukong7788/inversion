---
name: analyst
description: 生成行业投资研究；SaaS v6 与 Big Tech v2 专家使用 Python 生成 SEC 财务比较表，结合 earnings 增量背景与估值情景作同业取舍。
---

# Analyst

读取 `AGENTS.md` 中的 Open-Core `DataProvider` 契约与 [对应行业框架](references/sectors.md)。
复用现有结构化输入与缓存；正常命中时一次命令出表，不逐标的重复检索。

## 快速路径

确认 Electron DATA_DIR 后，从项目根目录执行：

```bash
uv run python .agents/skills/analyst/scripts/analyze_metrics.py PLTR CRM NOW CRWD SNOW NET PANW MDB --data-dir "$DATA_DIR" --sector saas --timing
```

默认输出横向对比表；`--json -o snapshot.json --markdown-output facts.md` 保存审计附件。
`--view evidence` 才输出原始字段，不把 facts.md 全文粘进研究报告。
SaaS 任务加载 [SaaS v6 专家](references/saas-v6.md)：业务模式、增长质量、股东经济性和估值取舍。
默认 CLI 是 v6，季度仅使用 SEC 标准记录；`data/saas_research.py` 负责确定性计算，
`--json -o snapshot.json --comparison-output tables.md` 保存同一次取数的底稿和行业表。
`--framework-version v4|v5` 仅用于历史回放，保留其原口径。新报告标题含
`SaaS v6`、文件名含 `_V6_`，元数据加 `framework_version: v6` 与证据索引路径。

Big Tech / AI chips & cloud 使用独立 v2 框架：

```bash
uv run python .agents/skills/analyst/scripts/analyze_metrics.py NVDA TSM AVGO AMD GOOGL AMZN MSFT SPCX --data-dir "$DATA_DIR" --sector bigtech --json -o snapshot.json --comparison-output tables.md
```

加载 [Big Tech v2 专家](references/bigtech-v2.md)。季度 TTM、SEC 年度补充和带时间戳估值分表，
输出元数据为 `analysis_framework: {name: bigtech, version: v2}`。新报告必须写公司角色、AI价值链回报、
同业取舍、各自风险与推翻条件；CLI 表格是底稿，不是正式报告。比较现金流必须使用匹配TTM期间和相同CapEx定义，
并与最强未入选替代标的按同一标准比较；现金期间不匹配时不排现金效率，缺ROIC时不排资本回报。分别写基本面入选与报价日的价格吸引力。
FPE 是当前FY一致预期口径；PEG只表示FY1→FY2一年预期，不得描述为历史增长或长期CAGR。
给买入区间前先统一EPS期间、币种、GAAP/调整后及普通股/ADR基准；不能用任意PE区间冒充估值，情景门槛须写明增长假设和回报期限。
TSM保留TWD经营值和margin，单列披露的USD收入及估算USD营业利润，不与USD EV混算。

## 缺数先核，再下结论

- 用同一命令加 `--refresh-plan` 获取缺失/明显过旧标的的定向刷新清单。
  设置相同 `INVERSION_DATA_DIR`，优先通过 `DataProvider`（`OmdoProvider` HTTP/MCP 端点 `/v1/sec/quarters/{symbol}`、`/v1/market/us/fundamentals`、`/v1/market/us/bars` 或显式 `--fixture-dir`）补齐缺失研究快照，不再调用已下线的本地 ETL 仓库脚本。
- 财务实际值优先 SEC 规范记录，估值仍使用带有 `quote_time` 源时间戳的最新行情与分母；不能拿执行时间充当行情时间。
- 补数后只重读一次。区分“待补 (`MISSING`/`EMPTY`)”“请求失败/配置缺失 (`TRANSIENT_FAILURE`/`PERMANENT_FAILURE`)”“源未披露”；只有实际无可用值才写 N/A。
  核心数据失败时交付部分结果和具体原因，不把缺口夸大成历史报告造假。
  缺数先核验上游 `DataProvider` 响应；失败后在底稿记录标的、字段、请求路径、状态与原因，正文标明缺失。
  不把“尚未尝试”写成“源未披露”，不因仍缺一项就抹去其他已成立的研究判断。

## 电话会与结论

复用 earnings 的 `earnings/summaries/{SYMBOL}/{SYMBOL}_{PERIOD}.json` 来源关联摘要。
CLI 自动读取对应最新财季的摘要；首次缺失时用 earnings 检索/读取原文、归纳并校验，
后续直接缓存复用。原始摘要不能替代数值表，也不能独立证明目标价或宏观因果。
只把 `status=source_linked` 且 `source_kind` 明确的摘要当作可追溯的原文摘录；
`verification_scope=quote_match_only` 仅证明摘录字节匹配，不证明摘要解释正确。
`needs_review`、来源期间不匹配或与 SEC/公司公告冲突的结论不得进入横向比较的事实列。
财务数字重新从结构化 `DataProvider` 事实记录和原始 SEC 来源取，不抄 earnings MD/旧 JSON；
公司指引、一致预期和 Non-GAAP 各自核验来源、时点及口径。关键判断若依赖未经核实的
earnings 陈述，应标为待核并从评分、排序与投资主线证据中剔除。
写 thesis 前固定横向报告的快照和证据索引，逐条追溯关键输入；上游报告修订或来源冲突时，
对应的 analyst/thesis 结论须重新计算、复核，不能沿用旧评分。

CLI对比表是取数底稿；正式报告按 [报告风格](references/report-style.md) 组织。
SaaS正文保留Rule of 40与Rule of X（2×增长权重）的核心对照表及选股解释，不能只在附件出表。
先给符合用户目标的投资结论和关键取舍，再解释同业比较及个股逻辑；技术面和组合只在任务需要且输入充分时加入。
季度选股先基于财报、竞争力与经营兑现给出入选、候选和不纳入名单及推翻条件，不以研究优先级替代。价格放独立章节：注明报价日期、估值假设和买入区间，单日价格不能直接否决整季基本面名单。财报或重大业务变化更新名单，行情变化更新价格吸引力；即时交易筛选才合并两层。Python表格是中间产物，必须完成新的行业报告后交付。
事实、公司陈述、计算和判断在证据索引中区分，正文自然融合证据与推理，不机械打印四类标签。
earnings 重点提供财务表外的需求、竞争、产品、指引原因和Q&A；避免只重复营收数字。
结论必须说明为什么优先A而不是B、承担什么代价、什么证据会改变判断；不预设固定ticker梯队或仓位。
用户指定参考报告时优先沿用其结构与表达密度。审计路径、原字段和指纹留附件。
保留 `symbols`、`date` 元数据。输出到 `<DATA_DIR>/earnings/reports/analyst/`，
用户指定保留的原版不覆盖。不要在报告里宣称“新版更强”或添加新旧版本评判。
最终回复只给结论、报告链接、实际耗时和重要未完成项。
