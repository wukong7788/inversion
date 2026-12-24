const fs = require("fs");
const path = require("path");
const { classifyToolCall, extractMoomooCliAction } = require("./agent-tool-classifier.mjs");

const MAX_AUDIT_LOG_FILES = 30;

function extractSlashSkills(text) {
  const found = [];
  // Exclude filesystem paths like /usr/bin where "/" immediately follows the token
  const regex = /(?:^|\s)\/([a-z][a-z0-9_-]{1,40})(?=$|[\s,.;:!?，。；：！？)）\]】])/gi;
  let match;
  while ((match = regex.exec(String(text || ""))) !== null) {
    found.push(match[1]);
  }
  return found;
}

function extractSkillsFromToolEvent(toolCall) {
  const detected = [];
  const skillId = String(toolCall?.skillId || "").trim();
  if (skillId && !["bash", "read_file", "run_command", "search_web"].includes(skillId)) {
    if (
      skillId === "ibkr_readonly" ||
      skillId === "ibkr" ||
      skillId === "longbridge" ||
      skillId === "robinhood" ||
      skillId.includes("skill")
    ) {
      detected.push(skillId);
    }
  }
  if (classifyToolCall(toolCall).provider === "moomoo_cli") {
    detected.push("moomoo-cli");
  }
  const serializedArgs = (() => {
    try {
      return JSON.stringify(toolCall?.args || {});
    } catch {
      return "";
    }
  })();
  const pathMatches = serializedArgs.matchAll(
    /(?:\.agents?\/skills|app-skills)\/([a-z0-9_-]+)\/SKILL\.md/gi,
  );
  for (const m of pathMatches) {
    if (m[1]) detected.push(m[1]);
  }
  return detected;
}

/**
 * Infers the effective status for a tool_call that lacks a matching tool_result event.
 * Prevents stale historical or interrupted calls from remaining labeled as "pending".
 */
function resolveOrphanToolStatus(events, toolIndex, toolEvent, options = {}) {
  const { isConversationActive = false } = options;
  const toolRunId = toolEvent?.runId || null;
  let nextTurnStarted = false;
  let terminalStatus = null;
  let hasSubsequentAssistantReply = false;

  for (let j = toolIndex + 1; j < events.length; j += 1) {
    const next = events[j];
    if (!next) continue;
    if (toolRunId && next.runId && next.runId !== toolRunId) {
      if (next.type === "run_status" || next.type === "message") {
        nextTurnStarted = true;
        break;
      }
      continue;
    }
    if (next.type === "message" && next.role === "user") {
      nextTurnStarted = true;
      break;
    }
    if (
      next.type === "run_status" &&
      (next.status === "done" || next.status === "error" || next.status === "cancelled")
    ) {
      terminalStatus = next.status;
      break;
    }
    if (next.type === "message" && next.role === "assistant") {
      hasSubsequentAssistantReply = true;
      if (toolRunId && next.runId === toolRunId) {
        terminalStatus = "done";
        break;
      }
    }
  }

  if (terminalStatus === "cancelled") return "cancelled";
  if (terminalStatus === "error") return "error";
  if (terminalStatus === "done" || hasSubsequentAssistantReply || nextTurnStarted) {
    return "ended";
  }
  return isConversationActive ? "pending" : "ended";
}

/**
 * Manages daily JSONL audit logging and conversation inspection summaries.
 */
function createAgentAuditService({ getLogsDir, appendLog = () => {} }) {
  function appendAuditLog(entry) {
    try {
      const directory = getLogsDir();
      fs.mkdirSync(directory, { recursive: true });
      fs.appendFileSync(
        path.join(directory, `${new Date().toISOString().slice(0, 10)}.jsonl`),
        `${JSON.stringify(entry)}\n`,
      );
    } catch (error) {
      appendLog(`[agent] Audit log write failed: ${error.message}`);
    }
  }

  function readConversationAuditLogs(conversationId, agyConversationId) {
    const directory = getLogsDir();
    const runs = [];
    try {
      if (!fs.existsSync(directory)) return runs;
      const files = fs
        .readdirSync(directory)
        .filter((file) => file.endsWith(".jsonl"))
        .sort()
        .slice(-MAX_AUDIT_LOG_FILES);
      for (const file of files) {
        const raw = fs.readFileSync(path.join(directory, file), "utf8");
        if (
          !raw.includes(conversationId) &&
          (!agyConversationId || !raw.includes(agyConversationId))
        ) {
          continue;
        }
        for (const line of raw.split(/\r?\n/)) {
          if (!line.trim()) continue;
          try {
            const parsed = JSON.parse(line);
            const matchesId =
              parsed?.conversationId === conversationId ||
              (agyConversationId && parsed?.agyConversationId === agyConversationId);
            if (matchesId) {
              runs.push(parsed);
            }
          } catch {
            // Skip malformed log lines
          }
        }
      }
    } catch (error) {
      appendLog(`[agent] Failed to read audit logs: ${error.message}`);
    }
    return runs;
  }

  function inspectConversationRecord(conv, options = {}) {
    if (!conv) return null;
    const events = Array.isArray(conv.events) ? conv.events : [];
    const resultsByCallId = new Map();
    for (const ev of events) {
      if (ev?.type === "tool_result" && ev.callId) {
        resultsByCallId.set(ev.callId, ev);
      }
    }

    const skillsSet = new Set();
    const toolCalls = [];
    const summaryMap = new Map();
    const providerMap = new Map();

    for (let idx = 0; idx < events.length; idx += 1) {
      const ev = events[idx];
      if (ev?.type === "message" && ev.role === "user") {
        for (const skill of extractSlashSkills(ev.content)) {
          skillsSet.add(skill);
        }
      }
      if (ev?.type === "tool_call") {
        const res = ev.callId ? resultsByCallId.get(ev.callId) : null;
        for (const skill of extractSkillsFromToolEvent(ev)) {
          skillsSet.add(skill);
        }
        const status = res?.status || resolveOrphanToolStatus(events, idx, ev, options);
        const elapsedMs = Number.isFinite(Number(res?.elapsedMs)) ? Number(res.elapsedMs) : null;
        const skillId = String(ev.skillId || "unknown");
        const actionId = String(ev.actionId || skillId);
        const classified = classifyToolCall({ skillId, actionId, args: ev.args });
        const resultText =
          res?.result === undefined || res?.result === null
            ? ""
            : typeof res.result === "string"
              ? res.result
              : JSON.stringify(res.result);
        toolCalls.push({
          callId: ev.callId || null,
          runId: ev.runId || null,
          skillId,
          actionId,
          provider: classified.provider,
          displaySkillId: classified.displaySkillId,
          displayActionId: classified.displayActionId,
          args: ev.args ?? {},
          status,
          elapsedMs,
          resultPreview: resultText.slice(0, 400),
          createdAt: ev.createdAt || null,
          completedAt: res?.completedAt || null,
        });

        const key = `${classified.displaySkillId}::${classified.displayActionId}`;
        const prev = summaryMap.get(key) || {
          skillId: classified.displaySkillId,
          actionId: classified.displayActionId,
          provider: classified.provider,
          count: 0,
          errorCount: 0,
          totalElapsedMs: 0,
        };
        prev.count += 1;
        if (status === "error") prev.errorCount += 1;
        if (elapsedMs !== null) prev.totalElapsedMs += elapsedMs;
        summaryMap.set(key, prev);

        const provPrev = providerMap.get(classified.provider) || {
          provider: classified.provider,
          count: 0,
          timedCount: 0,
          errorCount: 0,
          totalElapsedMs: 0,
        };
        provPrev.count += 1;
        if (status === "error") provPrev.errorCount += 1;
        if (elapsedMs !== null) {
          provPrev.timedCount += 1;
          provPrev.totalElapsedMs += elapsedMs;
        }
        providerMap.set(classified.provider, provPrev);
      }
    }

    const rawAuditRuns = readConversationAuditLogs(conv.id, conv.agyConversationId);
    const turnBoundsByRunId = new Map();
    let lastUserCreatedAtMs = Number.NaN;
    for (const ev of events) {
      if (ev?.type === "message" && ev.role === "user") {
        const parsedMs = ev.createdAt ? Date.parse(ev.createdAt) : Number.NaN;
        if (Number.isFinite(parsedMs)) {
          lastUserCreatedAtMs = parsedMs;
        }
      } else if (ev?.type === "tool_call" && ev.runId && !turnBoundsByRunId.has(ev.runId)) {
        const toolStartMs = ev.createdAt ? Date.parse(ev.createdAt) : Number.NaN;
        const startMs = Number.isFinite(lastUserCreatedAtMs) ? lastUserCreatedAtMs : toolStartMs;
        if (Number.isFinite(startMs)) {
          turnBoundsByRunId.set(ev.runId, { startMs, endMs: Number.NaN });
        }
      } else if (ev?.type === "message" && ev.role === "assistant" && ev.runId) {
        const endMs = ev.createdAt ? Date.parse(ev.createdAt) : Number.NaN;
        const prev = turnBoundsByRunId.get(ev.runId);
        const startMs =
          prev && Number.isFinite(prev.startMs) ? prev.startMs : lastUserCreatedAtMs;
        if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
          turnBoundsByRunId.set(ev.runId, { startMs, endMs });
        }
      }
    }

    const auditRuns = rawAuditRuns.map((run) => {
      if (
        run &&
        typeof run.durationSeconds === "number" &&
        Number.isFinite(run.durationSeconds) &&
        run.runId
      ) {
        const bounds = turnBoundsByRunId.get(run.runId);
        const fallbackEndMs = run.timestamp ? Date.parse(run.timestamp) : Number.NaN;
        const endMs =
          bounds && Number.isFinite(bounds.endMs)
            ? bounds.endMs
            : bounds && Number.isFinite(fallbackEndMs)
              ? fallbackEndMs
              : Number.NaN;
        if (bounds && Number.isFinite(bounds.startMs) && Number.isFinite(endMs) && endMs >= bounds.startMs) {
          const wallSpanSeconds = (endMs - bounds.startMs) / 1000;
          // Legacy `agy --conversation` runs logged cumulative session age (`duration_seconds`);
          // clamp impossible turn durations back to the actual turn `[user -> assistant]` wall span.
          if (run.durationSeconds > wallSpanSeconds + 15) {
            return {
              ...run,
              durationSeconds: Number(wallSpanSeconds.toFixed(3)),
            };
          }
        }
      }
      return run;
    });

    for (const run of auditRuns) {
      if (Array.isArray(run?.skillsUsed)) {
        for (const skill of run.skillsUsed) {
          if (typeof skill === "string" && skill.trim()) {
            skillsSet.add(skill.trim());
          }
        }
      }
    }

    const providerSummary = Array.from(providerMap.values())
      .map((item) => ({
        provider: item.provider,
        count: item.count,
        errorCount: item.errorCount,
        totalElapsedMs: item.totalElapsedMs,
        avgElapsedMs: item.timedCount > 0 ? Math.round(item.totalElapsedMs / item.timedCount) : null,
      }))
      .sort((a, b) => b.totalElapsedMs - a.totalElapsedMs);

    const toolSummary = Array.from(summaryMap.values()).sort(
      (a, b) => b.totalElapsedMs - a.totalElapsedMs || b.count - a.count,
    );

    const messageCount = events.filter((ev) => ev?.type === "message").length;
    return {
      conversationId: conv.id,
      agyConversationId: conv.agyConversationId || null,
      title: conv.title || "New Chat",
      createdAt: conv.createdAt || null,
      updatedAt: conv.updatedAt || null,
      pinned: Boolean(conv.pinned),
      archived: Boolean(conv.archived),
      messageCount,
      skillsUsed: Array.from(skillsSet),
      toolCalls,
      toolSummary,
      providerSummary,
      auditRuns,
    };
  }

  return {
    appendAuditLog,
    inspectConversationRecord,
  };
}

module.exports = {
  classifyToolCall,
  createAgentAuditService,
  extractMoomooCliAction,
  extractSkillsFromToolEvent,
  extractSlashSkills,
};
