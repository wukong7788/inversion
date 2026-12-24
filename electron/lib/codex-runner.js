const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { promisify } = require("node:util");
const { credentialSafeEnvironment } = require("./settings-store");
const { MOOMOO_QUOTE_TOOL, buildMoomooQuoteArgs, runMoomooQuote } = require("./agent-moomoo-query");

const execFileAsync = promisify(execFile);
const INVERSION_IBKR_SERVER = "inversion_ibkr";
const STARTUP_TIMEOUT_MS = 15_000;
const CATALOG_TTL_MS = 60_000;

function parseModel(entry) {
  if (entry?.hidden || typeof entry?.model !== "string" || !entry.model) return null;
  const efforts = Array.isArray(entry.supportedReasoningEfforts)
    ? entry.supportedReasoningEfforts.flatMap((option) =>
        typeof option?.reasoningEffort === "string" && option.reasoningEffort
          ? [
              {
                value: option.reasoningEffort,
                description: typeof option.description === "string" ? option.description : "",
              },
            ]
          : [],
      )
    : [];
  const defaultEffort = efforts.find((effort) => effort.value === entry.defaultReasoningEffort);
  return {
    id: entry.model,
    label:
      typeof entry.displayName === "string" && entry.displayName ? entry.displayName : entry.model,
    efforts,
    defaultEffort: defaultEffort?.value ?? efforts[0]?.value ?? null,
    isDefault: entry.isDefault === true,
  };
}

function openAppServer(binary, cwd, env, children) {
  const child = spawn(
    binary,
    [
      "app-server",
      "--disable",
      "hooks",
      "--disable",
      "plugins",
      "--disable",
      "apps",
      "--disable",
      "skill_mcp_dependency_install",
    ],
    { cwd, env, stdio: ["pipe", "pipe", "ignore"], windowsHide: true },
  );
  const lines = createInterface({ input: child.stdout });
  const pending = new Map();
  let nextId = 0;
  let closed = false;
  let closing = false;
  let error = null;
  let onNotification = () => {};
  let onFailure = () => {};
  let onRequest = () => undefined;
  children.add(close);

  function fail(reason) {
    if (error) return;
    error = reason;
    for (const { reject } of pending.values()) reject(reason);
    pending.clear();
    onFailure(reason);
  }

  child.on("error", fail);
  child.stdin.on("error", fail);
  child.once("close", (code, signal) => {
    closed = true;
    children.delete(close);
    lines.close();
    fail(new Error(`Codex CLI 已退出（${signal ?? code}）。请检查本机 CLI 配置和登录状态。`));
  });

  function write(message) {
    child.stdin.write(JSON.stringify(message) + "\n");
  }

  function close(reason = new Error("Codex CLI 已关闭。")) {
    if (closed || closing) return;
    closing = true;
    fail(reason);
    child.stdin.end();
    setTimeout(() => {
      if (!closed) child.kill("SIGTERM");
    }, 350).unref();
    setTimeout(() => {
      if (!closed) child.kill("SIGKILL");
    }, 1500).unref();
  }

  lines.on("line", (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!message || typeof message !== "object" || error) return;
    if (typeof message.method === "string" && message.id !== undefined) {
      void Promise.resolve()
        .then(() => onRequest(message.method, message.params))
        .then(
          (result) => {
            if (error) return;
            write(
              result
                ? { id: message.id, result }
                : {
                    id: message.id,
                    error: { code: -32601, message: "Interactive requests are unavailable." },
                  },
            );
          },
          () => {
            if (!error)
              write({
                id: message.id,
                error: { code: -32603, message: "Connector request failed." },
              });
          },
        );
    } else if (typeof message.method === "string") {
      onNotification(message.method, message.params);
    } else if (pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) {
        reject(
          new Error(
            typeof message.error.message === "string" ? message.error.message : "Codex RPC failed",
          ),
        );
      } else {
        resolve(message.result);
      }
    }
  });

  return {
    request(method, params) {
      if (error) return Promise.reject(error);
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, { resolve, reject });
        write({ id, method, params });
      });
    },
    initialized() {
      write({ method: "initialized" });
    },
    subscribe(notification, failure, request) {
      onNotification = notification;
      onFailure = failure;
      onRequest = request;
      if (error) failure(error);
    },
    close,
  };
}

async function initialize(server, experimentalApi = false) {
  const result = await server.request("initialize", {
    clientInfo: { name: "inversion", title: "Inversion", version: "1" },
    capabilities: { experimentalApi },
  });
  server.initialized();
  return typeof result?.userAgent === "string"
    ? (result.userAgent.match(/^[^/]+\/(\d+\.\d+\.\d+[^\s]*)/)?.[1] ?? null)
    : null;
}

async function getMcpOverrides(server, cwd, mcpServersOrUrl) {
  const { config } = await server.request("config/read", { cwd });
  if (!config || typeof config !== "object") {
    throw new Error("Codex CLI 未返回有效的配置。");
  }
  // Empty TOML tables are merged with local settings. Disable each inherited server explicitly.
  const names = Object.keys(config.mcp_servers ?? {});
  if (names.some((name) => !/^[\w-]+$/.test(name))) {
    throw new Error("Codex CLI MCP 配置包含不支持的服务器名称。");
  }
  const overrides = Object.fromEntries(names.map((name) => [`mcp_servers.${name}.enabled`, false]));

  const entries = Array.isArray(mcpServersOrUrl)
    ? mcpServersOrUrl
    : mcpServersOrUrl
      ? [
          {
            id: "ibkr",
            serverName: "ibkr",
            managedCodexServer: INVERSION_IBKR_SERVER,
            displayName: "IBKR MCP",
            url: mcpServersOrUrl,
          },
        ]
      : [];

  const takenNames = new Set(names);
  const managedServers = new Map();
  let primaryManagedServer = null;

  for (const entry of entries) {
    if (!entry?.url) continue;
    const url = new URL(entry.url);
    if (
      url.protocol !== "http:" ||
      url.hostname !== "127.0.0.1" ||
      !url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !url.pathname.startsWith("/mcp/")
    ) {
      throw new Error(`${entry.displayName || "MCP"} 桥接地址无效。`);
    }
    const baseName = entry.managedCodexServer || `inversion_${entry.serverName || "mcp"}`;
    let managedName = baseName;
    for (let index = 1; takenNames.has(managedName); index += 1) {
      managedName = `${baseName}_${index}`;
    }
    takenNames.add(managedName);
    overrides[`mcp_servers.${managedName}`] = { url: url.href, enabled: true };
    managedServers.set(managedName, entry.serverName || "ibkr");
    if (!primaryManagedServer) primaryManagedServer = managedName;
  }

  return { config: overrides, managedServer: primaryManagedServer, managedServers };
}

class CodexRunner {
  constructor({ projectRoot }) {
    this.projectRoot = projectRoot;
    const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
    const dirs = [
      ...(process.env[pathKey] ?? "").split(path.delimiter).filter((dir) => path.isAbsolute(dir)),
      path.join(os.homedir(), ".local", "bin"),
      path.join(os.homedir(), "bin"),
      ...(process.platform === "win32" ? [] : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]),
    ];
    this.dirs = [...new Set(dirs)];
    this.env = credentialSafeEnvironment({
      ...process.env,
      [pathKey]: this.dirs.join(path.delimiter),
    });
    this.children = new Set();
    this.runs = new Map();
  }

  findBinary() {
    const names = process.platform === "win32" ? ["codex.exe"] : ["codex"];
    for (const dir of this.dirs) {
      for (const name of names) {
        const binary = path.join(dir, name);
        try {
          fs.accessSync(binary, fs.constants.X_OK);
          if (fs.statSync(binary).isFile()) return binary;
        } catch {
          // Try the next location.
        }
      }
    }
    return null;
  }

  async getStatus({ refresh = false } = {}) {
    if (this.closed) throw new Error("Codex CLI 已关闭。");
    const binary = this.findBinary();
    if (!binary) return { available: false, version: null, models: [], error: null };
    if (this.catalogRequest?.binary === binary) return this.catalogRequest.promise;
    if (!refresh && this.catalog?.binary === binary && this.catalog.expiresAt > Date.now()) {
      return this.catalog.status;
    }
    const promise = this.loadCatalog(binary);
    const request = { binary, promise };
    this.catalogRequest = request;
    try {
      const status = await promise;
      if (this.catalogRequest === request) {
        this.catalog = {
          binary,
          status,
          expiresAt: Date.now() + (status.error ? 0 : CATALOG_TTL_MS),
        };
      }
      return status;
    } finally {
      if (this.catalogRequest === request) this.catalogRequest = null;
    }
  }

  async loadCatalog(binary) {
    const server = openAppServer(binary, this.projectRoot, this.env, this.children);
    let version = null;
    const timer = setTimeout(
      () => server.close(new Error("Codex 模型目录加载超时。")),
      STARTUP_TIMEOUT_MS,
    );
    try {
      version = await initialize(server);
      const models = new Map();
      const seenCursors = new Set();
      let cursor = null;
      do {
        const page = await server.request("model/list", { cursor });
        if (!Array.isArray(page?.data)) throw new Error("Codex CLI 返回了无效的模型目录。");
        for (const entry of page.data) {
          const model = parseModel(entry);
          if (model) models.set(model.id, model);
        }
        cursor = typeof page.nextCursor === "string" ? page.nextCursor : null;
        if (cursor && seenCursors.has(cursor)) throw new Error("Codex CLI 模型目录重复分页。");
        seenCursors.add(cursor);
      } while (cursor);
      if (!models.size) throw new Error("Codex CLI 未返回可用模型。");
      return {
        available: true,
        version,
        models: [...models.values()],
        error: null,
      };
    } catch (error) {
      return { available: true, version, models: [], error: error.message };
    } finally {
      clearTimeout(timer);
      server.close();
    }
  }

  async runUpdate() {
    if (this.updateInFlight) return this.updateInFlight;
    this.updateInFlight = this.updateLocalBinary().finally(() => {
      this.updateInFlight = null;
    });
    return this.updateInFlight;
  }

  async updateLocalBinary() {
    const failure = (message, version = null) => ({
      ok: false,
      updated: false,
      upToDate: false,
      previousVersion: version,
      currentVersion: version,
      message,
    });
    const binary = this.findBinary();
    if (!binary || this.closed) return failure("未检测到本机 Codex CLI。");
    if (this.runs.size) return failure("请等待 Codex 当前会话运行结束后再检查更新。");
    const controller = new AbortController();
    this.updateAbort = controller;
    const exec = (args, timeout) =>
      execFileAsync(binary, args, {
        cwd: this.projectRoot,
        env: this.env,
        timeout,
        maxBuffer: 128 * 1024,
        windowsHide: true,
        signal: controller.signal,
      });
    const getVersion = async () => {
      const { stdout } = await exec(["--version"], 5000);
      return stdout.match(/\b\d+\.\d+\.\d+[^\s]*/)?.[0] ?? null;
    };
    let previousVersion = null;
    try {
      previousVersion = await getVersion();
      const { stdout } = await exec(["update"], 120_000);
      const currentVersion = await getVersion();
      if (!previousVersion || !currentVersion)
        return failure("无法验证 Codex CLI 更新后的版本。", previousVersion);
      const updated = currentVersion !== previousVersion;
      const message = stdout.trim().slice(-500);
      const upToDate =
        !updated &&
        /already (?:up[ -]to[ -]date|(?:running |on )?the latest)|no updates? available/i.test(
          message,
        );
      return {
        ok: true,
        updated,
        upToDate,
        previousVersion,
        currentVersion,
        message: message || "Codex CLI 更新检查完成。",
      };
    } catch (error) {
      const message = error.killed
        ? "Codex 检查更新超时，请在终端运行 codex update 查看详情。"
        : (error.stderr || "Codex CLI 更新失败，请在终端运行 codex update 查看详情。")
            .trim()
            .slice(-500);
      return failure(message, previousVersion);
    } finally {
      this.updateAbort = null;
      this.catalog = null;
      this.catalogRequest = null;
    }
  }

  async runPrompt(options) {
    const binary = this.findBinary();
    if (!binary || this.closed) {
      options.onError(new Error("本机 Codex CLI 不可用。"));
      return;
    }
    if (this.updateInFlight) {
      options.onError(new Error("Codex CLI 正在检查更新，请稍后重试。"));
      return;
    }
    const env = { ...this.env };
    if (options.dataDir) env.INVERSION_DATA_DIR = options.dataDir;
    const server = openAppServer(binary, this.projectRoot, env, this.children);
    const startedAt = Date.now();
    const timer = setTimeout(
      () => server.close(new Error("Codex CLI 启动超时。")),
      STARTUP_TIMEOUT_MS,
    );
    let finished = false;
    let threadId;
    let text = "";
    let thinking = "";
    let finalText = "";
    const tools = new Map();
    const connectorAbort = new AbortController();

    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      connectorAbort.abort();
      server.close();
      if (error) {
        if (options.ibkrMcpUrl)
          error.message = error.message.replaceAll(options.ibkrMcpUrl, "[IBKR MCP]");
        if (Array.isArray(options.mcpServers)) {
          for (const srv of options.mcpServers) {
            if (srv?.url) {
              error.message = error.message.replaceAll(
                srv.url,
                `[${srv.displayName || srv.serverName || "Broker MCP"}]`,
              );
            }
          }
        }
        options.onError(error);
      } else
        options.onComplete({
          text: finalText || text,
          thinking,
          durationSeconds: (Date.now() - startedAt) / 1000,
        });
    }

    this.runs.set(options.runId, () =>
      finish(Object.assign(new Error("运行已停止"), { cancelled: true })),
    );
    const callMoomoo = async (method, params) => {
      if (
        method !== "item/tool/call" ||
        params?.tool !== MOOMOO_QUOTE_TOOL.name ||
        params.threadId !== threadId ||
        typeof params.callId !== "string"
      )
        return;
      let result;
      let success = false;
      let callId;
      const started = Date.now();
      try {
        const args = buildMoomooQuoteArgs(params.arguments);
        callId = `${options.runId}_moomoo_${params.callId}`;
        options.onToolCall({
          callId,
          toolName: "shell",
          args: { command: `moomoo ${args.join(" ")}` },
        });
        result = await runMoomooQuote(args, {
          cwd: this.projectRoot,
          signal: connectorAbort.signal,
        });
        success = true;
      } catch (err) {
        result = err.message;
      }
      if (callId && !finished) {
        options.onToolResult({
          callId,
          output: result,
          durationSeconds: (Date.now() - started) / 1000,
          status: success ? "success" : "error",
        });
      }
      return { success, contentItems: [{ type: "inputText", text: result }] };
    };
    try {
      await initialize(server, true);
      const { config, managedServers } = await getMcpOverrides(
        server,
        this.projectRoot,
        Array.isArray(options.mcpServers) && options.mcpServers.length > 0
          ? options.mcpServers
          : options.ibkrMcpUrl,
      );
      const { thread, sandbox, approvalPolicy } = await server.request("thread/start", {
        cwd: this.projectRoot,
        model: options.model,
        approvalPolicy: "never",
        sandbox: "read-only",
        ephemeral: true,
        dynamicTools: [MOOMOO_QUOTE_TOOL],
        config,
      });
      if (
        sandbox?.type !== "readOnly" ||
        sandbox.networkAccess !== false ||
        approvalPolicy !== "never"
      ) {
        throw new Error("Codex CLI 未应用所需的只读沙箱。");
      }
      threadId = thread?.id;
      if (typeof threadId !== "string" || !threadId)
        throw new Error("Codex CLI 未返回有效的会话 ID。");
      await new Promise((resolve, reject) => {
        server.subscribe(
          (method, params) => {
            if (params?.threadId !== threadId) return;
            if (method === "item/agentMessage/delta" && typeof params.delta === "string") {
              text += params.delta;
              options.onToken({ delta: params.delta, accumulated: text });
            } else if (
              method === "item/reasoning/summaryTextDelta" &&
              typeof params.delta === "string"
            ) {
              thinking += params.delta;
              options.onThinking({ delta: params.delta, accumulated: thinking });
            } else if (method === "item/started" || method === "item/completed") {
              const item = params.item;
              if (
                method === "item/completed" &&
                item?.type === "agentMessage" &&
                typeof item.text === "string"
              ) {
                if (item.phase !== "commentary") finalText = item.text;
              } else if (
                (item?.type === "commandExecution" ||
                  (item?.type === "mcpToolCall" && managedServers.has(item.server))) &&
                typeof item.id === "string"
              ) {
                const callId = `${options.runId}_${item.id}`;
                const isMcp = item.type === "mcpToolCall";
                if (method === "item/started") {
                  tools.set(callId, Date.now());
                  options.onToolCall(
                    isMcp
                      ? {
                          callId,
                          toolName: "call_mcp_tool",
                          args: {
                            ServerName: managedServers.get(item.server) || "ibkr",
                            ToolName: item.tool,
                            Arguments: item.arguments,
                          },
                        }
                      : { callId, toolName: "shell", args: { command: item.command } },
                  );
                } else if (tools.has(callId)) {
                  options.onToolResult({
                    callId,
                    output: isMcp ? (item.error ?? item.result) : (item.aggregatedOutput ?? ""),
                    durationSeconds: (Date.now() - tools.get(callId)) / 1000,
                    status:
                      item.status === "completed" &&
                      (isMcp ? !item.error && !item.result?.isError : item.exitCode === 0)
                        ? "success"
                        : "error",
                  });
                  tools.delete(callId);
                }
              }
            } else if (method === "turn/completed") {
              if (params.turn?.status === "completed") resolve();
              else reject(new Error(params.turn?.error?.message || "Codex CLI 运行未完成。"));
            }
          },
          reject,
          callMoomoo,
        );
        server
          .request("turn/start", {
            threadId,
            input: [{ type: "text", text: options.prompt, text_elements: [] }],
            ...(options.effort ? { effort: options.effort } : {}),
          })
          .then(() => clearTimeout(timer), reject);
      });
      finish();
    } catch (error) {
      finish(error);
    } finally {
      this.runs.delete(options.runId);
    }
  }

  abortRun(runId) {
    const stop = this.runs.get(runId);
    if (!stop) return false;
    this.runs.delete(runId);
    stop();
    return true;
  }

  cleanup() {
    this.closed = true;
    this.updateAbort?.abort();
    for (const runId of this.runs.keys()) this.abortRun(runId);
    for (const close of this.children) close();
  }
}

module.exports = { CodexRunner };
