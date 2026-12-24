const crypto = require("crypto");
const http = require("http");
const {
  DEFAULT_MCP_ENDPOINT,
  assertSafeWebUrl,
  formatFetchTarget,
  isLoopbackHost,
  resolveRemoteHttpTimeoutSec,
} = require("./ib-mcp-normalize");

const READ_ONLY_SCOPE = "mcp.read";
const WRITE_SCOPE = "mcp.write";
const DEFAULT_AUTH_SCOPE = `${READ_ONLY_SCOPE} ${WRITE_SCOPE}`;
const AUTH_TIMEOUT_MS = 180_000;
const MIN_OAUTH_HTTP_TIMEOUT_SEC = 30;
const DEFAULT_RETRY_DELAY_MS = 400;

const RETRYABLE_NETWORK_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
  "ENOTFOUND",
  "ECONNREFUSED",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET",
]);

function isRetryableNetworkError(error, externalSignal) {
  if (externalSignal?.aborted || !error) return false;
  if (error.code === "HTTP_TIMEOUT") return true;
  const code = error.cause?.code || error.code;
  if (code && RETRYABLE_NETWORK_CODES.has(code)) return true;
  return (
    error.name === "TypeError" && /fetch failed|network/i.test(String(error.message || ""))
  );
}

function sleepWithAbort(ms, signal) {
  if (!Number.isFinite(ms) || ms <= 0) return Promise.resolve();
  if (signal?.aborted) {
    return Promise.reject(signal.reason || new Error("Aborted"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason || new Error("Aborted"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function resolveAuthScope(metadataScopes, customScope, defaultScope = DEFAULT_AUTH_SCOPE) {
  if (typeof customScope === "string" && customScope.trim()) {
    return customScope.trim();
  }
  const supported = Array.isArray(metadataScopes)
    ? metadataScopes.map((item) => String(item || "").trim()).filter(Boolean)
    : [];
  if (supported.length === 0) {
    return typeof defaultScope === "string" ? defaultScope.trim() : DEFAULT_AUTH_SCOPE;
  }
  const supportedSet = new Set(supported);
  if (defaultScope === DEFAULT_AUTH_SCOPE) {
    const preferred = [READ_ONLY_SCOPE, WRITE_SCOPE].filter((scope) => supportedSet.has(scope));
    if (preferred.length > 0) {
      return preferred.join(" ");
    }
    return supported[0] || READ_ONLY_SCOPE;
  }
  return supported.join(" ") || (typeof defaultScope === "string" ? defaultScope.trim() : "");
}

function base64Url(buffer) {
  return buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function createPkcePair() {
  const verifier = base64Url(crypto.randomBytes(32));
  const challenge = base64Url(crypto.createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

function parseWwwAuthenticateResourceMetadata(headerValue) {
  if (!headerValue || typeof headerValue !== "string") return null;
  const match = headerValue.match(/resource_metadata="([^"]+)"/i);
  return match ? match[1] : null;
}

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderCallbackPage({ ok, title, message }) {
  const toneColor = ok ? "#0f766e" : "#b91c1c";
  const badgeBg = ok ? "#ccfbf1" : "#fee2e2";
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f172a; color: #e2e8f0; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
    .card { max-width: 440px; padding: 28px; border-radius: 16px; background: #1e293b; border: 1px solid #334155; text-align: center; }
    .badge { display: inline-block; padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; color: ${toneColor}; background: ${badgeBg}; margin-bottom: 14px; }
    h1 { font-size: 18px; margin: 0 0 10px; }
    p { font-size: 14px; line-height: 1.6; color: #94a3b8; margin: 0; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${ok ? "OAuth 授权完成" : "OAuth 授权失败"}</div>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
  </div>
</body>
</html>`;
}

function isTokenExpiringSoon(auth) {
  const expiresMs = auth?.expiresAt ? Date.parse(auth.expiresAt) : NaN;
  return !auth?.accessToken || (Number.isFinite(expiresMs) && expiresMs - 60_000 <= Date.now());
}

async function parseOAuthErrorResponse(res) {
  let rawText = "";
  try {
    rawText = await res.text();
  } catch {
    rawText = "";
  }
  let parsed = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }
  const error = typeof parsed?.error === "string" ? parsed.error.trim() : "";
  const description =
    typeof parsed?.error_description === "string"
      ? parsed.error_description.trim()
      : typeof parsed?.detail === "string"
        ? parsed.detail.trim()
        : "";
  let summary = "";
  if (error && description && description !== error) {
    summary = `${error}: ${description}`;
  } else {
    summary = description || error || rawText.replace(/\s+/g, " ").trim();
  }
  if (summary.length > 180) summary = `${summary.slice(0, 177)}...`;
  return { error, description, summary };
}

/**
 * Manages IBKR MCP PKCE OAuth discovery, authorization, token refresh, and revocation.
 */
function createIbMcpOAuth({
  settingsStore,
  openExternal,
  fetchWithTimeout,
  createHttpServer = http.createServer,
  appendLog = () => {},
  onBeforeDisconnect = () => {},
  minOAuthTimeoutSec = MIN_OAUTH_HTTP_TIMEOUT_SEC,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  providerId = "ibkr",
  providerLabel = "IBKR",
  defaultEndpoint = DEFAULT_MCP_ENDPOINT,
  defaultScope = DEFAULT_AUTH_SCOPE,
  readAuth = () => settingsStore.readIbMcpAuth(),
  saveAuth = (payload) => settingsStore.saveIbMcpAuth(payload),
  clearAuth = () => settingsStore.clearIbMcpAuth(),
}) {
  let pendingAuthCleanup = null;
  let authAttemptSeq = 0;
  let activeAuthAttemptId = 0;
  let authGeneration = 0;
  let refreshInFlight = null;
  let refreshAbortController = null;

  function invalidateInFlightRefresh() {
    authGeneration += 1;
    if (refreshAbortController) {
      try {
        refreshAbortController.abort(new Error(`${providerLabel} OAuth state invalidated.`));
      } catch {
        // ignore abort errors
      }
      refreshAbortController = null;
    }
    refreshInFlight = null;
  }

  async function fetchWithRetry(url, options = {}, timeoutSec, { label, retries = 1 } = {}) {
    let attempt = 0;
    while (true) {
      try {
        return await fetchWithTimeout(url, options, timeoutSec);
      } catch (error) {
        if (attempt >= retries || !isRetryableNetworkError(error, options?.signal)) {
          throw error;
        }
        attempt += 1;
        appendLog(
          `[electron] ${providerLabel} MCP OAuth ${label || formatFetchTarget(url, options?.method)} transient failure (${error.message}); retrying...`,
        );
        await sleepWithAbort(retryDelayMs, options?.signal);
      }
    }
  }

  async function discoverOAuthMetadata(mcpEndpoint, { signal, timeoutSec } = {}) {
    const endpoint = assertSafeWebUrl(mcpEndpoint || defaultEndpoint, "MCP endpoint");
    const parsed = new URL(endpoint);
    const allowLocalHttp = isLoopbackHost(parsed.hostname);
    const effectiveTimeoutSec = resolveRemoteHttpTimeoutSec(timeoutSec, minOAuthTimeoutSec);

    const defaultResourceMetaUrl = `${endpoint.replace(/\/+$/, "")}/.well-known/oauth-protected-resource`;
    let resourceMeta = null;
    try {
      const prRes = await fetchWithRetry(
        defaultResourceMetaUrl,
        { headers: { Accept: "application/json" }, signal },
        effectiveTimeoutSec,
        { label: "protected-resource metadata", retries: 1 },
      );
      if (prRes.ok) {
        resourceMeta = await prRes.json();
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      // Fall through to WWW-Authenticate probe and origin well-known fallbacks.
    }

    if (!resourceMeta) {
      let hintedResourceMetaUrl = null;
      try {
        const probe = await fetchWithTimeout(
          endpoint,
          { method: "GET", signal },
          Math.min(effectiveTimeoutSec, 10),
        );
        const wwwAuth = probe.headers?.get?.("www-authenticate");
        const hinted = parseWwwAuthenticateResourceMetadata(wwwAuth);
        if (hinted) {
          hintedResourceMetaUrl = assertSafeWebUrl(hinted, "resource_metadata", { allowLocalHttp });
        }
      } catch (error) {
        if (signal?.aborted) throw error;
      }

      if (hintedResourceMetaUrl && hintedResourceMetaUrl !== defaultResourceMetaUrl) {
        try {
          const hintedRes = await fetchWithRetry(
            hintedResourceMetaUrl,
            { headers: { Accept: "application/json" }, signal },
            effectiveTimeoutSec,
            { label: "hinted protected-resource metadata", retries: 1 },
          );
          if (hintedRes.ok) {
            resourceMeta = await hintedRes.json();
          }
        } catch (error) {
          if (signal?.aborted) throw error;
        }
      }

      if (!resourceMeta) {
        const cleanEndpointPath = parsed.pathname.replace(/\/+$/, "");
        const fallbackCandidates = Array.from(
          new Set(
            [
              cleanEndpointPath
                ? `${parsed.origin}/.well-known/oauth-protected-resource${cleanEndpointPath}`
                : null,
              `${parsed.origin}/.well-known/oauth-protected-resource`,
            ].filter(
              (url) =>
                Boolean(url) && url !== defaultResourceMetaUrl && url !== hintedResourceMetaUrl,
            ),
          ),
        );
        for (const fallbackUrl of fallbackCandidates) {
          try {
            const fallbackRes = await fetchWithRetry(
              fallbackUrl,
              { headers: { Accept: "application/json" }, signal },
              effectiveTimeoutSec,
              { label: "origin protected-resource metadata", retries: 1 },
            );
            if (fallbackRes.ok) {
              resourceMeta = await fallbackRes.json();
              break;
            }
          } catch (error) {
            if (signal?.aborted) throw error;
          }
        }
      }
    }

    const authServerOrigin =
      Array.isArray(resourceMeta?.authorization_servers) && resourceMeta.authorization_servers[0]
        ? assertSafeWebUrl(resourceMeta.authorization_servers[0], "authorization_server", {
            allowLocalHttp,
          })
        : parsed.origin;

    const authParsed = new URL(authServerOrigin);
    const cleanAuthPath = authParsed.pathname.replace(/\/+$/, "");
    const authMetaCandidates = Array.from(
      new Set(
        cleanAuthPath
          ? [
              `${authParsed.origin}/.well-known/oauth-authorization-server${cleanAuthPath}`,
              `${authParsed.origin}/.well-known/oauth-authorization-server`,
              `${authServerOrigin.replace(/\/+$/, "")}/.well-known/oauth-authorization-server`,
              `${authParsed.origin}/.well-known/openid-configuration${cleanAuthPath}`,
              `${authParsed.origin}/.well-known/openid-configuration`,
            ]
          : [
              `${authParsed.origin}/.well-known/oauth-authorization-server`,
              `${authParsed.origin}/.well-known/openid-configuration`,
            ],
      ),
    );

    let authMeta = null;
    let lastStatus = null;
    let lastCandidateUrl = authMetaCandidates[0];
    let lastError = null;
    for (const candidateUrl of authMetaCandidates) {
      lastCandidateUrl = candidateUrl;
      try {
        const res = await fetchWithRetry(
          candidateUrl,
          { headers: { Accept: "application/json" }, signal },
          effectiveTimeoutSec,
          { label: "authorization-server metadata", retries: 1 },
        );
        lastStatus = res.status;
        if (res.ok) {
          const parsedMeta = await res.json();
          if (parsedMeta?.authorization_endpoint && parsedMeta?.token_endpoint) {
            authMeta = parsedMeta;
            break;
          }
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        lastError = error;
      }
    }
    if (!authMeta) {
      if (lastStatus !== null) {
        throw new Error(
          `Failed to fetch ${providerLabel} OAuth metadata (${lastStatus}) from ${lastCandidateUrl}`,
        );
      }
      throw lastError || new Error(`Failed to fetch ${providerLabel} OAuth metadata.`);
    }
    const authorizationEndpoint = assertSafeWebUrl(
      authMeta.authorization_endpoint,
      "authorization_endpoint",
      { allowLocalHttp },
    );
    const tokenEndpoint = assertSafeWebUrl(authMeta.token_endpoint, "token_endpoint", {
      allowLocalHttp,
    });
    const registrationEndpoint = authMeta.registration_endpoint
      ? assertSafeWebUrl(authMeta.registration_endpoint, "registration_endpoint", {
          allowLocalHttp,
        })
      : null;
    const revocationEndpoint = authMeta.revocation_endpoint
      ? assertSafeWebUrl(authMeta.revocation_endpoint, "revocation_endpoint", {
          allowLocalHttp,
        })
      : null;

    return {
      endpoint,
      authorizationEndpoint,
      tokenEndpoint,
      registrationEndpoint,
      revocationEndpoint,
      scopesSupported:
        resourceMeta?.scopes_supported ||
        authMeta?.scopes_supported ||
        (providerId === "ibkr" ? ["mcp.read", "mcp.write"] : []),
    };
  }

  async function registerDynamicClient(
    registrationEndpoint,
    redirectUri,
    { signal, timeoutSec, scope = defaultScope } = {},
  ) {
    if (!registrationEndpoint) {
      throw new Error(
        `${providerLabel} OAuth server does not advertise dynamic client registration_endpoint.`,
      );
    }
    const effectiveTimeoutSec = resolveRemoteHttpTimeoutSec(timeoutSec, minOAuthTimeoutSec);
    const registrationBody = {
      client_name: "Inversion Desktop",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      ...(scope ? { scope } : {}),
    };
    const res = await fetchWithRetry(
      registrationEndpoint,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        signal,
        body: JSON.stringify(registrationBody),
      },
      effectiveTimeoutSec,
      { label: "dynamic client registration", retries: 1 },
    );
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Dynamic client registration failed (${res.status}): ${text.slice(0, 300)}`);
    }
    const data = JSON.parse(text);
    if (!data?.client_id) {
      throw new Error("Dynamic client registration succeeded without returning client_id.");
    }
    return data.client_id;
  }

  async function exchangeCodeForToken({
    tokenEndpoint,
    clientId,
    code,
    redirectUri,
    codeVerifier,
    signal,
    timeoutSec,
  }) {
    const effectiveTimeoutSec = resolveRemoteHttpTimeoutSec(timeoutSec, minOAuthTimeoutSec);
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: codeVerifier,
    });
    const res = await fetchWithTimeout(
      tokenEndpoint,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        signal,
        body: body.toString(),
      },
      effectiveTimeoutSec,
    );
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Token exchange failed (${res.status}): ${text.slice(0, 300)}`);
    }
    return JSON.parse(text);
  }

  async function authorize(settings = {}) {
    invalidateInFlightRefresh();
    if (pendingAuthCleanup) {
      pendingAuthCleanup();
      pendingAuthCleanup = null;
    }

    const attemptId = ++authAttemptSeq;
    activeAuthAttemptId = attemptId;
    const authAbort = new AbortController();
    const timeoutSec = settings.timeoutSec;

    let server = null;
    let timeoutHandle = null;
    let rejectPendingAuth = null;

    const stopServer = () => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      timeoutHandle = null;
      if (server) {
        try {
          server.close();
        } catch {
          // Ignore close errors.
        }
        server = null;
      }
    };

    const abortAuth = (reason) => {
      stopServer();
      if (!authAbort.signal.aborted) {
        authAbort.abort(reason || new Error(`${providerLabel} OAuth login aborted.`));
      }
    };

    pendingAuthCleanup = () => {
      const err = new Error(`Previous ${providerLabel} OAuth login was superseded.`);
      abortAuth(err);
      if (rejectPendingAuth) {
        rejectPendingAuth(err);
        rejectPendingAuth = null;
      }
    };

    try {
      const mcpEndpoint = assertSafeWebUrl(settings.mcpEndpoint || defaultEndpoint, "MCP endpoint");
      const effectiveTimeoutSec = resolveRemoteHttpTimeoutSec(timeoutSec, minOAuthTimeoutSec);
      appendLog(
        `[electron] Starting ${providerLabel} MCP OAuth discovery (${mcpEndpoint}, httpTimeout=${effectiveTimeoutSec}s)`,
      );
      const metadata = await discoverOAuthMetadata(mcpEndpoint, {
        signal: authAbort.signal,
        timeoutSec,
      });
      if (activeAuthAttemptId !== attemptId || authAbort.signal.aborted) {
        throw new Error(`Previous ${providerLabel} OAuth login was superseded.`);
      }
      const { verifier, challenge } = createPkcePair();
      const expectedState = base64Url(crypto.randomBytes(24));

      const codePromise = new Promise((resolve, reject) => {
        rejectPendingAuth = reject;
        server = createHttpServer((req, res) => {
          try {
            const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
            if (reqUrl.pathname !== "/callback") {
              res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
              res.end("Not Found");
              return;
            }
            const oauthError = reqUrl.searchParams.get("error");
            const oauthErrorDesc = reqUrl.searchParams.get("error_description");
            const code = reqUrl.searchParams.get("code");
            const state = reqUrl.searchParams.get("state");

            if (oauthError) {
              res.writeHead(400, {
                "Content-Type": "text/html; charset=utf-8",
                Connection: "close",
              });
              res.end(
                renderCallbackPage({
                  ok: false,
                  title: `${providerLabel} 授权未完成`,
                  message: oauthErrorDesc || oauthError,
                }),
              );
              reject(new Error(`${providerLabel} OAuth rejected: ${oauthErrorDesc || oauthError}`));
              return;
            }
            if (!code || state !== expectedState) {
              res.writeHead(400, {
                "Content-Type": "text/html; charset=utf-8",
                Connection: "close",
              });
              res.end(
                renderCallbackPage({
                  ok: false,
                  title: "无效的 OAuth 回调参数",
                  message: "State 校验失败或缺少授权码，请返回 Inversion 重试。",
                }),
              );
              reject(new Error("Invalid OAuth callback state or missing authorization code."));
              return;
            }

            res.writeHead(200, {
              "Content-Type": "text/html; charset=utf-8",
              Connection: "close",
            });
            res.end(
              renderCallbackPage({
                ok: true,
                title: `${providerLabel} MCP 授权成功`,
                message: "您可以关闭此浏览器标签页，返回 Inversion 继续操作。",
              }),
            );
            resolve(code);
          } catch (error) {
            reject(error);
          }
        });

        server.on("error", reject);
        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          if (!address || typeof address === "string") {
            reject(new Error("Failed to bind local OAuth callback port."));
            return;
          }
          const redirectUri = `http://127.0.0.1:${address.port}/callback`;

          timeoutHandle = setTimeout(() => {
            const timeoutErr = new Error(`${providerLabel} OAuth login timed out after 180s.`);
            abortAuth(timeoutErr);
            reject(timeoutErr);
          }, AUTH_TIMEOUT_MS);

          Promise.resolve()
            .then(async () => {
              const requestedScope = resolveAuthScope(
                metadata.scopesSupported,
                settings.scope,
                defaultScope,
              );
              const clientId = await registerDynamicClient(
                metadata.registrationEndpoint,
                redirectUri,
                { signal: authAbort.signal, timeoutSec, scope: requestedScope },
              );
              const authUrl = new URL(metadata.authorizationEndpoint);
              authUrl.searchParams.set("response_type", "code");
              authUrl.searchParams.set("client_id", clientId);
              authUrl.searchParams.set("redirect_uri", redirectUri);
              if (requestedScope) {
                authUrl.searchParams.set("scope", requestedScope);
              }
              authUrl.searchParams.set("state", expectedState);
              authUrl.searchParams.set("code_challenge", challenge);
              authUrl.searchParams.set("code_challenge_method", "S256");
              authUrl.searchParams.set("resource", mcpEndpoint);

              server._oauthContext = { clientId, redirectUri, requestedScope };
              appendLog(
                `[electron] Opening ${providerLabel} OAuth authorization URL in browser (scope=${requestedScope || "default"})`,
              );
              await openExternal(authUrl.toString());
            })
            .catch(reject);
        });
      });

      const code = await codePromise;
      const { clientId, redirectUri, requestedScope } = server?._oauthContext || {};
      stopServer();
      rejectPendingAuth = null;
      if (activeAuthAttemptId !== attemptId || authAbort.signal.aborted) {
        throw new Error(`Previous ${providerLabel} OAuth login was superseded.`);
      }
      appendLog(`[electron] ${providerLabel} OAuth callback received; exchanging code for token...`);

      const tokenPayload = await exchangeCodeForToken({
        tokenEndpoint: metadata.tokenEndpoint,
        clientId,
        code,
        redirectUri,
        codeVerifier: verifier,
        signal: authAbort.signal,
        timeoutSec,
      });

      const expiresInSec = Number(tokenPayload.expires_in);
      const expiresAt =
        Number.isFinite(expiresInSec) && expiresInSec > 0
          ? new Date(Date.now() + expiresInSec * 1000).toISOString()
          : null;

      appendLog(
        `[electron] ${providerLabel} MCP authorized (expiresIn=${Number.isFinite(expiresInSec) && expiresInSec > 0 ? `${expiresInSec}s` : "unknown"}, hasRefreshToken=${Boolean(tokenPayload.refresh_token)})`,
      );

      invalidateInFlightRefresh();
      const publicAuth = await saveAuth({
        endpoint: mcpEndpoint,
        clientId,
        tokenEndpoint: metadata.tokenEndpoint,
        revocationEndpoint: metadata.revocationEndpoint || "",
        scope: tokenPayload.scope || requestedScope || defaultScope || "",
        authorizedAt: new Date().toISOString(),
        expiresAt,
        accessToken: tokenPayload.access_token || "",
        refreshToken: tokenPayload.refresh_token || "",
      });

      if (activeAuthAttemptId === attemptId) {
        pendingAuthCleanup = null;
      }
      return { ok: true, auth: publicAuth };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      abortAuth(error instanceof Error ? error : new Error(message));
      if (activeAuthAttemptId === attemptId) {
        pendingAuthCleanup = null;
      }
      appendLog(`[electron] ${providerLabel} MCP OAuth failed: ${message}`);
      return { ok: false, error: message };
    }
  }

  async function disconnect() {
    invalidateInFlightRefresh();
    onBeforeDisconnect();
    const current = await readAuth();
    if (current?.revocationEndpoint && current?.clientId && (current.refreshToken || current.accessToken)) {
      try {
        const body = new URLSearchParams({
          token: current.refreshToken || current.accessToken,
          client_id: current.clientId,
        });
        await fetchWithTimeout(
          current.revocationEndpoint,
          {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: body.toString(),
          },
          resolveRemoteHttpTimeoutSec(undefined, minOAuthTimeoutSec),
        );
      } catch (error) {
        appendLog(`[electron] ${providerLabel} MCP token revocation warning: ${error.message}`);
      }
    }
    const auth = await clearAuth();
    return { ok: true, auth };
  }

  async function postRefreshTokenRequest(
    auth,
    mcpEndpoint,
    { includeResource, timeoutSec, signal },
  ) {
    const effectiveTimeoutSec = resolveRemoteHttpTimeoutSec(timeoutSec, minOAuthTimeoutSec);
    const params = {
      grant_type: "refresh_token",
      refresh_token: auth.refreshToken,
      client_id: auth.clientId,
    };
    if (includeResource && mcpEndpoint) {
      params.resource = mcpEndpoint;
    }
    const body = new URLSearchParams(params);
    const res = await fetchWithTimeout(
      auth.tokenEndpoint,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        signal,
        body: body.toString(),
      },
      effectiveTimeoutSec,
    );
    if (res.ok) {
      return { ok: true, payload: await res.json() };
    }
    return { ok: false, status: res.status, errorInfo: await parseOAuthErrorResponse(res) };
  }

  async function getValidAccessToken(mcpEndpoint, timeoutSec) {
    const auth = await readAuth();
    if (!auth) {
      const err = new Error(`${providerLabel} MCP 尚未授权，请先点击「登录并授权」完成登录。`);
      err.code = "MCP_AUTH_REQUIRED";
      throw err;
    }
    if (auth.endpoint && mcpEndpoint && auth.endpoint !== mcpEndpoint) {
      const err = new Error(`MCP Endpoint 已变更，请重新点击「登录并授权 ${providerLabel}」完成授权。`);
      err.code = "MCP_AUTH_REQUIRED";
      throw err;
    }

    if (!isTokenExpiringSoon(auth)) return auth;

    if (!refreshInFlight) {
      const startGeneration = authGeneration;
      const controller = new AbortController();
      refreshAbortController = controller;
      refreshInFlight = (async () => {
        const latestAuth = await readAuth();
        if (!latestAuth || startGeneration !== authGeneration) {
          const err = new Error(`${providerLabel} MCP 尚未授权，请先点击「登录并授权」完成登录。`);
          err.code = "MCP_AUTH_REQUIRED";
          throw err;
        }
        if (latestAuth.endpoint && mcpEndpoint && latestAuth.endpoint !== mcpEndpoint) {
          const err = new Error(`MCP Endpoint 已变更，请重新点击「登录并授权 ${providerLabel}」完成授权。`);
          err.code = "MCP_AUTH_REQUIRED";
          throw err;
        }
        if (!isTokenExpiringSoon(latestAuth)) return latestAuth;

        if (!latestAuth.refreshToken || !latestAuth.tokenEndpoint || !latestAuth.clientId) {
          if (startGeneration === authGeneration) await clearAuth();
          const err = new Error(`${providerLabel} MCP 授权已过期，请重新登录授权。`);
          err.code = "MCP_AUTH_REQUIRED";
          throw err;
        }

        let attempt = await postRefreshTokenRequest(latestAuth, mcpEndpoint, {
          includeResource: true,
          timeoutSec,
          signal: controller.signal,
        });
        if (!attempt.ok && attempt.status === 400 && attempt.errorInfo.error !== "invalid_grant") {
          appendLog(
            `[electron] ${providerLabel} MCP refresh with resource returned 400 (${attempt.errorInfo.summary || "unknown"}); retrying without resource`,
          );
          attempt = await postRefreshTokenRequest(latestAuth, mcpEndpoint, {
            includeResource: false,
            timeoutSec,
            signal: controller.signal,
          });
        }

        if (startGeneration !== authGeneration || controller.signal.aborted) {
          const err = new Error(`${providerLabel} MCP 授权状态已变更，请重新授权。`);
          err.code = "MCP_AUTH_REQUIRED";
          throw err;
        }

        if (!attempt.ok) {
          const detail = attempt.errorInfo.summary ? `: ${attempt.errorInfo.summary}` : "";
          appendLog(`[electron] ${providerLabel} MCP token refresh failed (${attempt.status})${detail}`);
          if (attempt.status === 400 || attempt.status === 401) {
            await clearAuth();
          }
          const err = new Error(
            `${providerLabel} MCP 令牌刷新失败 (${attempt.status}${detail})，请重新登录授权。`,
          );
          err.code = "MCP_AUTH_REQUIRED";
          throw err;
        }

        const refreshed = attempt.payload;
        const expiresInSec = Number(refreshed.expires_in);
        const expiresAt =
          Number.isFinite(expiresInSec) && expiresInSec > 0
            ? new Date(Date.now() + expiresInSec * 1000).toISOString()
            : latestAuth.expiresAt;

        appendLog(
          `[electron] ${providerLabel} MCP token refreshed (expiresIn=${Number.isFinite(expiresInSec) && expiresInSec > 0 ? `${expiresInSec}s` : "unknown"}, rotatedRefreshToken=${Boolean(refreshed.refresh_token)})`,
        );

        await saveAuth({
          ...latestAuth,
          endpoint: mcpEndpoint,
          accessToken: refreshed.access_token || latestAuth.accessToken,
          refreshToken: refreshed.refresh_token || latestAuth.refreshToken,
          expiresAt,
          scope: refreshed.scope || latestAuth.scope,
        });
        return readAuth();
      })().finally(() => {
        if (refreshAbortController === controller) {
          refreshAbortController = null;
        }
        if (startGeneration === authGeneration) {
          refreshInFlight = null;
        }
      });
    }

    return await refreshInFlight;
  }

  function cleanupAuth() {
    if (pendingAuthCleanup) {
      pendingAuthCleanup();
      pendingAuthCleanup = null;
    }
  }

  return {
    authorize,
    cleanupAuth,
    disconnect,
    discoverOAuthMetadata,
    getValidAccessToken,
  };
}

module.exports = {
  AUTH_TIMEOUT_MS,
  DEFAULT_AUTH_SCOPE,
  MIN_OAUTH_HTTP_TIMEOUT_SEC,
  READ_ONLY_SCOPE,
  createIbMcpOAuth,
  resolveAuthScope,
};
