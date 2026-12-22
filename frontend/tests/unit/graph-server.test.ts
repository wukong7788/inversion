import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeDraftDiff,
  discardGraphDraft,
  loadTickerGraphCanvasData,
  normalizeGraphSymbol,
  parseLogicChain,
  parseNarrative,
  parseThesisContract,
  promoteGraphDraft,
} from "~/utils/graph.server";
import { parseDateFromContent } from "~/utils/reports.server";

describe("graph.server", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("validates symbol strings safely", () => {
    expect(normalizeGraphSymbol("googl")).toBe("GOOGL");
    expect(normalizeGraphSymbol("BRK-B")).toBe("BRK-B");
    expect(normalizeGraphSymbol(".")).toBeNull();
    expect(normalizeGraphSymbol("..")).toBeNull();
    expect(normalizeGraphSymbol("../etc")).toBeNull();
    expect(normalizeGraphSymbol("BAD/SYM")).toBeNull();
  });

  it("rejects illegal fiscal_period and symlinks on draft promotion", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "inversion-graph-sec-"));
    vi.stubEnv("INVERSION_DATA_DIR", dataDir);
    try {
      const badDir = path.join(dataDir, "thesis", "BADP");
      await fs.mkdir(badDir, { recursive: true });
      await fs.writeFile(
        path.join(badDir, "draft.json"),
        JSON.stringify({
          schema_version: "v3",
          symbol: "BADP",
          fiscal_period: "../escape",
          overall_summary: {
            composite_tier: "B",
            composite_trend: "stable",
            badge: "B",
            one_liner: "x",
          },
          theses: [
            {
              id: "t1",
              name: "t1",
              thesis_key: "k",
              tier: "B",
              trend: "stable",
              tier_history_path: "B",
              core_hypothesis: "c",
              business_metrics: {
                revenue_share_pct: 20,
                expected_growth_pct: 10,
                growth_contribution_pct: 2,
              },
            },
          ],
          variant_perception: {
            status: "edge",
            consensus_view: "a",
            first_principles_reality: "b",
            mismatch_mechanism: "c",
          },
          kill_switches: [
            { id: "k1", condition: "x < 1%", metric: "m", threshold: "< 1%", action: "a" },
          ],
        }),
      );
      const resBadPeriod = await promoteGraphDraft("BADP");
      expect(resBadPeriod.ok).toBe(false);

      const outsideDir = path.join(dataDir, "outside");
      await fs.mkdir(outsideDir, { recursive: true });
      await fs.symlink(outsideDir, path.join(dataDir, "thesis", "SYML"));
      const resSymlink = await promoteGraphDraft("SYML");
      expect(resSymlink.ok).toBe(false);
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("parses v2/v3 thesis, logic-chain/v1, and narrative/v1 defensively", () => {
    expect(parseThesisContract(null)).toBeNull();
    expect(parseLogicChain({ schema_version: "wrong" })).toBeNull();
    expect(parseNarrative({ schema_version: "narrative/v1" })).toBeNull();

    const v3 = parseThesisContract({
      schema_version: "v3",
      symbol: "GOOGL",
      company_name: "Alphabet Inc.",
      fiscal_period: "2026Q3",
      as_of_date: "2026-10-30",
      status: "draft",
      overall_summary: {
        composite_tier: "A",
        composite_trend: "accelerating",
        badge: "🔥【A级】",
        one_liner: "Cloud accelerating",
      },
      theses: [
        {
          id: "cloud",
          name: "Cloud AI",
          thesis_key: "cloud_capex",
          tier: "A",
          trend: "accelerating",
          tier_history_path: "B -> A",
          core_hypothesis: "OPM expands",
          business_metrics: {
            revenue_share_pct: 13.3,
            expected_growth_pct: 35.0,
            growth_contribution_pct: 4.7,
          },
        },
      ],
      variant_perception: {
        status: "edge",
        consensus_view: "Fear",
        first_principles_reality: "OPM up",
        mismatch_mechanism: "Lag",
      },
      kill_switches: [
        {
          id: "ks1",
          condition: "Cloud < 20%",
          metric: "Cloud YoY",
          threshold: "< 20%",
          action: "Cut",
        },
      ],
    });
    expect(v3).not.toBeNull();
    expect(v3?.schemaVersion).toBe("v3");
    expect(v3?.status).toBe("draft");
    expect(v3?.killSwitches).toHaveLength(1);

    expect(
      parseDateFromContent(
        "- **标的 / 财季**：GOOGL / 2026Q3（截至 2026-09-30；披露日 2026-10-28）",
        "GOOGL_2026Q3.md",
      ),
    ).toBe("2026-10-28");

    const v3WithPeers = parseThesisContract({
      schema_version: "v3",
      symbol: "GOOGL",
      company_name: "Alphabet Inc.",
      fiscal_period: "2026Q3",
      as_of_date: "2026-12-21",
      overall_summary: {
        composite_tier: "A",
        composite_trend: "stable",
        badge: "⚖️【A级】",
        one_liner: "Cloud booming",
      },
      theses: [
        {
          id: "cloud",
          name: "Cloud AI",
          thesis_key: "ai_cloud_infrastructure",
          tier: "S",
          trend: "accelerating",
          tier_history_path: "A -> S",
          core_hypothesis: "OPM expands",
          business_metrics: {
            revenue_share_pct: 24.1,
            expected_growth_pct: 102.6,
            growth_contribution_pct: 15.2,
          },
        },
      ],
      implied_expectations: {
        as_of_quote_time: "2026-12-18T21:00:02Z",
        price_usd: 282.49,
        ev_usd_b: 3376.19,
        implied_5y_rev_cagr_pct: 20.98,
        implied_steady_opm_pct: 35.2,
        first_principles_cagr_band: [16, 22],
        first_principles_opm_band: [31, 36],
        fair_price_band_usd: [219, 325],
        valuation_verdict: "stretched",
        verdict_summary: "Near upper band",
      },
      peer_benchmarks: [
        {
          id: "cloud-peers",
          segment_name: "云计算",
          relative_position: "leading",
          metric_columns: ["云增速"],
          rows: [
            {
              symbol: "GOOGL",
              is_subject: true,
              fiscal_period: "2026Q3",
              metrics: { 云增速: "+102.6%" },
            },
          ],
          takeaway: "领先同业",
        },
      ],
    });
    expect(v3WithPeers?.impliedExpectations?.fairPriceBandUsd).toEqual([219, 325]);
    expect(v3WithPeers?.impliedExpectations?.valuationVerdict).toBe("stretched");
    expect(v3WithPeers?.peerBenchmarks).toHaveLength(1);
    expect(v3WithPeers?.peerBenchmarks[0].rows[0].isSubject).toBe(true);
  });

  it("loads canvas data, computes draft diff, and promotes or discards drafts cleanly", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "inversion-graph-test-"));
    vi.stubEnv("INVERSION_DATA_DIR", dataDir);

    try {
      const thesisDir = path.join(dataDir, "thesis", "GOOGL");
      const chainDir = path.join(dataDir, "research", "logic_chains", "GOOGL");
      const narDir = path.join(dataDir, "research", "narratives", "GOOGL");
      await fs.mkdir(thesisDir, { recursive: true });
      await fs.mkdir(chainDir, { recursive: true });
      await fs.mkdir(narDir, { recursive: true });

      const baseThesis = {
        schema_version: "v3",
        symbol: "GOOGL",
        company_name: "Alphabet Inc.",
        fiscal_period: "2026Q2",
        calendar_quarter: "2026Q2",
        as_of_date: "2026-07-29",
        status: "published",
        overall_summary: {
          composite_tier: "A",
          composite_trend: "stable",
          badge: "🔥【A级】",
          one_liner: "Q2 baseline",
        },
        hurdle_trajectories: [
          {
            challenge: "Cloud OPM",
            quarterly_progress: { "2026Q2": "🟨 19.1%" },
            final_status: "in_progress",
            market_implication: "Rerating",
          },
        ],
        theses: [
          {
            id: "cloud",
            name: "Cloud AI",
            thesis_key: "cloud_capex",
            tier: "A",
            trend: "stable",
            tier_history_path: "A",
            core_hypothesis: "OPM expands",
            business_metrics: {
              revenue_share_pct: 13.0,
              expected_growth_pct: 31.0,
              growth_contribution_pct: 4.0,
            },
          },
        ],
        implied_expectations: {
          as_of_quote_time: "2026-07-29T20:00:00Z",
          price_usd: 172.8,
          ev_usd_b: 2040,
          implied_5y_rev_cagr_pct: 8.4,
          implied_steady_opm_pct: 27.5,
          first_principles_cagr_band: [11, 14],
          first_principles_opm_band: [30, 33],
          verdict_summary: "Cheap",
        },
        variant_perception: {
          status: "edge",
          consensus_view: "CapEx fear",
          first_principles_reality: "OPM rising",
          mismatch_mechanism: "Lag",
        },
        kill_switches: [
          {
            id: "ks1",
            condition: "Cloud < 20%",
            metric: "Cloud YoY",
            threshold: "< 20%",
            action: "Reassess",
          },
        ],
      };

      const draftThesis = {
        ...baseThesis,
        fiscal_period: "2026Q3",
        calendar_quarter: "2026Q3",
        as_of_date: "2026-10-30",
        status: "draft",
        overall_summary: {
          ...baseThesis.overall_summary,
          composite_tier: "S",
          one_liner: "Q3 draft",
        },
        hurdle_trajectories: [
          {
            challenge: "Cloud OPM",
            quarterly_progress: { "2026Q2": "🟨 19.1%", "2026Q3": "🟩 20.7%" },
            final_status: "cleared",
            market_implication: "Rerating",
          },
        ],
        implied_expectations: {
          ...baseThesis.implied_expectations,
          implied_5y_rev_cagr_pct: 9.8,
        },
      };

      await fs.writeFile(path.join(thesisDir, "GOOGL_2026Q2.json"), JSON.stringify(baseThesis));
      await fs.writeFile(path.join(thesisDir, "latest.json"), JSON.stringify(baseThesis));
      await fs.writeFile(path.join(thesisDir, "draft.json"), JSON.stringify(draftThesis));

      await fs.writeFile(
        path.join(chainDir, "draft.json"),
        JSON.stringify({
          schema_version: "logic-chain/v1",
          symbol: "GOOGL",
          fiscal_period: "2026Q3",
          as_of_date: "2026-10-30",
          status: "draft",
          nodes: [
            {
              id: "n1",
              column: "leading_signal",
              title: "Cloud OPM",
              detail: "20.7%",
              claim_type: "fact",
              evidence_ids: [],
              signal_status: "bullish",
            },
          ],
          edges: [],
          evidence_refs: [],
        }),
      );

      await fs.writeFile(
        path.join(narDir, "latest.json"),
        JSON.stringify({
          schema_version: "narrative/v1",
          isolation_tag: "consensus_narrative",
          allowed_stages: [2, 4, 5],
          symbol: "GOOGL",
          as_of_date: "2026-10-30",
          generated_at_utc: "2026-10-30T10:00:00Z",
          collector: { engine: "agy", model: "gemini-4-hydrogen", sources: ["agy_web_search"] },
          dominant_bull_narratives: [{ headline: "Cloud", summary: "OPM 20.7%", heat: "rising" }],
          dominant_bear_narratives: [],
          recent_events: [],
          leading_signal_readings: [],
          content_sha256: "abc123",
        }),
      );

      const canvas = await loadTickerGraphCanvasData("GOOGL", null);
      expect(canvas.symbol).toBe("GOOGL");
      expect(canvas.activeVersion).toBe("draft");
      expect(canvas.draftDiff?.tierChanged).toBe(true);
      expect(canvas.draftDiff?.hurdleTransitions).toHaveLength(1);
      expect(canvas.narrative?.collectorModel).toBe("gemini-4-hydrogen");

      const diffCheck = computeDraftDiff(canvas.publishedThesis, canvas.draftThesis);
      expect(diffCheck?.impliedCagrDeltaPct).toBe(1.4);

      // Promote draft -> published
      const promoted = await promoteGraphDraft("GOOGL");
      expect(promoted.ok).toBe(true);
      expect(promoted.promotedPeriod).toBe("2026Q3");

      const afterPromote = await loadTickerGraphCanvasData("GOOGL", null);
      expect(afterPromote.draftThesis).toBeNull();
      expect(afterPromote.publishedThesis?.fiscalPeriod).toBe("2026Q3");
      expect(afterPromote.publishedLogicChain?.fiscalPeriod).toBe("2026Q3");

      // Write another draft and discard it
      await fs.writeFile(path.join(thesisDir, "draft.json"), JSON.stringify(draftThesis));
      const discarded = await discardGraphDraft("GOOGL");
      expect(discarded.ok).toBe(true);
      const afterDiscard = await loadTickerGraphCanvasData("GOOGL", null);
      expect(afterDiscard.draftThesis).toBeNull();
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("tracks honest SEC verification state, deduplicates same-day E markers, and enriches bar returns", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "inversion-graph-secstat-"));
    vi.stubEnv("INVERSION_DATA_DIR", dataDir);

    try {
      const repDir = path.join(dataDir, "earnings", "reports", "GOOGL");
      const evDir = path.join(dataDir, "earnings", "evidence", "GOOGL_2026Q3");
      const barsDir = path.join(dataDir, "screener", "bars");
      const narDir = path.join(dataDir, "research", "narratives", "GOOGL");
      await fs.mkdir(repDir, { recursive: true });
      await fs.mkdir(evDir, { recursive: true });
      await fs.mkdir(barsDir, { recursive: true });
      await fs.mkdir(narDir, { recursive: true });

      await fs.writeFile(
        path.join(repDir, "GOOGL_2026Q3.md"),
        [
          "# Alphabet 2026Q3",
          "- **标的 / 财季**：GOOGL / 2026Q3（截至 2026-09-30；披露日 2026-10-28）",
          "## 正面亮点",
          "- Cloud 营收暴增",
          "## 负面风险",
          "- CapEx 飙升压制 FCF",
        ].join("\n"),
      );
      await fs.writeFile(
        path.join(evDir, "financial-facts.json"),
        JSON.stringify({ schema_version: "earnings-facts/v1", symbol: "GOOGL" }),
      );
      await fs.writeFile(
        path.join(barsDir, "GOOGL.json"),
        JSON.stringify({
          bars: [
            { date: "2026-10-27", open: 320, high: 323, low: 319, close: 322 },
            { date: "2026-10-28", open: 323, high: 326, low: 321, close: 325 },
            { date: "2026-10-29", open: 286, high: 288, low: 280, close: 284 },
            { date: "2026-11-30", open: 270, high: 274, low: 268, close: 272 },
          ],
        }),
      );
      await fs.writeFile(
        path.join(narDir, "latest.json"),
        JSON.stringify({
          schema_version: "narrative/v1",
          isolation_tag: "consensus_narrative",
          allowed_stages: [2, 4, 5],
          symbol: "GOOGL",
          as_of_date: "2026-12-21",
          generated_at_utc: "2026-12-21T08:00:00Z",
          collector: { engine: "agy", model: "gemini-4-hydrogen", sources: ["sec_edgar_8k"] },
          dominant_bull_narratives: [],
          dominant_bear_narratives: [],
          recent_events: [
            {
              date: "2026-10-28",
              kind: "8k",
              title: "GOOGL 2026Q3 财报披露：CapEx 飙升 FCF 转负",
              impact: "negative",
            },
            {
              date: "2026-10-29",
              kind: "news",
              title: "财报次日暴跌 12.6%",
              impact: "negative",
            },
          ],
          leading_signal_readings: [],
          content_sha256: "deadbeef",
        }),
      );

      const unverified = await loadTickerGraphCanvasData("GOOGL", null);
      expect(unverified.secVerificationStatus).toBe("extracted_unverified");
      expect(unverified.hasVerifiedSecFacts).toBe(false);
      expect(unverified.lineageFreshness.earnings.detail).toContain("待 SEC 对账");

      // Should deduplicate 2026-10-28 E marker (report + 8-K merged) and sort ascending
      const eMarkers = unverified.timelineMarkers.filter((m) => m.kind === "E");
      expect(eMarkers).toHaveLength(1);
      expect(eMarkers[0].date).toBe("2026-10-28");
      expect(eMarkers[0].impact).toBe("negative");
      expect(eMarkers[0].nextDayReturnPct).toBeCloseTo(((284 - 325) / 325) * 100, 1);

      expect(unverified.timelineMarkers.map((m) => m.date)).toEqual(["2026-10-28", "2026-10-29"]);

      await fs.writeFile(
        path.join(evDir, "fact-check.json"),
        JSON.stringify({ status: "passed", checked: 3, mismatched: 0 }),
      );
      const verified = await loadTickerGraphCanvasData("GOOGL", null);
      expect(verified.secVerificationStatus).toBe("verified");
      expect(verified.hasVerifiedSecFacts).toBe(true);
      expect(verified.lineageFreshness.earnings.detail).toContain("SEC 自动对账通过");
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("enforces cross-quarter SEC isolation, safe out-of-range returns, header date precedence, and dual 8-K retention", async () => {
    const headerDoc = [
      "# Report",
      'as_of_date: "2026-10-28"',
      "截至 2026-09-30",
      ...Array.from({ length: 30 }, (_, i) => `正文分析第 ${i + 1} 行`),
      "更新日期 2026-12-01",
    ].join("\n");
    expect(parseDateFromContent(headerDoc, "GOOGL_2026Q3.md")).toBe("2026-10-28");

    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "inversion-graph-reg-"));
    vi.stubEnv("INVERSION_DATA_DIR", dataDir);

    try {
      const repDir = path.join(dataDir, "earnings", "reports", "GOOGL");
      const evQ2 = path.join(dataDir, "earnings", "evidence", "GOOGL_2026Q2");
      const evQ3 = path.join(dataDir, "earnings", "evidence", "GOOGL_2026Q3");
      const barsDir = path.join(dataDir, "screener", "bars");
      const narDir = path.join(dataDir, "research", "narratives", "GOOGL");
      const thesisDir = path.join(dataDir, "thesis", "GOOGL");
      await fs.mkdir(repDir, { recursive: true });
      await fs.mkdir(evQ2, { recursive: true });
      await fs.mkdir(evQ3, { recursive: true });
      await fs.mkdir(barsDir, { recursive: true });
      await fs.mkdir(narDir, { recursive: true });
      await fs.mkdir(thesisDir, { recursive: true });

      await fs.writeFile(
        path.join(repDir, "GOOGL_2026Q3.md"),
        "# Q3\n披露日 2026-10-28\n## 正面\n- A\n## 负面\n- B\n",
      );
      await fs.writeFile(
        path.join(thesisDir, "draft.json"),
        JSON.stringify({
          schema_version: "v3",
          symbol: "GOOGL",
          company_name: "Alphabet Inc.",
          fiscal_period: "2026Q3",
          as_of_date: "2026-12-21",
          status: "draft",
          overall_summary: {
            composite_tier: "A",
            composite_trend: "stable",
            badge: "A",
            one_liner: "Test",
          },
          theses: [
            {
              id: "cloud",
              name: "Cloud",
              thesis_key: "cloud",
              tier: "A",
              trend: "stable",
              tier_history_path: "A",
              core_hypothesis: "H",
              business_metrics: {
                revenue_share_pct: 24,
                expected_growth_pct: 50,
                growth_contribution_pct: 12,
              },
            },
          ],
        }),
      );
      // Old quarter Q2 passed — must NOT verify active Q3!
      await fs.writeFile(
        path.join(evQ2, "financial-facts.json"),
        JSON.stringify({
          schema_version: "earnings-facts/v1",
          symbol: "GOOGL",
          fiscal_period: "2026Q2",
        }),
      );
      await fs.writeFile(
        path.join(evQ2, "fact-check.json"),
        JSON.stringify({ status: "passed", checked: 4, mismatched: 0, not_checked: 0 }),
      );
      // Active quarter Q3 extracted only, with not_checked > 0
      await fs.writeFile(
        path.join(evQ3, "financial-facts.json"),
        JSON.stringify({
          schema_version: "earnings-facts/v1",
          symbol: "GOOGL",
          fiscal_period: "2026Q3",
        }),
      );
      await fs.writeFile(
        path.join(evQ3, "fact-check.json"),
        JSON.stringify({ status: "passed", checked: 3, mismatched: 0, not_checked: 1 }),
      );

      await fs.writeFile(
        path.join(barsDir, "GOOGL.json"),
        JSON.stringify({
          bars: [
            { date: "2026-10-27", open: 320, high: 323, low: 319, close: 322 },
            { date: "2026-10-28", open: 323, high: 326, low: 321, close: 325 },
            { date: "2026-10-29", open: 286, high: 288, low: 280, close: 284 },
            { date: "2026-12-18", open: 280, high: 283, low: 279, close: 282 },
          ],
        }),
      );
      await fs.writeFile(
        path.join(narDir, "latest.json"),
        JSON.stringify({
          schema_version: "narrative/v1",
          isolation_tag: "consensus_narrative",
          allowed_stages: [2, 4, 5],
          symbol: "GOOGL",
          as_of_date: "2026-12-21",
          generated_at_utc: "2026-12-21T08:00:00Z",
          collector: { engine: "agy", model: "gemini-4-hydrogen", sources: ["sec_edgar_8k"] },
          dominant_bull_narratives: [],
          dominant_bear_narratives: [],
          recent_events: [
            {
              date: "2026-10-28",
              kind: "8k",
              title: "GOOGL 2026Q3 财报披露：FCF 转负",
              impact: "negative",
            },
            {
              date: "2026-10-28",
              kind: "8k",
              title: "发行 60 亿欧元债券融资公告",
              impact: "neutral",
            },
            {
              date: "2026-11-12",
              kind: "news",
              title: "反垄断诉讼引发大跌 5%",
              impact: "negative",
            },
            {
              date: "2025-10-29",
              kind: "news",
              title: "去年旧新闻早于首根K线",
              impact: "neutral",
            },
          ],
          leading_signal_readings: [],
          content_sha256: "deadbeef",
        }),
      );

      const canvas = await loadTickerGraphCanvasData("GOOGL", null);
      // Cross-quarter isolation & not_checked guard: Q3 is NOT verified by Q2 or not_checked:1
      expect(canvas.secVerificationStatus).toBe("extracted_unverified");
      expect(canvas.hasVerifiedSecFacts).toBe(false);

      // Out-of-range events get null returns (both after 2026-12-18 and before 2026-10-27)
      const draftMarker = canvas.timelineMarkers.find((m) => m.kind === "T");
      expect(draftMarker?.dayReturnPct).toBeNull();
      expect(draftMarker?.nextDayReturnPct).toBeNull();
      const oldMarker = canvas.timelineMarkers.find((m) => m.date === "2025-10-29");
      expect(oldMarker?.dayReturnPct).toBeNull();

      // Both 2026-10-28 8-Ks preserved (earnings merged, debt kept separately)
      const oct28E = canvas.timelineMarkers.filter(
        (m) => m.kind === "E" && m.date === "2026-10-28",
      );
      expect(oct28E).toHaveLength(2);
      expect(oct28E.some((m) => m.shortLabel === "发债融资 8-K")).toBe(true);

      // Non-earnings drop is not mislabeled as "财报日暴跌"
      const nov12 = canvas.timelineMarkers.find((m) => m.date === "2026-11-12");
      expect(nov12?.shortLabel).toBe("单日大跌");

      // Failed Q3 reconciliation returns "failed" even though Q2 passed
      await fs.writeFile(
        path.join(evQ3, "fact-check.json"),
        JSON.stringify({ status: "failed", checked: 3, mismatched: 1, not_checked: 0 }),
      );
      const failedCanvas = await loadTickerGraphCanvasData("GOOGL", null);
      expect(failedCanvas.secVerificationStatus).toBe("failed");
      expect(failedCanvas.hasVerifiedSecFacts).toBe(false);
      expect(failedCanvas.lineageFreshness.earnings.detail).toContain("未通过");
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("keeps requested symbol without silently falling back to GOOGL and links peer analyst reports", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "inversion-graph-sym-"));
    vi.stubEnv("INVERSION_DATA_DIR", dataDir);

    try {
      const thesisDir = path.join(dataDir, "thesis", "GOOGL");
      const analystDir = path.join(dataDir, "earnings", "reports", "analyst");
      await fs.mkdir(thesisDir, { recursive: true });
      await fs.mkdir(analystDir, { recursive: true });

      await fs.writeFile(
        path.join(thesisDir, "draft.json"),
        JSON.stringify({
          schema_version: "v3",
          symbol: "GOOGL",
          company_name: "Alphabet Inc.",
          fiscal_period: "2026Q3",
          as_of_date: "2026-12-21",
          status: "draft",
          overall_summary: {
            composite_tier: "A",
            composite_trend: "stable",
            badge: "A",
            one_liner: "GOOGL only",
          },
          theses: [
            {
              id: "cloud",
              name: "Cloud",
              thesis_key: "cloud",
              tier: "A",
              trend: "stable",
              tier_history_path: "A",
              core_hypothesis: "H",
              business_metrics: {
                revenue_share_pct: 24,
                expected_growth_pct: 50,
                growth_contribution_pct: 12,
              },
            },
          ],
        }),
      );

      await fs.writeFile(
        path.join(analystDir, "BIGTECH_V2_CLOUD_AI_2026Q3.md"),
        [
          "---",
          "symbols: [GOOGL, META, MSFT, AMZN, NVDA]",
          "as_of_date: 2026-12-21",
          "---",
          "# Big Tech v2 横向对比",
          "## 核心结论",
          "- 测试摘要",
        ].join("\n"),
      );

      const metaCanvas = await loadTickerGraphCanvasData("META", null);
      expect(metaCanvas.symbol).toBe("META");
      expect(metaCanvas.activeThesis).toBeNull();
      expect(metaCanvas.availableGraphSymbols).toContain("META");
      expect(metaCanvas.availableGraphSymbols).toContain("GOOGL");
      expect(metaCanvas.lineageFreshness.analyst.status).toBe("fresh");
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("never falls back to test fixtures when screener/bars cache is missing", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "inversion-graph-nobars-"));
    vi.stubEnv("INVERSION_DATA_DIR", dataDir);

    try {
      const nvdaCanvas = await loadTickerGraphCanvasData("NVDA", null);
      expect(nvdaCanvas.symbol).toBe("NVDA");
      expect(nvdaCanvas.priceBars).toEqual([]);
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("filters out invalid calendar dates, non-positive prices, and inverted OHLC from cached bars", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "inversion-graph-ohlc-"));
    vi.stubEnv("INVERSION_DATA_DIR", dataDir);

    try {
      const barsDir = path.join(dataDir, "screener", "bars");
      await fs.mkdir(barsDir, { recursive: true });
      await fs.writeFile(
        path.join(barsDir, "NVDA.json"),
        JSON.stringify({
          symbol: "NVDA",
          bars: [
            { date: "2026-02-30", open: 135, high: 138, low: 134, close: 137 },
            { date: "2026-12-17", open: 140, high: 136, low: 139, close: 138 },
            { date: "2026-12-18", open: 140, high: 142, low: 0, close: 141 },
            { date: "2026-12-21", open: 140.5, high: 143, low: 139.5, close: 141.44 },
          ],
        }),
      );

      const nvdaCanvas = await loadTickerGraphCanvasData("NVDA", null);
      expect(nvdaCanvas.priceBars).toEqual([
        { date: "2026-12-21", open: 140.5, high: 143, low: 139.5, close: 141.44 },
      ]);
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });
});
