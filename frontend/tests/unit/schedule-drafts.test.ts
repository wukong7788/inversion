import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { action as graphDraftAction } from "~/routes/api.graph-draft";
import { listPendingGraphDrafts, promoteGraphDraftsBatch } from "~/utils/graph-draft.server";

function buildValidV3Thesis(
  symbol: string,
  period: string,
  compiledAtUtc: string,
  tier = "A",
  status: "draft" | "published" = "draft",
) {
  return {
    schema_version: "v3",
    symbol,
    company_name: `${symbol} Corp.`,
    fiscal_period: period,
    as_of_date: "2026-12-20",
    status,
    overall_summary: {
      composite_tier: tier,
      composite_trend: "stable",
      badge: `${tier} · 稳健`,
      one_liner: `${symbol} ${period} 测试主线`,
    },
    theses: [
      {
        id: "core",
        name: "Core Growth",
        thesis_key: "core_growth",
        tier,
        trend: "stable",
        tier_history_path: tier,
        core_hypothesis: "Demand scales profitably.",
        business_metrics: {
          revenue_share_pct: 60,
          expected_growth_pct: 25,
          growth_contribution_pct: 15,
        },
      },
    ],
    variant_perception: {
      status: "edge",
      consensus_view: "Market expects deceleration.",
      first_principles_reality: "Unit economics expand.",
      mismatch_mechanism: "Operating leverage.",
    },
    kill_switches: [
      {
        id: "ks_1",
        condition: "Growth drops below 10%",
        metric: "YoY_Growth",
        threshold: "< 10%",
        status: "safe",
        action: "Downgrade tier",
      },
    ],
    lineage: {
      compiled_at_utc: compiledAtUtc,
    },
  };
}

describe("schedule pending drafts & batch promotion", () => {
  let tempDataDir: string;
  let originalDataDir: string | undefined;

  beforeEach(async () => {
    originalDataDir = process.env.INVERSION_DATA_DIR;
    tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "inversion-sched-drafts-"));
    process.env.INVERSION_DATA_DIR = tempDataDir;
  });

  afterEach(async () => {
    if (originalDataDir === undefined) {
      delete process.env.INVERSION_DATA_DIR;
    } else {
      process.env.INVERSION_DATA_DIR = originalDataDir;
    }
    await fs.rm(tempDataDir, { recursive: true, force: true });
  });

  it("lists pending drafts sorted newest-first, flags invalid v3 drafts, and computes published diff", async () => {
    const nvdaDir = path.join(tempDataDir, "thesis", "NVDA");
    const aaplDir = path.join(tempDataDir, "thesis", "AAPL");
    const badDir = path.join(tempDataDir, "thesis", "MSFT");
    const nvdaChainDir = path.join(tempDataDir, "research", "logic_chains", "NVDA");

    await fs.mkdir(nvdaDir, { recursive: true });
    await fs.mkdir(aaplDir, { recursive: true });
    await fs.mkdir(badDir, { recursive: true });
    await fs.mkdir(nvdaChainDir, { recursive: true });

    await fs.writeFile(
      path.join(nvdaDir, "latest.json"),
      JSON.stringify(
        buildValidV3Thesis("NVDA", "2026Q2", "2026-09-01T00:00:00Z", "B", "published"),
      ),
    );
    await fs.writeFile(
      path.join(nvdaDir, "draft.json"),
      JSON.stringify(buildValidV3Thesis("NVDA", "2026Q3", "2026-12-20T10:00:00Z", "A", "draft")),
    );
    await fs.writeFile(
      path.join(nvdaChainDir, "draft.json"),
      JSON.stringify({
        schema_version: "logic-chain/v1",
        symbol: "NVDA",
        fiscal_period: "2026Q3",
        as_of_date: "2026-12-20",
        status: "draft",
        nodes: [
          {
            id: "n1",
            column: "leading_signal",
            title: "Data Center Orders",
            detail: "Backlog > 4 quarters",
            claim_type: "inference",
            evidence_ids: [],
          },
        ],
        edges: [],
      }),
    );

    await fs.writeFile(
      path.join(aaplDir, "draft.json"),
      JSON.stringify(buildValidV3Thesis("AAPL", "2026Q4", "2026-12-21T08:00:00Z", "A", "draft")),
    );

    // MSFT v3 draft missing kill_switches should be non-promotable
    const badDraft = buildValidV3Thesis("MSFT", "2026Q1", "2026-12-19T08:00:00Z", "B", "draft");
    badDraft.kill_switches = [];
    await fs.writeFile(path.join(badDir, "draft.json"), JSON.stringify(badDraft));

    const pending = await listPendingGraphDrafts();
    expect(pending.map((p) => p.symbol)).toEqual(["AAPL", "NVDA", "MSFT"]);

    const aapl = pending[0];
    expect(aapl.canPromote).toBe(true);
    expect(aapl.hasPublished).toBe(false);

    const nvda = pending[1];
    expect(nvda.canPromote).toBe(true);
    expect(nvda.hasPublished).toBe(true);
    expect(nvda.hasLogicChainDraft).toBe(true);
    expect(nvda.diff?.publishedPeriod).toBe("2026Q2");
    expect(nvda.diff?.draftPeriod).toBe("2026Q3");
    expect(nvda.diff?.tierChanged).toBe(true);

    const msft = pending[2];
    expect(msft.canPromote).toBe(false);
    expect(msft.validationError).toContain("kill_switch");
  });

  it("batch promotes valid drafts + logic chains and reports partial failures cleanly", async () => {
    const nvdaDir = path.join(tempDataDir, "thesis", "NVDA");
    const aaplDir = path.join(tempDataDir, "thesis", "AAPL");
    const badDir = path.join(tempDataDir, "thesis", "MSFT");
    const nvdaChainDir = path.join(tempDataDir, "research", "logic_chains", "NVDA");

    await fs.mkdir(nvdaDir, { recursive: true });
    await fs.mkdir(aaplDir, { recursive: true });
    await fs.mkdir(badDir, { recursive: true });
    await fs.mkdir(nvdaChainDir, { recursive: true });

    await fs.writeFile(
      path.join(nvdaDir, "draft.json"),
      JSON.stringify(buildValidV3Thesis("NVDA", "2026Q3", "2026-12-20T10:00:00Z")),
    );
    await fs.writeFile(
      path.join(nvdaChainDir, "draft.json"),
      JSON.stringify({
        schema_version: "logic-chain/v1",
        symbol: "NVDA",
        fiscal_period: "2026Q3",
        as_of_date: "2026-12-20",
        status: "draft",
        nodes: [
          {
            id: "n1",
            column: "leading_signal",
            title: "Data Center Orders",
            detail: "Backlog > 4 quarters",
            claim_type: "inference",
            evidence_ids: [],
          },
        ],
        edges: [],
      }),
    );
    await fs.writeFile(
      path.join(aaplDir, "draft.json"),
      JSON.stringify(buildValidV3Thesis("AAPL", "2026Q4", "2026-12-21T08:00:00Z")),
    );
    const badDraft = buildValidV3Thesis("MSFT", "2026Q1", "2026-12-19T08:00:00Z");
    badDraft.kill_switches = [];
    await fs.writeFile(path.join(badDir, "draft.json"), JSON.stringify(badDraft));

    const res = await promoteGraphDraftsBatch(["NVDA", "AAPL", "MSFT"]);
    expect(res.ok).toBe(false);
    expect(res.partial).toBe(true);
    expect(res.promoted).toEqual([
      { symbol: "NVDA", promotedPeriod: "2026Q3" },
      { symbol: "AAPL", promotedPeriod: "2026Q4" },
    ]);
    expect(res.failed).toHaveLength(1);
    expect(res.failed[0].symbol).toBe("MSFT");

    const nvdaLatest = JSON.parse(await fs.readFile(path.join(nvdaDir, "latest.json"), "utf-8"));
    expect(nvdaLatest.status).toBe("published");
    await expect(fs.access(path.join(nvdaDir, "draft.json"))).rejects.toThrow();
    await expect(fs.access(path.join(nvdaChainDir, "latest.json"))).resolves.toBeUndefined();
    await expect(fs.access(path.join(nvdaChainDir, "draft.json"))).rejects.toThrow();

    const nvdaHistory = JSON.parse(await fs.readFile(path.join(nvdaDir, "history.json"), "utf-8"));
    expect(nvdaHistory).toHaveLength(1);
    expect(nvdaHistory[0].fiscal_period).toBe("2026Q3");
  });

  it("handles api.graph-draft batch_promote action with origin checks and empty guard", async () => {
    const forbiddenForm = new FormData();
    forbiddenForm.set("intent", "batch_promote");
    forbiddenForm.append("symbols", "NVDA");
    const forbiddenRes = await graphDraftAction({
      request: new Request("http://localhost/api/graph-draft", {
        method: "POST",
        headers: { origin: "https://evil.example" },
        body: forbiddenForm,
      }),
    } as never);
    expect(forbiddenRes.status).toBe(403);

    const emptyForm = new FormData();
    emptyForm.set("intent", "batch_promote");
    const emptyRes = await graphDraftAction({
      request: new Request("http://localhost/api/graph-draft", {
        method: "POST",
        headers: { origin: "http://localhost" },
        body: emptyForm,
      }),
    } as never);
    expect(emptyRes.status).toBe(400);

    const nvdaDir = path.join(tempDataDir, "thesis", "NVDA");
    const aaplDir = path.join(tempDataDir, "thesis", "AAPL");
    await fs.mkdir(nvdaDir, { recursive: true });
    await fs.mkdir(aaplDir, { recursive: true });
    await fs.writeFile(
      path.join(nvdaDir, "draft.json"),
      JSON.stringify(buildValidV3Thesis("NVDA", "2026Q3", "2026-12-20T10:00:00Z")),
    );
    await fs.writeFile(
      path.join(aaplDir, "draft.json"),
      JSON.stringify(buildValidV3Thesis("AAPL", "2026Q4", "2026-12-21T08:00:00Z")),
    );

    const validForm = new FormData();
    validForm.set("intent", "batch_promote");
    validForm.append("symbols", "NVDA");
    validForm.append("symbols", "AAPL");
    const validRes = await graphDraftAction({
      request: new Request("http://localhost/api/graph-draft", {
        method: "POST",
        headers: { origin: "http://localhost" },
        body: validForm,
      }),
    } as never);
    expect(validRes.status).toBe(200);
    const body = (await validRes.json()) as {
      ok: boolean;
      promoted: Array<{ symbol: string }>;
    };
    expect(body.ok).toBe(true);
    expect(body.promoted.map((x) => x.symbol)).toEqual(["NVDA", "AAPL"]);
  });

  it("enforces S-tier >= 10% share, edge mismatch_mechanism, quantitative kill_switches, and logic-chain gates", async () => {
    const sTierDir = path.join(tempDataDir, "thesis", "STIER");
    const edgeDir = path.join(tempDataDir, "thesis", "NOEDGE");
    const clicheDir = path.join(tempDataDir, "thesis", "CLICHE");
    const badChainThesisDir = path.join(tempDataDir, "thesis", "BADCHN");
    const badChainDir = path.join(tempDataDir, "research", "logic_chains", "BADCHN");

    await fs.mkdir(sTierDir, { recursive: true });
    await fs.mkdir(edgeDir, { recursive: true });
    await fs.mkdir(clicheDir, { recursive: true });
    await fs.mkdir(badChainThesisDir, { recursive: true });
    await fs.mkdir(badChainDir, { recursive: true });

    const sTierBad = buildValidV3Thesis("STIER", "2026Q3", "2026-12-20T10:00:00Z", "S");
    sTierBad.theses[0].tier = "S";
    sTierBad.theses[0].business_metrics.revenue_share_pct = 8.5;
    await fs.writeFile(path.join(sTierDir, "draft.json"), JSON.stringify(sTierBad));

    const edgeBad = buildValidV3Thesis("NOEDGE", "2026Q3", "2026-12-20T10:00:00Z");
    edgeBad.variant_perception.mismatch_mechanism = "   ";
    await fs.writeFile(path.join(edgeDir, "draft.json"), JSON.stringify(edgeBad));

    const clicheBad = buildValidV3Thesis("CLICHE", "2026Q3", "2026-12-20T10:00:00Z");
    clicheBad.kill_switches[0].threshold = "Macro competition intensifies";
    await fs.writeFile(path.join(clicheDir, "draft.json"), JSON.stringify(clicheBad));

    await fs.writeFile(
      path.join(badChainThesisDir, "draft.json"),
      JSON.stringify(buildValidV3Thesis("BADCHN", "2026Q3", "2026-12-20T10:00:00Z")),
    );
    await fs.writeFile(
      path.join(badChainDir, "draft.json"),
      JSON.stringify({
        schema_version: "logic-chain/v1",
        symbol: "BADCHN",
        fiscal_period: "2026Q3",
        as_of_date: "2026-12-20",
        status: "draft",
        nodes: [
          {
            id: "n1",
            column: "premise",
            title: "Only Premise",
            detail: "Missing leading_signal",
            claim_type: "inference",
            evidence_ids: [],
          },
        ],
        edges: [],
      }),
    );

    const pending = await listPendingGraphDrafts();
    const bySym = Object.fromEntries(pending.map((p) => [p.symbol, p]));
    expect(bySym.STIER.canPromote).toBe(false);
    expect(bySym.STIER.validationError).toContain("10%");
    expect(bySym.NOEDGE.canPromote).toBe(false);
    expect(bySym.NOEDGE.validationError).toContain("mismatch_mechanism");
    expect(bySym.CLICHE.canPromote).toBe(false);
    expect(bySym.CLICHE.validationError).toContain("kill_switch");
    expect(bySym.BADCHN.canPromote).toBe(false);
    expect(bySym.BADCHN.validationError).toContain("leading_signal");

    const batchRes = await promoteGraphDraftsBatch(["STIER", "NOEDGE", "CLICHE", "BADCHN"]);
    expect(batchRes.ok).toBe(false);
    expect(batchRes.promoted).toHaveLength(0);
    expect(batchRes.failed).toHaveLength(4);
    await expect(fs.access(path.join(badChainThesisDir, "latest.json"))).rejects.toThrow();
  });
});
