const fs = require("fs");
const path = require("path");
const { getBrokerMcpConfig } = require("./broker-mcp-registry");

const AI_PROVIDER_DEFAULTS = {
  deepseek: {
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-v4-flash",
    apiKeyEnv: "DEEPSEEK_API_KEY",
  },
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    apiKeyEnv: "OPENAI_API_KEY",
  },
  anthropic: {
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    model: "claude-sonnet-4-5",
    apiKeyEnv: "ANTHROPIC_API_KEY",
  },
  azure: {
    label: "Azure OpenAI",
    baseUrl: "",
    model: "gpt-4.1-mini",
    apiKeyEnv: "AZURE_OPENAI_API_KEY",
  },
  ali: {
    label: "DashScope / Qwen",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
    apiKeyEnv: "DASHSCOPE_API_KEY",
  },
  gemini: {
    label: "Google Gemini",
    baseUrl: "",
    model: "gemini-2.5-flash",
    apiKeyEnv: "GOOGLE_API_KEY",
  },
  doubao: {
    label: "Doubao",
    baseUrl: "",
    model: "doubao-pro-32k",
    apiKeyEnv: "DOUBAO_API_KEY",
  },
  minimax: {
    label: "MiniMax",
    baseUrl: "",
    model: "MiniMax-Text-01",
    apiKeyEnv: "MINIMAX_API_KEY",
  },
  ollama: {
    label: "Ollama",
    baseUrl: "http://127.0.0.1:11434",
    model: "llama3.1",
    apiKeyEnv: "",
  },
};

const DEFAULT_OMDO_BASE_URL = "https://omdo.dev";

const DEFAULT_INTEGRATION_SETTINGS = {
  version: 3,
  omdo: {
    baseUrl: DEFAULT_OMDO_BASE_URL,
    apiKey: "",
  },
  ai: {
    provider: "deepseek",
    profiles: Object.fromEntries(
      Object.entries(AI_PROVIDER_DEFAULTS).map(([provider, defaults]) => [
        provider,
        { baseUrl: defaults.baseUrl, model: defaults.model, apiKey: "" },
      ]),
    ),
  },
  updatedAt: null,
};

const DEFAULT_IB_MCP_ENDPOINT = "https://api.ibkr.com/v1/api/mcp-public";

const DEFAULT_IB_SETTINGS = {
  provider: "gateway",
  environment: "paper",
  host: "127.0.0.1",
  port: 4002,
  clientId: 111,
  accountAllowlist: "",
  timeoutSec: 10,
  mcpEndpoint: DEFAULT_IB_MCP_ENDPOINT,
};

const DEFAULT_DATA_SETTINGS = {
  customDataDir: "",
  updatedAt: null,
};

const SUPPORTED_AI_PROVIDERS = new Set(Object.keys(AI_PROVIDER_DEFAULTS));
const MANAGED_CREDENTIAL_ENV_NAMES = new Set([
  "OMDO_API_KEY",
  "OMDO_API_BASE_URL",
  ...Object.values(AI_PROVIDER_DEFAULTS)
    .map((profile) => profile.apiKeyEnv)
    .filter(Boolean),
]);

function credentialSafeEnvironment(environment = {}) {
  const sanitized = { ...environment };
  for (const name of MANAGED_CREDENTIAL_ENV_NAMES) delete sanitized[name];
  return sanitized;
}

function readJson(filePath, fallback, onError) {
  try {
    if (!fs.existsSync(filePath)) return fallback === null ? null : { ...fallback };
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    return fallback === null ? parsed : { ...fallback, ...parsed };
  } catch (error) {
    onError(error);
    return fallback === null ? null : { ...fallback };
  }
}

function atomicWriteJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tempPath, filePath);
}

function secretPreview(value) {
  if (!value) return "";
  return value.length > 8 ? `${value.slice(0, 4)}••••${value.slice(-4)}` : "••••";
}

function validateText(value, fallback, maxLength = 2048) {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, maxLength);
}

function normalizeHttpUrl(value, fallback, { allowLocalHttp = true } = {}) {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim().slice(0, 512);
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    const isLocalHttp =
      allowLocalHttp &&
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "localhost" ||
        parsed.hostname === "[::1]");
    if (parsed.protocol === "https:" || isLocalHttp) {
      return trimmed.replace(/\/+$/, "");
    }
  } catch {
    // Fall back to previous valid URL when malformed.
  }
  return fallback;
}

function normalizeMcpEndpoint(value, fallback) {
  return normalizeHttpUrl(value, fallback, { allowLocalHttp: true });
}

function createSettingsStore({ app, safeStorage, appendLog }) {
  const integrationPath = path.join(app.getPath("userData"), "integration-settings.json");
  const ibPath = path.join(app.getPath("userData"), "ib-settings.json");
  const ibMcpAuthPath = path.join(app.getPath("userData"), "ib-mcp-auth.json");
  const brokerMcpSettingsPath = path.join(app.getPath("userData"), "broker-mcp-settings.json");
  const dataPath = path.join(app.getPath("userData"), "data-settings.json");

  function resolveBrokerAuthPath(brokerId) {
    const clean = String(brokerId || "").trim().toLowerCase();
    if (clean === "ibkr") return ibMcpAuthPath;
    if (!/^[a-z0-9_-]+$/.test(clean)) {
      throw new Error(`Invalid broker MCP identifier: ${brokerId}`);
    }
    return path.join(app.getPath("userData"), `broker-mcp-auth-${clean}.json`);
  }

  async function isEncryptionAvailable() {
    if (typeof safeStorage?.isAsyncEncryptionAvailable === "function") {
      return Boolean(await safeStorage.isAsyncEncryptionAvailable());
    }
    if (typeof safeStorage?.isEncryptionAvailable === "function") {
      return Boolean(safeStorage.isEncryptionAvailable());
    }
    return false;
  }

  async function decryptSecret(container, name) {
    const encrypted = container?.[`${name}Encrypted`];
    if (typeof encrypted === "string" && encrypted) {
      if (!(await isEncryptionAvailable())) {
        appendLog(`[electron] Secure credential storage is unavailable; cannot decrypt ${name}.`);
        return "";
      }
      try {
        const buffer = Buffer.from(encrypted, "base64");
        if (typeof safeStorage?.decryptStringAsync === "function") {
          const decrypted = await safeStorage.decryptStringAsync(buffer);
          if (typeof decrypted === "string") return decrypted;
          if (decrypted?.shouldReEncrypt) {
            appendLog(`[electron] Secure credential storage requested re-encryption for ${name}.`);
          }
          return typeof decrypted?.result === "string" ? decrypted.result : "";
        }
        return safeStorage.decryptString(buffer);
      } catch (error) {
        appendLog(`[electron] Failed to decrypt ${name}: ${error.message}`);
        return "";
      }
    }
    return validateText(container?.[name], "", 8192);
  }

  async function encryptSecret(value, label) {
    if (!value) return undefined;
    if (!(await isEncryptionAvailable())) {
      throw new Error(`Secure credential storage is unavailable; cannot save ${label}.`);
    }
    if (typeof safeStorage?.encryptStringAsync === "function") {
      const encrypted = await safeStorage.encryptStringAsync(value);
      return Buffer.from(encrypted).toString("base64");
    }
    return safeStorage.encryptString(value).toString("base64");
  }

  async function readIntegrationSettings() {
    const raw = readJson(integrationPath, {}, (error) => {
      appendLog(`[electron] Failed to read integration settings: ${error.message}`);
    });
    const provider = SUPPORTED_AI_PROVIDERS.has(raw?.ai?.provider)
      ? raw.ai.provider
      : DEFAULT_INTEGRATION_SETTINGS.ai.provider;
    const profiles = {};
    for (const [name, defaults] of Object.entries(AI_PROVIDER_DEFAULTS)) {
      const stored = raw?.ai?.profiles?.[name] || {};
      profiles[name] = {
        baseUrl: validateText(stored.baseUrl, defaults.baseUrl),
        model: validateText(stored.model, defaults.model, 256),
        apiKey: await decryptSecret(stored, "apiKey"),
      };
    }
    return {
      version: 3,
      omdo: {
        baseUrl: normalizeHttpUrl(raw?.omdo?.baseUrl, DEFAULT_OMDO_BASE_URL),
        apiKey: await decryptSecret(raw?.omdo, "apiKey"),
      },
      ai: { provider, profiles },
      updatedAt: typeof raw?.updatedAt === "string" ? raw.updatedAt : null,
    };
  }

  async function publicIntegrationSettings(settings) {
    const resolved = settings === undefined ? await readIntegrationSettings() : settings;
    const profiles = Object.fromEntries(
      Object.entries(resolved.ai.profiles).map(([provider, profile]) => [
        provider,
        {
          label: AI_PROVIDER_DEFAULTS[provider].label,
          baseUrl: profile.baseUrl,
          model: profile.model,
          apiKeySet: Boolean(profile.apiKey),
          apiKeyPreview: secretPreview(profile.apiKey),
          apiKeyRequired: Boolean(AI_PROVIDER_DEFAULTS[provider].apiKeyEnv),
        },
      ]),
    );
    return {
      version: resolved.version,
      omdo: {
        baseUrl: resolved.omdo.baseUrl,
        apiKeySet: Boolean(resolved.omdo.apiKey),
        apiKeyPreview: secretPreview(resolved.omdo.apiKey),
      },
      ai: { provider: resolved.ai.provider, profiles },
      updatedAt: resolved.updatedAt,
    };
  }

  function nextSecret(previous, value, clear) {
    if (clear) return "";
    return typeof value === "string" && value.trim() ? value.trim() : previous;
  }

  async function saveIntegrationSettings(payload = {}) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new TypeError("Integration settings payload must be an object.");
    }
    for (const section of ["omdo", "ai"]) {
      const value = payload[section];
      if (value !== undefined && (!value || typeof value !== "object" || Array.isArray(value))) {
        throw new TypeError(`Integration settings ${section} must be an object.`);
      }
    }
    const previous = await readIntegrationSettings();
    const provider = SUPPORTED_AI_PROVIDERS.has(payload?.ai?.provider)
      ? payload.ai.provider
      : previous.ai.provider;
    const previousProfile = previous.ai.profiles[provider];
    const profiles = { ...previous.ai.profiles };
    profiles[provider] = {
      baseUrl: validateText(payload?.ai?.baseUrl, previousProfile.baseUrl),
      model: validateText(payload?.ai?.model, previousProfile.model, 256),
      apiKey: nextSecret(previousProfile.apiKey, payload?.ai?.apiKey, payload?.ai?.clearApiKey),
    };
    const next = {
      version: 3,
      omdo: {
        baseUrl: normalizeHttpUrl(payload?.omdo?.baseUrl, previous.omdo.baseUrl || DEFAULT_OMDO_BASE_URL),
        apiKey: nextSecret(previous.omdo.apiKey, payload?.omdo?.apiKey, payload?.omdo?.clearApiKey),
      },
      ai: { provider, profiles },
      updatedAt: new Date().toISOString(),
    };

    const diskProfiles = {};
    for (const [name, profile] of Object.entries(next.ai.profiles)) {
      diskProfiles[name] = {
        baseUrl: profile.baseUrl,
        model: profile.model,
        ...(profile.apiKey
          ? { apiKeyEncrypted: await encryptSecret(profile.apiKey, `${name} API key`) }
          : {}),
      };
    }
    const diskValue = {
      version: next.version,
      omdo: {
        baseUrl: next.omdo.baseUrl,
        ...(next.omdo.apiKey
          ? { apiKeyEncrypted: await encryptSecret(next.omdo.apiKey, "omdo API key") }
          : {}),
      },
      ai: { provider: next.ai.provider, profiles: diskProfiles },
      updatedAt: next.updatedAt,
    };
    atomicWriteJson(integrationPath, diskValue);
    return publicIntegrationSettings(next);
  }

  async function omdoCredentialEnvironment() {
    const settings = await readIntegrationSettings();
    return Object.fromEntries(
      [
        ["OMDO_API_BASE_URL", settings.omdo.baseUrl],
        ["OMDO_API_KEY", settings.omdo.apiKey],
      ].filter(([, value]) => Boolean(value)),
    );
  }

  function readIbSettings() {
    const raw = readJson(ibPath, DEFAULT_IB_SETTINGS, (error) => {
      appendLog(`[electron] Failed to read IB settings: ${error.message}`);
    });
    const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    return {
      provider: ["gateway", "mcp"].includes(source.provider) ? source.provider : DEFAULT_IB_SETTINGS.provider,
      environment: ["paper", "live"].includes(source.environment)
        ? source.environment
        : DEFAULT_IB_SETTINGS.environment,
      host: validateText(source.host) || DEFAULT_IB_SETTINGS.host,
      port:
        typeof source.port === "number" && Number.isFinite(source.port)
          ? source.port
          : DEFAULT_IB_SETTINGS.port,
      clientId:
        typeof source.clientId === "number" && Number.isFinite(source.clientId)
          ? source.clientId
          : DEFAULT_IB_SETTINGS.clientId,
      accountAllowlist:
        typeof source.accountAllowlist === "string"
          ? source.accountAllowlist
          : DEFAULT_IB_SETTINGS.accountAllowlist,
      timeoutSec:
        typeof source.timeoutSec === "number" && Number.isFinite(source.timeoutSec)
          ? source.timeoutSec
          : DEFAULT_IB_SETTINGS.timeoutSec,
      mcpEndpoint: normalizeMcpEndpoint(source.mcpEndpoint, DEFAULT_IB_MCP_ENDPOINT),
    };
  }

  function saveIbSettings(payload = {}) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new TypeError("IB settings payload must be an object.");
    }
    const previous = readIbSettings();
    const provider = ["gateway", "mcp"].includes(payload.provider)
      ? payload.provider
      : previous.provider;
    const environment = ["paper", "live"].includes(payload.environment)
      ? payload.environment
      : previous.environment;
    const environmentChanged = environment !== previous.environment;
    const mcpEndpoint = normalizeMcpEndpoint(
      payload.mcpEndpoint,
      previous.mcpEndpoint || DEFAULT_IB_MCP_ENDPOINT,
    );

    const next = {
      ...previous,
      provider,
      environment,
      host:
        typeof payload.host === "string" && payload.host.trim()
          ? payload.host.trim()
          : previous.host,
      port:
        Number.isInteger(payload.port) && payload.port > 0 && payload.port <= 65535
          ? payload.port
          : environmentChanged
            ? environment === "paper"
              ? 4002
              : 4001
            : previous.port,
      clientId:
        Number.isInteger(payload.clientId) && payload.clientId >= 0
          ? payload.clientId
          : environmentChanged
            ? environment === "paper"
              ? 111
              : 11
            : previous.clientId,
      accountAllowlist:
        typeof payload.accountAllowlist === "string"
          ? payload.accountAllowlist
          : previous.accountAllowlist,
      timeoutSec:
        Number.isInteger(payload.timeoutSec) && payload.timeoutSec > 0 && payload.timeoutSec <= 120
          ? payload.timeoutSec
          : previous.timeoutSec,
      mcpEndpoint,
    };
    atomicWriteJson(ibPath, next);
    return next;
  }

  async function readIbMcpAuth() {
    const raw = readJson(ibMcpAuthPath, null, (error) => {
      appendLog(`[electron] Failed to read IB MCP auth: ${error.message}`);
    });
    if (!raw || typeof raw !== "object") return null;
    const accessToken = await decryptSecret(raw, "accessToken");
    const refreshToken = await decryptSecret(raw, "refreshToken");
    if (!accessToken && !refreshToken) return null;
    return {
      endpoint: normalizeMcpEndpoint(raw.endpoint, DEFAULT_IB_MCP_ENDPOINT),
      clientId: validateText(raw.clientId, "", 512),
      tokenEndpoint: validateText(raw.tokenEndpoint, "", 512),
      revocationEndpoint: validateText(raw.revocationEndpoint, "", 512),
      scope: validateText(raw.scope, "mcp.read", 256),
      authorizedAt: typeof raw.authorizedAt === "string" ? raw.authorizedAt : null,
      expiresAt: typeof raw.expiresAt === "string" ? raw.expiresAt : null,
      maskedAccountId: validateText(raw.maskedAccountId, "", 64) || null,
      accessToken,
      refreshToken,
    };
  }

  async function saveIbMcpAuth(payload = {}) {
    const accessToken = validateText(payload.accessToken, "", 16384);
    const refreshToken = validateText(payload.refreshToken, "", 16384);
    if (!accessToken && !refreshToken) {
      throw new Error("IB MCP auth payload requires an access token or refresh token.");
    }
    const diskValue = {
      version: 1,
      endpoint: normalizeMcpEndpoint(payload.endpoint, DEFAULT_IB_MCP_ENDPOINT),
      clientId: validateText(payload.clientId, "", 512),
      tokenEndpoint: validateText(payload.tokenEndpoint, "", 512),
      revocationEndpoint: validateText(payload.revocationEndpoint, "", 512),
      scope: validateText(payload.scope, "mcp.read", 256),
      authorizedAt:
        typeof payload.authorizedAt === "string" ? payload.authorizedAt : new Date().toISOString(),
      expiresAt: typeof payload.expiresAt === "string" ? payload.expiresAt : null,
      maskedAccountId: validateText(payload.maskedAccountId, "", 64) || null,
      ...(accessToken
        ? { accessTokenEncrypted: await encryptSecret(accessToken, "IBKR MCP access token") }
        : {}),
      ...(refreshToken
        ? { refreshTokenEncrypted: await encryptSecret(refreshToken, "IBKR MCP refresh token") }
        : {}),
    };
    atomicWriteJson(ibMcpAuthPath, diskValue);
    return publicIbMcpAuth();
  }

  async function clearIbMcpAuth() {
    try {
      if (fs.existsSync(ibMcpAuthPath)) fs.unlinkSync(ibMcpAuthPath);
    } catch (error) {
      appendLog(`[electron] Failed to clear IB MCP auth: ${error.message}`);
    }
    return publicIbMcpAuth();
  }

  async function publicIbMcpAuth(auth) {
    const resolved = auth === undefined ? await readIbMcpAuth() : auth;
    const configuredEndpoint = readIbSettings().mcpEndpoint || DEFAULT_IB_MCP_ENDPOINT;
    if (!resolved) {
      return {
        connected: false,
        expired: false,
        endpointMismatch: false,
        endpoint: configuredEndpoint,
        scope: "mcp.read",
        authorizedAt: null,
        expiresAt: null,
        maskedAccountId: null,
        hasRefreshToken: false,
      };
    }
    const endpointMismatch = Boolean(
      configuredEndpoint && resolved.endpoint && resolved.endpoint !== configuredEndpoint,
    );
    const expiresMs = resolved.expiresAt ? Date.parse(resolved.expiresAt) : NaN;
    const isExpired = Number.isFinite(expiresMs) && expiresMs <= Date.now();
    return {
      connected:
        !endpointMismatch &&
        Boolean(resolved.accessToken) &&
        (!isExpired || Boolean(resolved.refreshToken)),
      expired: isExpired && !resolved.refreshToken,
      endpointMismatch,
      endpoint: configuredEndpoint,
      scope: resolved.scope,
      authorizedAt: resolved.authorizedAt,
      expiresAt: resolved.expiresAt,
      maskedAccountId: resolved.maskedAccountId,
      hasRefreshToken: Boolean(resolved.refreshToken),
    };
  }

  function readDataSettings() {
    return readJson(dataPath, DEFAULT_DATA_SETTINGS, (error) => {
      appendLog(`[electron] Failed to read data settings: ${error.message}`);
    });
  }

  function saveDataSettings(payload = {}) {
    const previous = readDataSettings();
    const customDataDir =
      typeof payload.customDataDir === "string"
        ? payload.customDataDir.trim()
        : previous.customDataDir;
    const next = {
      customDataDir,
      updatedAt: new Date().toISOString(),
    };
    atomicWriteJson(dataPath, next);
    return next;
  }

  function clearDataSettings() {
    const next = {
      customDataDir: "",
      updatedAt: new Date().toISOString(),
    };
    atomicWriteJson(dataPath, next);
    return next;
  }

  function readBrokerMcpSettings(brokerId) {
    const config = getBrokerMcpConfig(brokerId);
    if (!config) throw new Error(`Unsupported broker MCP provider: ${brokerId}`);
    if (config.id === "ibkr") return readIbSettings();
    const rawAll = readJson(brokerMcpSettingsPath, {}, (error) => {
      appendLog(`[electron] Failed to read broker MCP settings: ${error.message}`);
    });
    const entry =
      rawAll?.[config.id] && typeof rawAll[config.id] === "object" && !Array.isArray(rawAll[config.id])
        ? rawAll[config.id]
        : {};
    return {
      mcpEndpoint: normalizeMcpEndpoint(entry.mcpEndpoint, config.defaultEndpoint),
      timeoutSec:
        Number.isInteger(entry.timeoutSec) && entry.timeoutSec > 0 && entry.timeoutSec <= 120
          ? entry.timeoutSec
          : 20,
      accountAllowlist:
        typeof entry.accountAllowlist === "string" ? entry.accountAllowlist.trim() : "",
    };
  }

  function saveBrokerMcpSettings(brokerId, payload = {}) {
    const config = getBrokerMcpConfig(brokerId);
    if (!config) throw new Error(`Unsupported broker MCP provider: ${brokerId}`);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new TypeError("Broker MCP settings payload must be an object.");
    }
    if (config.id === "ibkr") return saveIbSettings(payload);
    const rawAll = readJson(brokerMcpSettingsPath, {}, (error) => {
      appendLog(`[electron] Failed to read broker MCP settings: ${error.message}`);
    });
    const previous = readBrokerMcpSettings(config.id);
    const nextEntry = {
      mcpEndpoint: normalizeMcpEndpoint(
        payload.mcpEndpoint,
        previous.mcpEndpoint || config.defaultEndpoint,
      ),
      timeoutSec:
        Number.isInteger(payload.timeoutSec) && payload.timeoutSec > 0 && payload.timeoutSec <= 120
          ? payload.timeoutSec
          : previous.timeoutSec,
      accountAllowlist:
        typeof payload.accountAllowlist === "string"
          ? payload.accountAllowlist.trim()
          : previous.accountAllowlist,
    };
    atomicWriteJson(brokerMcpSettingsPath, {
      ...rawAll,
      [config.id]: nextEntry,
    });
    return nextEntry;
  }

  async function readBrokerMcpAuth(brokerId) {
    const config = getBrokerMcpConfig(brokerId);
    if (!config) throw new Error(`Unsupported broker MCP provider: ${brokerId}`);
    if (config.id === "ibkr") return readIbMcpAuth();
    const authPath = resolveBrokerAuthPath(config.id);
    const raw = readJson(authPath, null, (error) => {
      appendLog(`[electron] Failed to read ${config.providerLabel} MCP auth: ${error.message}`);
    });
    if (!raw || typeof raw !== "object") return null;
    const accessToken = await decryptSecret(raw, "accessToken");
    const refreshToken = await decryptSecret(raw, "refreshToken");
    if (!accessToken && !refreshToken) return null;
    return {
      endpoint: normalizeMcpEndpoint(raw.endpoint, config.defaultEndpoint),
      clientId: validateText(raw.clientId, "", 512),
      tokenEndpoint: validateText(raw.tokenEndpoint, "", 512),
      revocationEndpoint: validateText(raw.revocationEndpoint, "", 512),
      scope: validateText(raw.scope, config.defaultScope || "", 256),
      authorizedAt: typeof raw.authorizedAt === "string" ? raw.authorizedAt : null,
      expiresAt: typeof raw.expiresAt === "string" ? raw.expiresAt : null,
      maskedAccountId: validateText(raw.maskedAccountId, "", 64) || null,
      accessToken,
      refreshToken,
    };
  }

  async function saveBrokerMcpAuth(brokerId, payload = {}) {
    const config = getBrokerMcpConfig(brokerId);
    if (!config) throw new Error(`Unsupported broker MCP provider: ${brokerId}`);
    if (config.id === "ibkr") return saveIbMcpAuth(payload);
    const accessToken = validateText(payload.accessToken, "", 16384);
    const refreshToken = validateText(payload.refreshToken, "", 16384);
    if (!accessToken && !refreshToken) {
      throw new Error(`${config.providerLabel} MCP auth payload requires an access token or refresh token.`);
    }
    const authPath = resolveBrokerAuthPath(config.id);
    const diskValue = {
      version: 1,
      endpoint: normalizeMcpEndpoint(payload.endpoint, config.defaultEndpoint),
      clientId: validateText(payload.clientId, "", 512),
      tokenEndpoint: validateText(payload.tokenEndpoint, "", 512),
      revocationEndpoint: validateText(payload.revocationEndpoint, "", 512),
      scope: validateText(payload.scope, config.defaultScope || "", 256),
      authorizedAt:
        typeof payload.authorizedAt === "string" ? payload.authorizedAt : new Date().toISOString(),
      expiresAt: typeof payload.expiresAt === "string" ? payload.expiresAt : null,
      maskedAccountId: validateText(payload.maskedAccountId, "", 64) || null,
      ...(accessToken
        ? {
            accessTokenEncrypted: await encryptSecret(
              accessToken,
              `${config.providerLabel} MCP access token`,
            ),
          }
        : {}),
      ...(refreshToken
        ? {
            refreshTokenEncrypted: await encryptSecret(
              refreshToken,
              `${config.providerLabel} MCP refresh token`,
            ),
          }
        : {}),
    };
    atomicWriteJson(authPath, diskValue);
    return publicBrokerMcpAuth(config.id);
  }

  async function clearBrokerMcpAuth(brokerId) {
    const config = getBrokerMcpConfig(brokerId);
    if (!config) throw new Error(`Unsupported broker MCP provider: ${brokerId}`);
    if (config.id === "ibkr") return clearIbMcpAuth();
    const authPath = resolveBrokerAuthPath(config.id);
    try {
      if (fs.existsSync(authPath)) fs.unlinkSync(authPath);
    } catch (error) {
      appendLog(`[electron] Failed to clear ${config.providerLabel} MCP auth: ${error.message}`);
    }
    return publicBrokerMcpAuth(config.id);
  }

  async function publicBrokerMcpAuth(brokerId, auth) {
    const config = getBrokerMcpConfig(brokerId);
    if (!config) throw new Error(`Unsupported broker MCP provider: ${brokerId}`);
    if (config.id === "ibkr") return publicIbMcpAuth(auth);
    const resolved = auth === undefined ? await readBrokerMcpAuth(config.id) : auth;
    const configuredEndpoint =
      readBrokerMcpSettings(config.id).mcpEndpoint || config.defaultEndpoint;
    if (!resolved) {
      return {
        connected: false,
        expired: false,
        endpointMismatch: false,
        endpoint: configuredEndpoint,
        scope: config.defaultScope || "",
        authorizedAt: null,
        expiresAt: null,
        maskedAccountId: null,
        hasRefreshToken: false,
      };
    }
    const endpointMismatch = Boolean(
      configuredEndpoint && resolved.endpoint && resolved.endpoint !== configuredEndpoint,
    );
    const expiresMs = resolved.expiresAt ? Date.parse(resolved.expiresAt) : NaN;
    const isExpired = Number.isFinite(expiresMs) && expiresMs <= Date.now();
    return {
      connected:
        !endpointMismatch &&
        Boolean(resolved.accessToken) &&
        (!isExpired || Boolean(resolved.refreshToken)),
      expired: isExpired && !resolved.refreshToken,
      endpointMismatch,
      endpoint: configuredEndpoint,
      scope: resolved.scope,
      authorizedAt: resolved.authorizedAt,
      expiresAt: resolved.expiresAt,
      maskedAccountId: resolved.maskedAccountId,
      hasRefreshToken: Boolean(resolved.refreshToken),
    };
  }

  return {
    omdoCredentialEnvironment,
    publicIntegrationSettings,
    readIntegrationSettings,
    saveIntegrationSettings,
    readIbSettings,
    saveIbSettings,
    readIbMcpAuth,
    saveIbMcpAuth,
    clearIbMcpAuth,
    publicIbMcpAuth,
    readBrokerMcpSettings,
    saveBrokerMcpSettings,
    readBrokerMcpAuth,
    saveBrokerMcpAuth,
    clearBrokerMcpAuth,
    publicBrokerMcpAuth,
    readDataSettings,
    saveDataSettings,
    clearDataSettings,
  };
}

module.exports = {
  AI_PROVIDER_DEFAULTS,
  DEFAULT_DATA_SETTINGS,
  DEFAULT_OMDO_BASE_URL,
  credentialSafeEnvironment,
  createSettingsStore,
};
