const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  AgyRunner,
  DEFAULT_AGY_MODEL,
  DEFAULT_AGY_EFFORT,
  normalizeEffort,
  resolveAgyModel,
  buildAgyArgs,
  parseAgyVersion,
} = require("../lib/agy-runner");

test("AgyRunner - binary discovery and availability check", () => {
  const runner = new AgyRunner({
    projectRoot: path.resolve(__dirname, "../.."),
  });

  const availability = runner.checkAvailability();
  assert.equal(typeof availability.available, "boolean");
  if (availability.available) {
    assert.ok(availability.path.includes("agy"));
  }
});

test("AgyRunner - abort non-existent run returns false", () => {
  const runner = new AgyRunner({
    projectRoot: path.resolve(__dirname, "../.."),
  });

  const aborted = runner.abortRun("non-existent-run-id");
  assert.equal(aborted, false);
});

test("normalizeEffort - aligns with Gemini 4 Hydrogen official tiers and migrates legacy max", () => {
  assert.equal(normalizeEffort(undefined), DEFAULT_AGY_EFFORT);
  assert.equal(DEFAULT_AGY_EFFORT, "medium");
  assert.equal(normalizeEffort("low"), "low");
  assert.equal(normalizeEffort("medium"), "medium");
  assert.equal(normalizeEffort("high"), "high");
  assert.equal(normalizeEffort("xhigh"), "xhigh");
  assert.equal(normalizeEffort("max"), "xhigh");
  assert.equal(normalizeEffort("extra"), "xhigh");
  assert.equal(normalizeEffort("unknown"), "medium");
});

test("resolveAgyModel - defaults legacy/empty values to gemini-4-hydrogen", () => {
  assert.equal(resolveAgyModel(undefined), DEFAULT_AGY_MODEL);
  assert.equal(resolveAgyModel("default"), "gemini-4-hydrogen");
  assert.equal(resolveAgyModel("Gemini 3.8 Flash"), "gemini-4-hydrogen");
  assert.equal(resolveAgyModel("gemini-3.8-flash"), "gemini-4-hydrogen");
  assert.equal(resolveAgyModel("gemini-4-carbon"), "gemini-4-carbon");
});

test("buildAgyArgs - passes gemini-4-hydrogen and normalized effort flags", () => {
  const defaultArgs = buildAgyArgs({ prompt: "hello" });
  assert.deepEqual(defaultArgs, [
    "-p",
    "hello",
    "--output-format",
    "stream-json",
    "--dangerously-skip-permissions",
    "--effort",
    "medium",
    "--model",
    "gemini-4-hydrogen",
  ]);

  const xhighArgs = buildAgyArgs({
    prompt: "deep analysis",
    effort: "max",
    model: "gemini-4-hydrogen",
    agyConversationId: "conv-123",
  });
  assert.deepEqual(xhighArgs, [
    "-p",
    "deep analysis",
    "--output-format",
    "stream-json",
    "--dangerously-skip-permissions",
    "--effort",
    "xhigh",
    "--model",
    "gemini-4-hydrogen",
    "--conversation",
    "conv-123",
  ]);
});

test("parseAgyVersion and readUpdaterStatus parse local CLI metadata safely", (t) => {
  assert.equal(parseAgyVersion("1.5.7\n"), "1.5.7");
  assert.equal(parseAgyVersion("agy version 1.6.0-beta.1"), "1.6.0-beta.1");
  assert.equal(parseAgyVersion(""), null);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-updater-status-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });
  const statusFile = path.join(tempDir, "update_status.json");
  fs.writeFileSync(
    statusFile,
    JSON.stringify({ success: true, message: "Update successful, restart CLI to use" }),
    "utf8",
  );

  const runner = new AgyRunner({ projectRoot: path.resolve(__dirname, "../..") });
  const parsed = runner.readUpdaterStatus(statusFile);
  assert.equal(parsed.success, true);
  assert.equal(parsed.message, "Update successful, restart CLI to use");
  assert.ok(parsed.updatedAt);
  assert.equal(runner.readUpdaterStatus(path.join(tempDir, "missing.json")), null);
});

test("buildAgyArgs appends deduplicated --add-dir flags cleanly when provided", () => {
  const args = buildAgyArgs({
    prompt: "Check AAPL",
    effort: "high",
    model: "gemini-4-hydrogen",
    agyConversationId: "conv-abc",
    addDirs: ["/tmp/mcp-bridge", "", "/tmp/mcp-bridge", "/tmp/extra-dir"],
  });
  assert.deepEqual(args, [
    "-p",
    "Check AAPL",
    "--output-format",
    "stream-json",
    "--dangerously-skip-permissions",
    "--effort",
    "high",
    "--model",
    "gemini-4-hydrogen",
    "--add-dir",
    "/tmp/mcp-bridge",
    "--add-dir",
    "/tmp/extra-dir",
    "--conversation",
    "conv-abc",
  ]);
});

test("AgyRunner - runPrompt reports per-turn wall-clock durationSeconds instead of inflated session result duration_seconds", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-runner-duration-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const fakeCliPath = path.join(tempDir, "agy");
  fs.writeFileSync(
    fakeCliPath,
    `#!${process.execPath}
console.log(JSON.stringify({ event: "init", conversation_id: "conv-resumed" }));
setTimeout(() => {
  console.log(JSON.stringify({
    event: "result",
    result: { response: "done", duration_seconds: 50075, usage: { total_tokens: 42 } }
  }));
}, 35);
`,
    "utf8",
  );
  fs.chmodSync(fakeCliPath, 0o755);

  const runner = new AgyRunner({ projectRoot: tempDir, log: () => {} });
  runner.findBinary = () => fakeCliPath;

  const completions = [];
  const payload = await runner.runPrompt({
    runId: "run_wall_1",
    prompt: "hello",
    agyConversationId: "conv-resumed",
    onComplete: (item) => completions.push(item),
  });

  assert.equal(completions.length, 1);
  assert.equal(payload.text, "done");
  assert.ok(
    payload.durationSeconds >= 0.02 && payload.durationSeconds < 5,
    `expected per-turn wall duration in (0.02s, 5s), got ${payload.durationSeconds}`,
  );
  assert.equal(completions[0].durationSeconds, payload.durationSeconds);
});

test("AgyRunner - resets streamed token accumulation per agent_response step and prefers finalResult.response", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-runner-multistep-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const fakeCliPath = path.join(tempDir, "fake-agy.js");
  fs.writeFileSync(
    fakeCliPath,
    `#!${process.execPath}
console.log(JSON.stringify({ event: "init", conversation_id: "conv-multi-1" }));
console.log(JSON.stringify({
  event: "step_update",
  step_update: { step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "正在后台并行运行扫描...", thinking_delta: "step1" }
}));
console.log(JSON.stringify({
  event: "step_update",
  step_update: { step_index: 2, state: "ACTIVE", step_type: "tool", tool_name: "run_command", tool_info: { parameters: { CommandLine: "echo hi" } } }
}));
console.log(JSON.stringify({
  event: "step_update",
  step_update: { step_index: 2, state: "DONE", step_type: "tool", tool_name: "run_command", tool_info: { parameters: { CommandLine: "echo hi" }, output: "hi" } }
}));
console.log(JSON.stringify({
  event: "step_update",
  step_update: { step_index: 3, state: "ACTIVE", step_type: "agent_response", text_delta: "最终结论", thinking_delta: "step3" }
}));
console.log(JSON.stringify({
  event: "result",
  result: { response: "最终结论", duration_seconds: 12 }
}));
`,
    "utf8",
  );
  fs.chmodSync(fakeCliPath, 0o755);

  const runner = new AgyRunner({ projectRoot: tempDir, log: () => {} });
  runner.findBinary = () => fakeCliPath;

  const tokens = [];
  const thinkings = [];
  const completions = [];
  const payload = await runner.runPrompt({
    runId: "run_multi_1",
    prompt: "scan",
    onToken: (ev) => tokens.push(ev),
    onThinking: (ev) => thinkings.push(ev),
    onComplete: (ev) => completions.push(ev),
  });

  assert.deepEqual(
    tokens.map((t) => ({ stepIndex: t.stepIndex, accumulated: t.accumulated })),
    [
      { stepIndex: 1, accumulated: "正在后台并行运行扫描..." },
      { stepIndex: 3, accumulated: "最终结论" },
    ],
  );
  assert.equal(thinkings.at(-1).accumulated, "step1\n\nstep3");
  assert.equal(payload.text, "最终结论");
  assert.equal(completions[0].text, "最终结论");
});

test("AgyRunner - uses finalResult.response even when shorter than combined interim steps", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-runner-short-final-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const fakeCliPath = path.join(tempDir, "fake-agy.js");
  fs.writeFileSync(
    fakeCliPath,
    `#!${process.execPath}
console.log(JSON.stringify({ event: "init", conversation_id: "conv-short-final" }));
console.log(JSON.stringify({
  event: "step_update",
  step_update: { step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "很长的中间进度说明文本，应该被最终答复替换而不是污染最终回复" }
}));
console.log(JSON.stringify({
  event: "step_update",
  step_update: { step_index: 2, state: "ACTIVE", step_type: "agent_response", text_delta: "简短摘要" }
}));
console.log(JSON.stringify({
  event: "result",
  result: { response: "干净终稿" }
}));
`,
    "utf8",
  );
  fs.chmodSync(fakeCliPath, 0o755);

  const runner = new AgyRunner({ projectRoot: tempDir, log: () => {} });
  runner.findBinary = () => fakeCliPath;

  const payload = await runner.runPrompt({
    runId: "run_short_final",
    prompt: "hello",
  });

  assert.equal(payload.text, "干净终稿");
});

test("AgyRunner - runUpdate invalidates cached version so fast updates report updated=true", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-runner-update-cache-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const versionFile = path.join(tempDir, "version.txt");
  fs.writeFileSync(versionFile, "1.5.15\n", "utf8");
  const fakeCliPath = path.join(tempDir, "agy");
  fs.writeFileSync(
    fakeCliPath,
    `#!${process.execPath}
const fs = require("fs");
const arg = process.argv[2];
if (arg === "--version") {
  process.stdout.write(fs.readFileSync(${JSON.stringify(versionFile)}, "utf8"));
  process.exit(0);
}
if (arg === "update") {
  fs.writeFileSync(${JSON.stringify(versionFile)}, "1.5.16\\n", "utf8");
  console.log("Updated to 1.5.16");
  process.exit(0);
}
`,
    "utf8",
  );
  fs.chmodSync(fakeCliPath, 0o755);

  const runner = new AgyRunner({ projectRoot: tempDir, log: () => {} });
  runner.findBinary = () => fakeCliPath;

  const result = await runner.runUpdate();
  assert.equal(result.ok, true);
  assert.equal(result.previousVersion, "1.5.15");
  assert.equal(result.currentVersion, "1.5.16");
  assert.equal(result.updated, true);
  assert.equal(result.upToDate, false);
});

test("AgyRunner - runPrompt rejects when finalResult.status is ERROR even if code is 0", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-runner-result-error-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const fakeCliPath = path.join(tempDir, "agy");
  fs.writeFileSync(
    fakeCliPath,
    `#!${process.execPath}
console.log(JSON.stringify({ event: "init", conversation_id: "conv-err-1" }));
console.log(JSON.stringify({
  event: "step_update",
  step_update: { step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "partial" }
}));
console.log(JSON.stringify({
  event: "result",
  result: { status: "ERROR", error: "Model quota exhausted" }
}));
`,
    "utf8",
  );
  fs.chmodSync(fakeCliPath, 0o755);

  const runner = new AgyRunner({ projectRoot: tempDir, log: () => {} });
  runner.findBinary = () => fakeCliPath;

  const errors = [];
  await assert.rejects(
    () =>
      runner.runPrompt({
        runId: "run_err_1",
        prompt: "hello",
        onError: (err) => errors.push(err),
      }),
    /Model quota exhausted/,
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /Model quota exhausted/);
});

test("AgyRunner - strips concatenated interim progress steps from finalResult.response", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-runner-strip-interim-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const fakeCliPath = path.join(tempDir, "agy");
  fs.writeFileSync(
    fakeCliPath,
    `#!${process.execPath}
console.log(JSON.stringify({ event: "init", conversation_id: "conv-strip-1" }));
console.log(JSON.stringify({
  event: "step_update",
  step_update: { step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "已完成 Stage 1 初筛，正在等待精扫。" }
}));
console.log(JSON.stringify({
  event: "step_update",
  step_update: { step_index: 2, state: "ACTIVE", step_type: "agent_response", text_delta: "正在补充扫描 12/04 到期日。" }
}));
console.log(JSON.stringify({
  event: "step_update",
  step_update: { step_index: 3, state: "ACTIVE", step_type: "agent_response", text_delta: "### 本周收租最终结论\\nS级候选：QQQ" }
}));
console.log(JSON.stringify({
  event: "result",
  result: { response: "已完成 Stage 1 初筛，正在等待精扫。\\n正在补充扫描 12/04 到期日。\\n### 本周收租最终结论\\nS级候选：QQQ" }
}));
`,
    "utf8",
  );
  fs.chmodSync(fakeCliPath, 0o755);

  const runner = new AgyRunner({ projectRoot: tempDir, log: () => {} });
  runner.findBinary = () => fakeCliPath;

  const payload = await runner.runPrompt({
    runId: "run_strip_1",
    prompt: "scan",
  });

  assert.equal(payload.text, "### 本周收租最终结论\nS级候选：QQQ");
});

test("AgyRunner - preserves multi-step substantive analysis when ending with a short closing step", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-runner-keep-multi-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const fakeCliPath = path.join(tempDir, "agy");
  fs.writeFileSync(
    fakeCliPath,
    `#!${process.execPath}
console.log(JSON.stringify({ event: "init", conversation_id: "conv-keep-1" }));
console.log(JSON.stringify({
  event: "step_update",
  step_update: { step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "### 市场综述\\nQQQ 当前 IVP 92%，适合卖方结构。" }
}));
console.log(JSON.stringify({
  event: "step_update",
  step_update: { step_index: 2, state: "ACTIVE", step_type: "agent_response", text_delta: "## 风险提示\\n开盘请核对 IBKR 实时盘口。" }
}));
console.log(JSON.stringify({
  event: "result",
  result: { response: "### 市场综述\\nQQQ 当前 IVP 92%，适合卖方结构。\\n\\n## 风险提示\\n开盘请核对 IBKR 实时盘口。" }
}));
`,
    "utf8",
  );
  fs.chmodSync(fakeCliPath, 0o755);

  const runner = new AgyRunner({ projectRoot: tempDir, log: () => {} });
  runner.findBinary = () => fakeCliPath;

  const payload = await runner.runPrompt({
    runId: "run_keep_1",
    prompt: "analyze",
  });

  assert.equal(
    payload.text,
    "### 市场综述\nQQQ 当前 IVP 92%，适合卖方结构。\n\n## 风险提示\n开盘请核对 IBKR 实时盘口。",
  );
});

test("AgyRunner - strips managed credentials from child env and redacts prompt in logs", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-runner-sanitize-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const prevOmdoKey = process.env.OMDO_API_KEY;
  process.env.OMDO_API_KEY = "omdo-top-secret-value";
  t.after(() => {
    if (prevOmdoKey === undefined) delete process.env.OMDO_API_KEY;
    else process.env.OMDO_API_KEY = prevOmdoKey;
  });

  const fakeCliPath = path.join(tempDir, "agy");
  fs.writeFileSync(
    fakeCliPath,
    `#!${process.execPath}
console.log(JSON.stringify({ event: "result", result: { response: "env:" + (process.env.OMDO_API_KEY || "STRIPPED") } }));
`,
    "utf8",
  );
  fs.chmodSync(fakeCliPath, 0o755);

  const logs = [];
  const runner = new AgyRunner({ projectRoot: tempDir, log: (msg) => logs.push(msg) });
  runner.findBinary = () => fakeCliPath;

  const secretPrompt = "IBKR_ACCOUNT_U123456_PRIVATE_PROMPT";
  const payload = await runner.runPrompt({
    runId: "run_sanitize_1",
    prompt: secretPrompt,
  });

  assert.equal(payload.text, "env:STRIPPED");
  assert.equal(logs.some((line) => line.includes(secretPrompt)), false);
  assert.equal(logs.some((line) => line.includes("[redacted len=")), true);
});
