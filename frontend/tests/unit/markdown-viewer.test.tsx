import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MarkdownBody,
  MarkdownViewer,
  parseMarkdownBlocks,
  parseMathFormula,
  renderInline,
} from "~/components/markdown-viewer";

describe("markdown-viewer inline formatting and math", () => {
  it("unescapes currency dollar signs without leaving backslashes", () => {
    const raw = "\\$230.36 \\$5,562.5B";
    const tokens = renderInline(raw);

    // Convert tokens to text content
    const textOutput = React.Children.map(tokens, (token) => {
      if (typeof token === "string") return token;
      if (React.isValidElement<{ children?: React.ReactNode }>(token)) {
        return token.props.children;
      }
      return "";
    })?.join("");

    expect(textOutput).toBe("$230.36 $5,562.5B");
    expect(textOutput).not.toContain("\\");
  });

  it("correctly parses mathematical formulas with fractions and text", () => {
    const formula = "\\text{Scissors} = \\frac{\\text{Trail PE}}{\\text{Fwd PE}}";
    const mathNodes = parseMathFormula(formula);

    expect(Array.isArray(mathNodes)).toBe(true);
    expect(mathNodes.length).toBeGreaterThan(0);

    // Should have parsed without throwing and generated structured nodes
    const nodeTypes = mathNodes.map((n) => (React.isValidElement(n) ? n.type : typeof n));
    expect(nodeTypes.length).toBeGreaterThanOrEqual(3);
  });

  it("handles subscripts and multiplication in math formulas", () => {
    const formula =
      "\\text{Extension}_{50} = \\frac{\\text{Price} - \\text{SMA}_{50}}{\\text{SMA}_{50}} \\times 100\\%";
    const mathNodes = parseMathFormula(formula);
    expect(mathNodes.length).toBeGreaterThan(0);
  });

  it("parses block math ($$...$$)", () => {
    const content = `
## Formula
$$
\\text{Scissors Ratio} = \\frac{\\text{Trailing P/E}}{\\text{Forward P/E}}
$$
`;
    const blocks = parseMarkdownBlocks(content);
    const mathBlock = blocks.find((b) => b.type === "blockMath");
    expect(mathBlock).toBeDefined();
    if (mathBlock && mathBlock.type === "blockMath") {
      expect(mathBlock.math).toContain("\\frac");
    }
  });

  it("parses markdown tables correctly", () => {
    const content = `
| Symbol | Price | Market Cap |
| :---: | ---: | ---: |
| NVDA | \\$230.36 | \\$5,562.5B |
`;
    const blocks = parseMarkdownBlocks(content);
    const tableBlock = blocks.find((b) => b.type === "table");
    expect(tableBlock).toBeDefined();
    if (tableBlock && tableBlock.type === "table") {
      expect(tableBlock.headers).toEqual(["Symbol", "Price", "Market Cap"]);
      expect(tableBlock.rows.length).toBe(1);
      expect(tableBlock.rows[0][0]).toBe("NVDA");
      expect(tableBlock.rows[0][1]).toBe("\\$230.36");
    }
  });

  it("correctly parses 14-column wide multi-factor quantitative scorecards", () => {
    const content = `
| 标的代码 | 最新股价 | 总市值 | 静态 P/E | 远期 P/E | 剪刀差倍数 | 3Y价格分位 | 动态 PEG | FCF Yield | 50日乖离率 | 200日乖离率 | 52周位置% | 估值信号 | 综合投资评级 |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **NVDA** | \\$230.36 | \\$5,562.5B | 29.2x | **14.9x** | **1.96x 🚀** | **99.7%** | **0.58** | 0.8% | +9.8% | +17.3% | 91.4% | 🔥 业绩双击 | 🌟 **Tier 1** |
`;
    const blocks = parseMarkdownBlocks(content);
    const tableBlock = blocks.find((b) => b.type === "table");
    expect(tableBlock).toBeDefined();
    if (tableBlock && tableBlock.type === "table") {
      expect(tableBlock.headers.length).toBe(14);
      expect(tableBlock.rows[0].length).toBe(14);
      expect(tableBlock.rows[0][0]).toBe("**NVDA**");
    }
  });

  it("filters out standalone and consecutive HTML claim markers in block parsing", () => {
    const content = `
### NOW：继续作为增长与现金流平衡参照

<!-- claim:NOW-METRICS -->

**事实与计算：** 同FY收入增长20.9%

<!-- claim:NOW-DISCLOSURE -->
<!-- claim:NOW-THESIS -->

**分析判断：** 保留优先研究位置。
`;
    const blocks = parseMarkdownBlocks(content);
    // Should have 1 heading and 2 paragraphs, no blocks containing claim markers
    expect(blocks.length).toBe(3);
    expect(blocks[0].type).toBe("heading");
    expect(blocks[1].type).toBe("paragraph");
    expect(blocks[2].type).toBe("paragraph");

    for (const b of blocks) {
      if (b.type === "paragraph") {
        expect(b.text).not.toContain("claim:");
        expect(b.text).not.toContain("<!--");
      }
    }
  });

  it("hides inline HTML comments in renderInline without corrupting surrounding text", () => {
    const raw = "事实与计算： <!-- claim:NOW-METRICS --> 同FY收入增长20.9%";
    const tokens = renderInline(raw);

    const textOutput = React.Children.map(tokens, (token) => {
      if (typeof token === "string") return token;
      if (React.isValidElement<{ children?: React.ReactNode }>(token)) {
        return token.props.children;
      }
      return "";
    })?.join("");

    expect(textOutput).toBe("事实与计算：  同FY收入增长20.9%");
    expect(textOutput).not.toContain("claim:NOW-METRICS");
    expect(textOutput).not.toContain("<!--");
  });

  it("ignores multiline HTML comments in block parsing", () => {
    const content = `
<!--
claim:MULTILINE-1
claim:MULTILINE-2
-->
正文内容
`;
    const blocks = parseMarkdownBlocks(content);
    expect(blocks.length).toBe(1);
    expect(blocks[0].type).toBe("paragraph");
    if (blocks[0].type === "paragraph") {
      expect(blocks[0].text).toBe("正文内容");
    }
  });

  it("parses blockquotes containing heading lines correctly", () => {
    const content = `
> ### 🚨 重大五星事件全景速览 (Executive 5-Star Highlights)
> 🚀 **【五星·突破】净增 ARR 历史极值爆发**
`;
    const blocks = parseMarkdownBlocks(content);
    expect(blocks.length).toBe(1);
    expect(blocks[0].type).toBe("blockquote");
    if (blocks[0].type === "blockquote") {
      expect(blocks[0].lines[0]).toBe("### 🚨 重大五星事件全景速览 (Executive 5-Star Highlights)");
    }
  });

  it("renders links with file type badge indicators", () => {
    const raw =
      "- [同次取数快照及逐值公式](../../evidence/BIGTECH_V2_20260929/snapshot.json)\n- [Python 原始对照表](../../evidence/BIGTECH_V2_20260929/tables.md)";
    const tokens = renderInline(raw);

    // Look for link elements in tokens
    const links = tokens.filter(
      (t) => React.isValidElement(t) && t.type === "a",
    ) as React.ReactElement<React.AnchorHTMLAttributes<HTMLAnchorElement>>[];
    expect(links.length).toBe(2);

    // First link should be snapshot.json with JSON badge
    const link1 = links[0];
    expect(link1.props.href).toContain("/api/evidence?file=");
    expect(link1.props.title).toContain("JSON");

    // Second link should be tables.md with MD badge
    const link2 = links[1];
    expect(link2.props.href).toContain("/api/evidence?file=");
    expect(link2.props.title).toContain("Markdown");
  });

  it("attaches preview click handler to .md and .json links when onPreviewLink is supplied", () => {
    const raw =
      "[快照数据](../../evidence/test/snapshot.json) 和 [表格](../../evidence/test/tables.md) 以及 [数据表](../../evidence/test/data.csv)";
    const previewCalls: unknown[] = [];
    const tokens = renderInline(raw, (target) => {
      previewCalls.push(target);
    });

    const links = tokens.filter(
      (t) => React.isValidElement(t) && t.type === "a",
    ) as React.ReactElement<React.AnchorHTMLAttributes<HTMLAnchorElement>>[];
    expect(links.length).toBe(3);

    // .json link should have onClick that invokes onPreviewLink
    const jsonLink = links[0];
    expect(typeof jsonLink.props.onClick).toBe("function");

    let prevented = false;
    jsonLink.props.onClick?.({
      preventDefault: () => {
        prevented = true;
      },
    } as unknown as React.MouseEvent<HTMLAnchorElement>);
    expect(prevented).toBe(true);
    expect(previewCalls.length).toBe(1);
    expect(previewCalls[0]).toEqual({
      href: "/api/evidence?file=test%2Fsnapshot.json",
      title: "快照数据",
      type: "json",
      rawHref: "../../evidence/test/snapshot.json",
    });

    // .md link should also have onClick
    const mdLink = links[1];
    expect(typeof mdLink.props.onClick).toBe("function");

    // .csv link should NOT have preview onClick handler
    const csvLink = links[2];
    expect(csvLink.props.onClick).toBeUndefined();
  });

  it("renders onBack button in toolbar when onBack prop is supplied", () => {
    const markup = renderToStaticMarkup(
      <MarkdownViewer
        content="# Test Report"
        title="Test Report"
        onBack={() => {}}
        backLabel="返回 AMD K线"
      />,
    );

    expect(markup).toContain("返回 AMD K线");
  });

  it("renders external grounding links alongside financial currency amounts without corrupting code spans", () => {
    const tsmLine =
      "虽然 11/05 芯片抛售曾跌至 `$353.10`，但 11/10 公布 10 月创纪录营收（NT$586.89B，同比约 +60%）后反弹至 `$408` 附近 [thestreet.com](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQ-test-tsm)，11/11 新开 **`DEC2027 400/520` Bull Call Spread**（净支出 `$44.23` = `$4,423`）。";
    const spcxLine =
      "SpaceX 于 2026 年 6 月以 $135 IPO 后最高冲至 `$225` [heygotrade.com](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQ-test-spcx)；EPS（$2.67 vs 预期 $3.02）且现金流为负（-$9.1B）。";

    const markup = renderToStaticMarkup(<MarkdownBody content={`${tsmLine}\n\n${spcxLine}`} />);

    // External links use the same WEB badge anchor format as MarkdownViewer in Reports
    expect(markup).toContain(
      'href="https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQ-test-tsm"',
    );
    expect(markup).toContain(">thestreet.com</span>");
    expect(markup).toContain(">WEB</span>");
    expect(markup).toContain(
      'href="https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQ-test-spcx"',
    );
    expect(markup).toContain(">heygotrade.com</span>");
    expect(markup).toContain(">DEC2027 400/520</code>");
    expect(markup).toContain(">$408</code>");
    expect(markup).toContain(">$44.23</code>");
    expect(markup).toContain(">$4,423</code>");
    // Currency amounts stay currency text rather than fake math pills
    expect(markup).toContain("NT$586.89B");
    expect(markup).toContain("$2.67 vs 预期 $3.02");
  });

  it("supports legitimate inline LaTeX math, balanced-paren URLs, and bare external URLs", () => {
    const content =
      "动态公式 $\\text{Scissors} = \\frac{\\text{Trail}}{\\text{Fwd}}$ 以及 [Wiki](https://en.wikipedia.org/wiki/Nvidia_(company)) 和 https://www.reuters.com/technology/；比较 $NVDA 与 $AMD 时不误判公式。";
    const markup = renderToStaticMarkup(<MarkdownBody content={content} />);

    expect(markup).toContain("Scissors");
    expect(markup).toContain('href="https://en.wikipedia.org/wiki/Nvidia_(company)"');
    expect(markup).toContain('href="https://www.reuters.com/technology/"');
    expect(markup).toContain(">WEB</span>");
    expect(markup).toContain("$NVDA 与 $AMD");
  });

  it("parses and renders ordered lists with nested sub-bullets sequentially without repeating index 1", () => {
    const listContent = `
1. **NVDA：“猛涨 + Cheap Vol”**
   - 9 月底至 10/06 飙涨时保护成本低
   - 固化规则：买入 Put 锁尾
2. **SPCX：避免高位自我麻醉**
   - 10/05 开 Risk Reversal 带来接货义务
   - 固化规则：只用 Call Spread 保留右尾
`;
    const blocks = parseMarkdownBlocks(listContent);
    expect(blocks.length).toBe(1);
    expect(blocks[0].type).toBe("list");
    if (blocks[0].type === "list") {
      expect(blocks[0].ordered).toBe(true);
      expect(blocks[0].start).toBe(1);
      expect(blocks[0].items.length).toBe(2);
      const item1 = blocks[0].items[0];
      const item2 = blocks[0].items[1];
      expect(typeof item1).toBe("object");
      expect(typeof item2).toBe("object");
      if (typeof item1 === "object" && typeof item2 === "object") {
        expect(item1.text).toContain("NVDA");
        expect(item1.sublists?.[0]?.items).toHaveLength(2);
        expect(item2.text).toContain("SPCX");
        expect(item2.sublists?.[0]?.items).toHaveLength(2);
      }
    }

    const markup = renderToStaticMarkup(<MarkdownBody content={listContent} />);
    // Must be in a single <ol> with 2 <li> items, so the browser renders 1 and 2 sequentially
    const olCount = (markup.match(/<ol/g) || []).length;
    expect(olCount).toBe(1);
    expect(markup).toContain("NVDA");
    expect(markup).toContain("SPCX");
    expect(markup).toContain("9 月底至 10/06 飙涨时保护成本低");
    expect(markup).toContain("10/05 开 Risk Reversal 带来接货义务");
  });

  it("preserves custom start index on ordered lists", () => {
    const content = `
3. 第三项建议
4. 第四项建议
`;
    const blocks = parseMarkdownBlocks(content);
    expect(blocks.length).toBe(1);
    expect(blocks[0].type).toBe("list");
    if (blocks[0].type === "list") {
      expect(blocks[0].ordered).toBe(true);
      expect(blocks[0].start).toBe(3);
    }

    const markup = renderToStaticMarkup(<MarkdownBody content={content} />);
    expect(markup).toContain('start="3"');
    expect(markup).toContain("第三项建议");
    expect(markup).toContain("第四项建议");
  });

  it("renders <br>, <br/>, and <br /> tags as HTML line breaks in table cells and inline text", () => {
    const tableContent = `
| 策略 | 实时参考盘口 (Bid / Ask / Mid) |
| :--- | :--- |
| NVDA Put Spread | 买 165P: \`9.65 / 10.00\` (Mid \`9.83\`)<br>卖 145P: \`3.35 / 3.75\` (Mid \`3.55\`)<br/>Combo Mid \`~$6.28\` |
`;
    const markup = renderToStaticMarkup(<MarkdownBody content={tableContent} />);
    expect(markup).toContain("<br/>");
    // Ensure <br> was parsed as a DOM element and not escaped as text (&lt;br&gt;)
    expect(markup).not.toContain("&lt;br");
    expect(markup).toContain("买 165P");
    expect(markup).toContain("卖 145P");
    expect(markup).toContain("Combo Mid");
  });

  it("converts <br> variants into React <br /> elements in renderInline", () => {
    const tokens = renderInline("第一行<br>第二行<br/>第三行<br />第四行<BR>第五行");
    const markup = renderToStaticMarkup(<>{tokens}</>);
    const brCount = (markup.match(/<br\/>/g) || []).length;
    expect(brCount).toBe(4);
    expect(markup).not.toContain("<br>");
    expect(markup).toContain("第一行");
    expect(markup).toContain("第五行");
  });

  it("preserves <br> inside code backticks as code text", () => {
    const tokens = renderInline("这是代码：`<br>`");
    const markup = renderToStaticMarkup(<>{tokens}</>);
    expect(markup).toContain("&lt;br&gt;");
  });

  it("terminates bullet list cleanly when followed by *** thematic break", () => {
    const content = ["- 第一点", "- 第二点", "***", "后续正文"].join("\n");
    const blocks = parseMarkdownBlocks(content);
    expect(blocks.map((block) => block.type)).toEqual(["list", "hr", "paragraph"]);
    if (blocks[0]?.type === "list") {
      expect(blocks[0].items.map((item) => (typeof item === "string" ? item : item.text))).toEqual([
        "第一点",
        "第二点",
      ]);
    }
  });

  it("does not loop when an indented blockquote splits an ordered list before indented bullets", () => {
    const content = [
      "2. **主条目**",
      "   - 子项 A",
      "     > 引用报错说明",
      "   - 后续缩进子项 B",
      "   - 后续缩进子项 C",
    ].join("\n");
    const blocks = parseMarkdownBlocks(content);
    expect(blocks.map((block) => block.type)).toEqual(["list", "blockquote", "list"]);
    const markup = renderToStaticMarkup(<MarkdownBody content={content} />);
    expect(markup).toContain("引用报错说明");
    expect(markup).toContain("后续缩进子项 B");
    expect(markup).toContain("后续缩进子项 C");
  });

  it("parses indented ordered sub-items under an unordered bullet as a nested <ol> and keeps short inline code unbroken", () => {
    const content = [
      "- **核心权益与期权风险敞口**：",
      "  1. **QQQI（1,142.39 股）**：暴露于科技下行风险。",
      "  2. **GOOGL（174.76 股 + `JAN28 280P/300C` RR）**：第一大单股重仓。",
      "  3. **TSM（`DEC27 400C/520C` 价差）**：`very-long-inline-command-that-exceeds-thirty-six-characters-and-can-wrap`。",
    ].join("\n");

    const blocks = parseMarkdownBlocks(content);
    expect(blocks.length).toBe(1);
    expect(blocks[0]?.type).toBe("list");
    if (blocks[0]?.type === "list") {
      expect(blocks[0].ordered).toBe(false);
      expect(blocks[0].items.length).toBe(1);
      const item = blocks[0].items[0];
      expect(typeof item).toBe("object");
      if (typeof item === "object") {
        expect(item.sublists?.[0]?.ordered).toBe(true);
        expect(item.sublists?.[0]?.start).toBe(1);
        expect(item.sublists?.[0]?.items).toHaveLength(3);
      }
    }

    const markup = renderToStaticMarkup(<MarkdownBody content={content} />);
    expect(markup).toContain("<ol");
    expect(markup).toContain("list-decimal");
    expect(markup).toMatch(/<code[^>]*whitespace-nowrap[^>]*>JAN28 280P\/300C<\/code>/);
    expect(markup).toMatch(/<code[^>]*whitespace-nowrap[^>]*>DEC27 400C\/520C<\/code>/);
    expect(markup).not.toMatch(
      /<code[^>]*whitespace-nowrap[^>]*>very-long-inline-command-that-exceeds-thirty-six-characters-and-can-wrap<\/code>/,
    );
  });

  it.each([
    { markers: ["  3. Numbered", "  - Bullet"], expected: [true, false] },
    { markers: ["  - Bullet", "  3. Numbered"], expected: [false, true] },
  ])("preserves sibling list types in source order for $markers", ({ markers, expected }) => {
    const content = ["- Parent", markers[0], "", markers[1]].join("\n");
    const [block] = parseMarkdownBlocks(content);
    expect(block?.type).toBe("list");
    const parent = block?.type === "list" ? block.items[0] : undefined;
    expect(typeof parent === "object" && parent.sublists?.map((list) => list.ordered)).toEqual(
      expected,
    );
    const markup = renderToStaticMarkup(<MarkdownBody content={content} />);
    expect(markup).toMatch(/<ol start="3"[^>]*><li[^>]*><div>Numbered<\/div>/);
    expect(markup).toMatch(/<ul[^>]*><li[^>]*><div>Bullet<\/div>/);
  });

  it("renders fenced option-card JSON blocks as visual strategy cards and shows streaming placeholder when unclosed", () => {
    const content = [
      "```option-card",
      JSON.stringify({
        badge: "A级研究候选：NVDA 长期看涨价差",
        grade: "A",
        symbol: "NVDA",
        expiry: "2028-01-21",
        dte: "约 14 个月",
        legs: "Buy 150 Call / Sell 220 Call",
        pricingLabel: "参考组合 Mid Debit",
        pricingValue: "$23.00",
        breakeven: "$173.00",
        maxLoss: "$2,300",
        maxProfit: "$4,700",
        quantity: 1,
        note: "基于 Bid / Ask 推算 Mid，不代表成交价。",
      }),
      "```",
    ].join("\n");

    const markup = renderToStaticMarkup(<MarkdownBody content={content} />);
    expect(markup).toContain('data-testid="option-strategy-visual-card"');
    expect(markup).toContain("NVDA | 2028-01-21 到期");
    expect(markup).toContain("Buy 150 Call / Sell 220 Call");
    expect(markup).toContain("$23.00");
    expect(markup).toContain("$173.00");
    expect(markup).toContain("$2,300");
    expect(markup).toContain("$4,700");

    const streamingMarkup = renderToStaticMarkup(
      <MarkdownBody content={'```option-card\n{"symbol":"NVDA"'} />,
    );
    expect(streamingMarkup).toContain("正在生成期权策略卡片...");
    expect(streamingMarkup).not.toContain("<pre");
  });

  it("extracts visual option card from structured plain-markdown strategy recommendation lists", () => {
    const content = [
      "1. 【A 级】 TSM — BULL PUT CREDIT SPREAD (限风险替代裸 CSP)",
      "  - **基本面 × 估值 × 波动率**：`Bullish`",
      "  - **结构与参数原则（盘前现价 $342.90，期权盘口 FROZEN）**：",
      "    - 推荐到期日：2026-12-18（25 DTE）或 2027-01-15（53 DTE）。",
      "    - Strike 选择：Short $300 Put / Long $280 Put（或 $310/$290 Put）。IBKR 真实 OI 参考：`Dec 18 300P` OI = 12,516，Delta `-0.339`。",
      "    - 执行纪律：Width `$20`，开盘后若 **Combo Mid Credit ≥ $5.60**（Credit/Width ≥ 28%）方可挂单，硬底线 Minimum Credit = $5.00；最大收益 $500+，最大亏损 ≤ $1,500，盈亏平衡点 ≤ $295（若 $300/$280）。",
      "    - 组合影响与数量：仅做 1 组（最大新增亏损占 NetLiq 0.7%）。",
    ].join("\n");

    const markup = renderToStaticMarkup(<MarkdownBody content={content} />);
    expect(markup).toContain('data-testid="option-strategy-visual-card"');
    expect(markup).toContain("TSM | 2026-12-18 / 2027-01-15 到期");
    expect(markup).toContain("25 DTE / 53 DTE");
    expect(markup).toContain("Short $300 Put / Long $280 Put");
    expect(markup).toContain("≤ $295");
    expect(markup).toContain("≤ $1,500");
    expect(markup).toContain("$500+");
    expect(markup).toContain("查看原始参数与执行明细");

    const ambiguousTitle = [
      "1. US 半导体候选 TSM — Bull Put Credit Spread",
      "  - **结构与参数原则（现价 $342.90）**：",
      "    - Strike 选择：Short $300 Put / Long $280 Put。",
      "    - 执行纪律：Combo Mid Credit ≥ $5.60；最大亏损 ≤ $1,500，盈亏平衡点 ≤ $295。",
      "",
      "2. Option A: NVDA — Long Call Spread",
      "  - **结构与参数原则（现价 $140.00）**：",
      "    - Strike 选择：Buy $150 Call / Sell $220 Call。",
      "    - 执行纪律：Mid Debit $23.00（占宽度 33%）；最大盈利 $4,700（按 1 组），盈亏平衡点 $173.00。",
    ].join("\n");

    const disambiguatedMarkup = renderToStaticMarkup(<MarkdownBody content={ambiguousTitle} />);
    expect(disambiguatedMarkup).toContain("TSM | Bull Put Credit Spread");
    expect(disambiguatedMarkup).not.toContain("US | ");
    expect(disambiguatedMarkup).toContain("NVDA | Long Call Spread");
    expect(disambiguatedMarkup).toContain("占宽度 33%");
    expect(disambiguatedMarkup).toContain("$4,700");
    // Ensure parenthetical note was stripped from the KPI value while preserved inside the <details> block
    expect(disambiguatedMarkup).toContain(
      '<div class="font-bold tracking-tight tabular-nums break-words text-xl sm:text-2xl text-emerald-700 dark:text-emerald-400">$4,700</div>',
    );

    const qtyFenceMarkup = renderToStaticMarkup(
      <MarkdownBody
        content={[
          "```option-card",
          JSON.stringify({
            symbol: "NVDA",
            legs: "Buy 150 Call",
            maxLoss: "$2,300",
            quantity: "1 组",
          }),
          "```",
        ].join("\n")}
      />,
    );
    expect(qtyFenceMarkup).toContain("最大亏损 (1 组)");
    expect(qtyFenceMarkup).not.toContain("1 组 组");
  });
});
