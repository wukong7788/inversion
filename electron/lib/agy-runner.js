const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn, execSync, execFileSync } = require("child_process");
const { credentialSafeEnvironment } = require("./settings-store");

const DEFAULT_AGY_MODEL = "gemini-4-hydrogen";
const DEFAULT_AGY_EFFORT = "medium";
const VALID_EFFORTS = new Set(["low", "medium", "high", "xhigh"]);
const LEGACY_AGY_MODELS = new Set(["default", "gemini-3.8-flash", "Gemini 3.8 Flash"]);

/**
 * Normalizes reasoning effort to supported Antigravity CLI tiers (low|medium|high|xhigh).
 * Maps legacy "max" and UI label "extra" to "xhigh".
 * @param {string} [effort]
 * @returns {"low"|"medium"|"high"|"xhigh"}
 */
function normalizeEffort(effort) {
  const value = String(effort || "").trim().toLowerCase();
  if (value === "max" || value === "extra") {
    return "xhigh";
  }
  return VALID_EFFORTS.has(value) ? value : DEFAULT_AGY_EFFORT;
}

/**
 * Resolves the target model identifier, falling back to gemini-4-hydrogen for legacy/empty values.
 * @param {string} [model]
 * @returns {string}
 */
function resolveAgyModel(model) {
  const value = String(model || "").trim();
  if (!value || LEGACY_AGY_MODELS.has(value)) {
    return DEFAULT_AGY_MODEL;
  }
  return value;
}

/**
 * Builds the CLI argument vector for `agy -p`.
 * @param {Object} params
 * @param {string} params.prompt
 * @param {string} [params.effort]
 * @param {string} [params.model]
 * @param {string|null} [params.agyConversationId]
 * @param {string[]} [params.addDirs]
 * @returns {string[]}
 */
function buildAgyArgs({
  prompt,
  effort = DEFAULT_AGY_EFFORT,
  model = DEFAULT_AGY_MODEL,
  agyConversationId = null,
  addDirs = [],
}) {
  const resolvedEffort = normalizeEffort(effort);
  const resolvedModel = resolveAgyModel(model);
  const args = [
    "-p",
    prompt,
    "--output-format",
    "stream-json",
    "--dangerously-skip-permissions",
    "--effort",
    resolvedEffort,
    "--model",
    resolvedModel,
  ];

  if (Array.isArray(addDirs) && addDirs.length > 0) {
    const seen = new Set();
    for (const dir of addDirs) {
      const cleaned = String(dir || "").trim();
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);
      args.push("--add-dir", cleaned);
    }
  }

  if (agyConversationId) {
    args.push("--conversation", agyConversationId);
  }

  return args;
}

/**
 * Extracts semantic version string (e.g. "1.5.7") from `agy --version` output.
 * @param {string} [rawOutput]
 * @returns {string|null}
 */
function parseAgyVersion(rawOutput) {
  const text = String(rawOutput || "").trim();
  if (!text) return null;
  const semverMatch = text.match(/\b(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\b/);
  return semverMatch ? semverMatch[1] : text.split(/\s+/)[0] || null;
}

/**
 * Builds child environment with expanded PATH for macOS GUI launches.
 * @returns {NodeJS.ProcessEnv}
 */
function buildExpandedEnv() {
  const env = credentialSafeEnvironment(process.env);
  const extraPaths = [
    path.join(os.homedir(), ".local", "bin"),
    path.join(os.homedir(), ".moomoo", "bin"),
    path.join(os.homedir(), "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  env.PATH = `${extraPaths.join(":")}:${env.PATH || ""}`;
  return env;
}

function redactAgyLogArgs(args, promptLength) {
  const redacted = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "-p" && i + 1 < args.length) {
      redacted.push("-p", `[redacted len=${promptLength}]`);
      i += 1;
    } else {
      redacted.push(args[i]);
    }
  }
  return redacted;
}

function isInterimProgressStep(text) {
  const trimmed = typeof text === "string" ? text.trim() : "";
  if (!trimmed || trimmed.length > 240) return false;
  if (/^#{1,6}\s/m.test(trimmed) || trimmed.includes("```") || /\n\|/.test(trimmed)) {
    return false;
  }
  return /(正在|已完成|先(?:运行|执行|扫描|查看|检查|获取|查询|读取|确认|汇总)|接下来|下面|让我|稍等|正在等待|补充扫描|Stage\s*\d|Step\s*\d|Running\b|Scanning\b|Fetching\b|Checking\b|Waiting\b)/i.test(
    trimmed,
  );
}

function resolveCleanFinalResponse(finalResponse, stepTexts, lastNonEmptyStepText) {
  const rawFinal = typeof finalResponse === "string" ? finalResponse : "";
  const finalTrimmed = rawFinal.trim();
  const fallbackLast = typeof lastNonEmptyStepText === "string" ? lastNonEmptyStepText : "";
  if (!finalTrimmed) {
    return fallbackLast;
  }
  const nonEmptySteps = Array.isArray(stepTexts)
    ? stepTexts.map((t) => (typeof t === "string" ? t.trim() : "")).filter(Boolean)
    : [];
  const lastTrimmed = fallbackLast.trim();
  if (nonEmptySteps.length >= 2 && lastTrimmed) {
    const firstTrimmed = nonEmptySteps[0];
    const precedingAreInterim = nonEmptySteps.slice(0, -1).every(isInterimProgressStep);
    if (
      precedingAreInterim &&
      finalTrimmed !== lastTrimmed &&
      finalTrimmed.startsWith(firstTrimmed) &&
      finalTrimmed.endsWith(lastTrimmed)
    ) {
      return fallbackLast;
    }
  }
  return rawFinal;
}

class AgyRunner {
  /**
   * @param {Object} options
   * @param {string} [options.customBinaryPath] Optional explicit binary path
   * @param {string} options.projectRoot Working directory for agy (must be project root)
   * @param {Function} [options.log] Logger function
   */
  constructor({ customBinaryPath = null, projectRoot, log = () => {} }) {
    this.customBinaryPath = customBinaryPath;
    this.projectRoot = projectRoot;
    this.log = log;
    this.activeProcesses = new Map(); // runId -> ChildProcess
    this.abortTimers = new Map(); // runId -> NodeJS.Timeout
    this.updateInFlight = null;
    this.binaryCache = null;
    this.versionCache = null;
  }

  /**
   * Resolves the agy binary path (cached briefly to avoid repeated shell probes)
   * @returns {string|null}
   */
  findBinary() {
    const cacheTtlMs = 15_000;
    const now = Date.now();
    const envAgyPath = process.env.AGY_PATH || "";
    if (
      this.binaryCache &&
      now < this.binaryCache.expiresAt &&
      this.binaryCache.customBinaryPath === this.customBinaryPath &&
      this.binaryCache.envAgyPath === envAgyPath &&
      (!this.binaryCache.path || fs.existsSync(this.binaryCache.path))
    ) {
      return this.binaryCache.path;
    }

    const cacheResult = (resolved) => {
      this.binaryCache = {
        path: resolved,
        customBinaryPath: this.customBinaryPath,
        envAgyPath,
        expiresAt: Date.now() + cacheTtlMs,
      };
      return resolved;
    };

    if (this.customBinaryPath && fs.existsSync(this.customBinaryPath)) {
      return cacheResult(this.customBinaryPath);
    }

    if (envAgyPath && fs.existsSync(envAgyPath)) {
      return cacheResult(envAgyPath);
    }

    const candidatePaths = [
      path.join(os.homedir(), ".local", "bin", "agy"),
      path.join(os.homedir(), "bin", "agy"),
      "/opt/homebrew/bin/agy",
      "/usr/local/bin/agy",
      "/usr/bin/agy",
    ];

    for (const p of candidatePaths) {
      if (fs.existsSync(p)) {
        return cacheResult(p);
      }
    }

    // Try standard which
    try {
      const detected = execSync("which agy", { encoding: "utf8" }).trim();
      if (detected && fs.existsSync(detected)) {
        return cacheResult(detected);
      }
    } catch {
      // not in standard which
    }

    // Try login shell which for macOS GUI environment
    try {
      const detected = execSync("zsh -lc 'which agy'", { encoding: "utf8", timeout: 2000 }).trim();
      if (detected && fs.existsSync(detected)) {
        return cacheResult(detected);
      }
    } catch {
      // ignore
    }

    return cacheResult(null);
  }

  /**
   * Checks if agy binary is available
   * @returns {{ available: boolean, path: string|null }}
   */
  checkAvailability() {
    const binPath = this.findBinary();
    return {
      available: Boolean(binPath),
      path: binPath,
    };
  }

  /**
   * Queries installed local agy CLI version via `agy --version`.
   * @param {string|null} [resolvedPath]
   * @returns {string|null}
   */
  getVersion(resolvedPath = null) {
    const binPath = resolvedPath || this.findBinary();
    if (!binPath) return null;
    const now = Date.now();
    if (
      this.versionCache &&
      now < this.versionCache.expiresAt &&
      this.versionCache.binPath === binPath
    ) {
      return this.versionCache.version;
    }
    try {
      const output = execFileSync(binPath, ["--version"], {
        encoding: "utf8",
        timeout: 3000,
        env: buildExpandedEnv(),
      });
      const version = parseAgyVersion(output);
      this.versionCache = { binPath, version, expiresAt: Date.now() + 15_000 };
      return version;
    } catch {
      this.versionCache = { binPath, version: null, expiresAt: Date.now() + 15_000 };
      return null;
    }
  }

  /**
   * Reads the local agy updater status file if present.
   * @param {string} [statusPath]
   * @returns {{ success: boolean, message: string, updatedAt: string|null }|null}
   */
  readUpdaterStatus(
    statusPath = path.join(os.homedir(), ".gemini", "antigravity-cli", "updater", "update_status.json"),
  ) {
    try {
      if (!fs.existsSync(statusPath)) return null;
      const raw = JSON.parse(fs.readFileSync(statusPath, "utf8"));
      const stat = fs.statSync(statusPath);
      return {
        success: Boolean(raw?.success),
        message: typeof raw?.message === "string" ? raw.message.trim() : "",
        updatedAt: Number.isFinite(stat?.mtimeMs) ? new Date(stat.mtimeMs).toISOString() : null,
      };
    } catch {
      return null;
    }
  }

  /**
   * Runs `agy update` against the local agy installation and compares versions.
   * @returns {Promise<{ ok: boolean, previousVersion: string|null, currentVersion: string|null, updated: boolean, upToDate: boolean, message: string }>}
   */
  async runUpdate() {
    if (this.updateInFlight) {
      return this.updateInFlight;
    }

    this.updateInFlight = (async () => {
      const binPath = this.findBinary();
      if (!binPath) {
        return {
          ok: false,
          previousVersion: null,
          currentVersion: null,
          updated: false,
          upToDate: false,
          message: "未检测到本机 agy CLI（请先在终端安装 Antigravity CLI）。",
        };
      }

      const previousVersion = this.getVersion(binPath);
      this.log(`[AgyRunner] Checking/applying update via: ${binPath} update`);

      return new Promise((resolve) => {
        const child = spawn(binPath, ["update"], {
          cwd: this.projectRoot,
          env: buildExpandedEnv(),
          stdio: ["ignore", "pipe", "pipe"],
        });

        let stdout = "";
        let stderr = "";
        let settled = false;
        const finish = (result) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(result);
        };

        const timer = setTimeout(() => {
          try {
            child.kill("SIGTERM");
          } catch {
            // ignore
          }
          finish({
            ok: false,
            previousVersion,
            currentVersion: this.getVersion(binPath) || previousVersion,
            updated: false,
            upToDate: false,
            message: "检查/更新超时，请在终端执行 agy update 查看详情。",
          });
        }, 120_000);

        child.stdout.on("data", (chunk) => {
          stdout += chunk.toString("utf8");
        });
        child.stderr.on("data", (chunk) => {
          stderr += chunk.toString("utf8");
        });
        child.on("error", (err) => {
          finish({
            ok: false,
            previousVersion,
            currentVersion: previousVersion,
            updated: false,
            upToDate: false,
            message: err.message || "执行 agy update 失败",
          });
        });
        child.on("close", (code) => {
          this.versionCache = null;
          const currentVersion = this.getVersion(binPath) || previousVersion;
          const updated = Boolean(
            previousVersion && currentVersion && previousVersion !== currentVersion,
          );
          const stripAnsiAndCr = (text) =>
            text
              .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
              .replace(/\r+/g, "\n")
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean)
              .join("\n");
          const combined = stripAnsiAndCr(`${stdout}\n${stderr}`);
          const updaterStatus = this.readUpdaterStatus();
          const fallbackMsg = updated
            ? `已从 v${previousVersion} 更新至 v${currentVersion}`
            : code === 0
              ? `当前已是最新版本${currentVersion ? ` (v${currentVersion})` : ""}`
              : `agy update exited with code ${code}`;
          finish({
            ok: code === 0,
            previousVersion,
            currentVersion,
            updated,
            upToDate: code === 0 && !updated,
            message: combined || updaterStatus?.message || fallbackMsg,
          });
        });
      });
    })().finally(() => {
      this.updateInFlight = null;
    });

    return this.updateInFlight;
  }

  /**
   * Runs agy with stream-json format
   * @param {Object} params
   * @param {string} params.prompt User prompt
   * @param {string} params.runId Unique identifier for this run
   * @param {string} [params.agyConversationId] Existing agy conversation ID to resume
   * @param {Function} [params.onInit] Called when agy emits init event with conversation_id
   * @param {Function} [params.onToken] Called with streamed text delta
   * @param {Function} [params.onToolCall] Called when tool begins execution
   * @param {Function} [params.onToolResult] Called when tool finishes execution
   * @param {Function} [params.onComplete] Called when run finishes successfully
   * @param {Function} [params.onError] Called if error occurs
   * @returns {Promise<Object>} Final result object
   */
  async runPrompt({
    prompt,
    runId,
    agyConversationId = null,
    effort = DEFAULT_AGY_EFFORT,
    model = DEFAULT_AGY_MODEL,
    addDirs = [],
    onInit = () => {},
    onToken = () => {},
    onThinking = () => {},
    onToolCall = () => {},
    onToolResult = () => {},
    onComplete = () => {},
    onError = () => {},
  }) {
    const binPath = this.findBinary();
    if (!binPath) {
      const err = new Error(
        "Antigravity CLI (agy) not found. Please ensure agy is installed in ~/.local/bin/agy or your PATH.",
      );
      onError(err);
      throw err;
    }

    const args = buildAgyArgs({
      prompt,
      effort,
      model,
      agyConversationId,
      addDirs,
    });

    const loggedArgs = redactAgyLogArgs(args, String(prompt || "").length);
    this.log(`[AgyRunner] Spawning: ${binPath} ${loggedArgs.join(" ")} in ${this.projectRoot}`);

    // Build environment with expanded PATH
    const env = buildExpandedEnv();

    return new Promise((resolve, reject) => {
      const runStartedAtMs = Date.now();
      const child = spawn(binPath, args, {
        cwd: this.projectRoot,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });

      this.activeProcesses.set(runId, child);

      let stdoutBuffer = "";
      let stderrBuffer = "";
      let capturedAgyConvId = agyConversationId;
      let finalResult = null;
      let currentResponseStepIndex = null;
      let currentStepText = "";
      let lastNonEmptyStepText = "";
      const completedStepTexts = [];
      let currentThinkingStepIndex = null;
      let accumulatedThinking = "";
      const toolStartTimes = new Map();

      const processLine = (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;

        try {
          const parsed = JSON.parse(trimmed);
          const eventType = parsed.event;

          if (eventType === "init") {
            capturedAgyConvId = parsed.conversation_id || parsed.init?.conversation_id || capturedAgyConvId;
            onInit({
              conversationId: capturedAgyConvId,
              tools: parsed.init?.tools || [],
            });
          } else if (eventType === "step_update") {
            const step = parsed.step_update;
            if (!step) return;

            const stepIndex = step.step_index;
            const state = step.state; // "ACTIVE" | "DONE"
            const stepType = step.step_type; // "user_input" | "agent_response" | "tool"

            if (stepType === "agent_response") {
              if (step.text_delta) {
                if (currentResponseStepIndex !== stepIndex) {
                  if (currentStepText.trim()) {
                    completedStepTexts.push(currentStepText);
                  }
                  currentStepText = "";
                  currentResponseStepIndex = stepIndex;
                }
                currentStepText += step.text_delta;
                if (currentStepText.trim()) {
                  lastNonEmptyStepText = currentStepText;
                }
                onToken({
                  delta: step.text_delta,
                  accumulated: currentStepText,
                  stepIndex,
                });
              }
              const thought = step.thinking_delta || step.thought || step.reasoning_delta;
              if (thought) {
                if (
                  currentThinkingStepIndex !== null &&
                  currentThinkingStepIndex !== stepIndex &&
                  accumulatedThinking
                ) {
                  accumulatedThinking += "\n\n";
                }
                currentThinkingStepIndex = stepIndex;
                accumulatedThinking += thought;
                onThinking({
                  delta: thought,
                  accumulated: accumulatedThinking,
                  stepIndex,
                });
              }
            } else if (stepType === "tool") {
              const callId = `${runId}_step_${stepIndex}`;
              const toolInfo = step.tool_info || {};
              const toolName = step.tool_name || toolInfo.name || "tool";

              if (state === "ACTIVE") {
                if (!toolStartTimes.has(callId)) {
                  toolStartTimes.set(callId, Date.now());
                }
                onToolCall({
                  callId,
                  stepIndex,
                  toolName,
                  args: toolInfo.parameters || {},
                  rawInfo: toolInfo,
                });
              } else if (state === "DONE") {
                const startedAtMs = toolStartTimes.get(callId);
                toolStartTimes.delete(callId);
                const wallDurationSeconds =
                  startedAtMs != null
                    ? Math.max(0, (Date.now() - startedAtMs) / 1000)
                    : step.duration_seconds || 0;
                onToolResult({
                  callId,
                  stepIndex,
                  toolName,
                  args: toolInfo.parameters || {},
                  output: toolInfo.output || "",
                  durationSeconds: wallDurationSeconds,
                  status: "success",
                  rawInfo: toolInfo,
                });
              }
            }
          } else if (eventType === "result") {
            finalResult = parsed.result;
          }
        } catch (e) {
          this.log(`[AgyRunner] Failed to parse stream line: ${trimmed.slice(0, 100)} (${e.message})`);
        }
      };

      child.stdout.on("data", (chunk) => {
        stdoutBuffer += chunk.toString("utf8");
        const lines = stdoutBuffer.split("\n");
        stdoutBuffer = lines.pop() || "";
        for (const line of lines) {
          processLine(line);
        }
      });

      child.stderr.on("data", (chunk) => {
        stderrBuffer += chunk.toString("utf8");
      });

      child.on("error", (err) => {
        const timer = this.abortTimers.get(runId);
        if (timer) {
          clearTimeout(timer);
          this.abortTimers.delete(runId);
        }
        this.activeProcesses.delete(runId);
        this.log(`[AgyRunner] Child process error: ${err.message}`);
        onError(err);
        reject(err);
      });

      child.on("close", (code, signal) => {
        const timer = this.abortTimers.get(runId);
        if (timer) {
          clearTimeout(timer);
          this.abortTimers.delete(runId);
        }
        this.activeProcesses.delete(runId);
        // Process remaining buffer
        if (stdoutBuffer.trim()) {
          processLine(stdoutBuffer);
        }

        if (signal === "SIGTERM" || signal === "SIGKILL") {
          const cancelErr = new Error("Run was cancelled by user");
          cancelErr.cancelled = true;
          onError(cancelErr);
          reject(cancelErr);
          return;
        }

        const finalStatus =
          typeof finalResult?.status === "string" ? finalResult.status.trim().toUpperCase() : "";
        const finalErrorText =
          typeof finalResult?.error === "string" ? finalResult.error.trim() : "";

        if (finalStatus === "ERROR" || finalResult?.is_error === true) {
          const errMsg =
            finalErrorText ||
            (typeof finalResult?.response === "string" && finalResult.response.trim()) ||
            stderrBuffer.trim() ||
            `agy exited with error status${code !== 0 ? ` (code ${code})` : ""}`;
          const err = new Error(errMsg);
          this.log(`[AgyRunner] Run failed with result error: ${errMsg}`);
          onError(err);
          reject(err);
          return;
        }

        if (code !== 0 && !lastNonEmptyStepText && !currentStepText && !finalResult) {
          const errMsg = stderrBuffer.trim() || `agy exited with code ${code}`;
          const err = new Error(errMsg);
          this.log(`[AgyRunner] Run failed: ${errMsg}`);
          onError(err);
          reject(err);
          return;
        }

        if (currentStepText.trim() && completedStepTexts.at(-1) !== currentStepText) {
          completedStepTexts.push(currentStepText);
        }
        const finalResponse = typeof finalResult?.response === "string" ? finalResult.response : "";
        const resolvedText =
          resolveCleanFinalResponse(finalResponse, completedStepTexts, lastNonEmptyStepText) ||
          currentStepText ||
          "";

        const wallRunDurationSeconds = Math.max(0, (Date.now() - runStartedAtMs) / 1000);
        const completionPayload = {
          runId,
          agyConversationId: capturedAgyConvId,
          text: resolvedText,
          thinking: accumulatedThinking || null,
          // Measure per-turn wall-clock duration directly; `agy --conversation` finalResult.duration_seconds
          // reports cumulative elapsed time since conversation creation rather than this turn's duration.
          durationSeconds: wallRunDurationSeconds,
          usage: finalResult?.usage,
        };

        onComplete(completionPayload);
        resolve(completionPayload);
      });
    });
  }

  /**
   * Aborts a currently running execution
   * @param {string} runId
   * @returns {boolean}
   */
  abortRun(runId) {
    const child = this.activeProcesses.get(runId);
    if (!child) return false;

    this.log(`[AgyRunner] Aborting run ${runId}`);
    try {
      child.kill("SIGTERM");
      if (!this.abortTimers.has(runId)) {
        const timer = setTimeout(() => {
          this.abortTimers.delete(runId);
          if (child.exitCode === null && child.signalCode === null) {
            try {
              child.kill("SIGKILL");
            } catch {
              // Ignore if process exited concurrently.
            }
          }
        }, 2000);
        timer.unref?.();
        this.abortTimers.set(runId, timer);
      }
      return true;
    } catch (err) {
      this.log(`[AgyRunner] Error killing process: ${err.message}`);
      return false;
    }
  }

  /**
   * Aborts all active agy child runs during app shutdown.
   */
  cleanup() {
    for (const runId of [...this.activeProcesses.keys()]) {
      this.abortRun(runId);
    }
  }
}

module.exports = {
  AgyRunner,
  DEFAULT_AGY_MODEL,
  DEFAULT_AGY_EFFORT,
  VALID_EFFORTS,
  normalizeEffort,
  resolveAgyModel,
  buildAgyArgs,
  parseAgyVersion,
  resolveCleanFinalResponse,
};
