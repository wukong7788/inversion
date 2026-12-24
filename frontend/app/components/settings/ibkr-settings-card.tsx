import { useEffect, useRef, useState } from "react";
import { BrokerIcon } from "~/components/icons/broker-icons";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Select } from "~/components/ui/select";
import { getMoomooCliSupport, useMoomooCli } from "~/hooks/use-moomoo-cli";
import { cn } from "~/lib/utils";
import { MoomooCliStatusSection } from "./moomoo-cli-status-section";
import { StatusBadge } from "./status-badge";

const DEFAULT_MCP_ENDPOINT = "https://api.ibkr.com/v1/api/mcp-public";

function isValidMcpEndpoint(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const isLocalHttp =
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "localhost" ||
        parsed.hostname === "[::1]");
    return parsed.protocol === "https:" || isLocalHttp;
  } catch {
    return false;
  }
}

export function IbkrSettingsCard() {
  const [settings, setSettings] = useState<IbSettings | null>(null);
  const [mcpAuth, setMcpAuth] = useState<IbMcpAuthStatus | null>(null);
  const {
    moomooStatus,
    moomooChecking,
    moomooUpdating,
    moomooLoggingIn,
    moomooError,
    moomooUpdateResult,
    applyRawMoomooStatus,
    refreshMoomooStatus,
    handleUpdateMoomooCli,
    handleLoginMoomooCli,
  } = useMoomooCli();
  const [authorizingMcp, setAuthorizingMcp] = useState(false);
  const [confirmDisconnectMcp, setConfirmDisconnectMcp] = useState(false);
  const [endpointDraft, setEndpointDraft] = useState(DEFAULT_MCP_ENDPOINT);
  const [endpointError, setEndpointError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "bad" | "pending"; text: string } | null>(
    null,
  );
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPatchRef = useRef<Partial<IbSettings>>({});
  const requestSeqRef = useRef(0);
  const [hasElectron, setHasElectron] = useState(false);

  useEffect(() => {
    const available = Boolean(window.electronAPI?.ib);
    setHasElectron(available);
    if (!available) return;
    let cancelled = false;
    void (async () => {
      try {
        const fetchMoomooStatus = window.electronAPI?.ib?.getMoomooCliStatus?.() ?? null;
        const [s, authStatus, cliStatus] = await Promise.all([
          window.electronAPI!.ib.getSettings(),
          window.electronAPI!.ib.getMcpAuthStatus().catch(() => null),
          fetchMoomooStatus ? fetchMoomooStatus.catch(() => null) : Promise.resolve(null),
        ]);
        if (!cancelled) {
          setSettings(s);
          setEndpointDraft(s.mcpEndpoint ?? DEFAULT_MCP_ENDPOINT);
          setMcpAuth(authStatus);
          applyRawMoomooStatus(cliStatus);
        }
      } catch (err) {
        if (!cancelled) {
          const text = err instanceof Error ? err.message : String(err);
          setMessage({ tone: "bad", text });
        }
      }
    })();
    return () => {
      cancelled = true;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [applyRawMoomooStatus]);

  if (!hasElectron) {
    return (
      <section
        className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md px-6 py-5 text-xs text-slate-500 dark:text-slate-400"
        style={{ borderColor: "var(--shell-border)" }}
      >
        券商连接器（IBKR / Moomoo CLI）仅在 Electron 桌面端内运行与配置。
      </section>
    );
  }

  if (!settings) {
    return (
      <section
        className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md px-6 py-5 text-xs text-slate-500 dark:text-slate-400"
        style={{ borderColor: "var(--shell-border)" }}
      >
        正在加载券商连接器配置...
      </section>
    );
  }

  const flushSave = async (patch: Partial<IbSettings>, options: { runTest?: boolean } = {}) => {
    if (!hasElectron || !window.electronAPI) return;
    const seq = ++requestSeqRef.current;
    const runTest = options.runTest ?? true;
    setSaving(true);
    setTestResult(null);
    setMessage(null);
    try {
      const next = await window.electronAPI.ib.saveSettings(patch);
      if (requestSeqRef.current !== seq) return;
      setSettings(next);
      if (patch.mcpEndpoint !== undefined) {
        setEndpointDraft(next.mcpEndpoint ?? DEFAULT_MCP_ENDPOINT);
        setEndpointError(null);
      }

      const nextProvider: IbProvider = next.provider === "mcp" ? "mcp" : "gateway";
      if (nextProvider === "mcp" && !runTest) {
        const latestAuth = await window.electronAPI.ib.getMcpAuthStatus().catch(() => null);
        if (requestSeqRef.current !== seq) return;
        setMcpAuth(latestAuth);
        setTesting(false);
        setMessage({
          tone: latestAuth?.connected ? "ok" : "pending",
          text: latestAuth?.connected
            ? "已切换至 IBKR MCP 模式并检测到 OAuth 授权，可点击 Save & Test Connection 校验连通性。"
            : "已保存 MCP 模式。请点击「登录并授权 IBKR」在浏览器中完成 OAuth 授权。",
        });
        return;
      }

      setTesting(true);
      setMessage({
        tone: "pending",
        text: nextProvider === "mcp" ? "Testing IBKR MCP connection..." : "Testing connection...",
      });
      try {
        const status = await window.electronAPI.ib.getStatus();
        if (requestSeqRef.current !== seq) return;
        if (status.ok && status.connection?.connected) {
          setTestResult({
            ok: true,
            text: `Connected — account ${status.connection.accountId ?? "?"} at ${status.connection.host}:${status.connection.port}`,
          });
          setMessage(null);
        } else if (status.provider === "mcp") {
          if (status.authRequired) {
            setTestResult(null);
            setMessage({
              tone: "pending",
              text: status.error ?? "IBKR MCP 尚未授权，请点击「登录并授权 IBKR」完成登录。",
            });
          } else {
            setTestResult({
              ok: false,
              text: status.error ?? "IBKR MCP connection failed.",
            });
            setMessage(null);
          }
        } else if (status.ok) {
          setTestResult({
            ok: false,
            text: `Reached but not connected — ${status.error ?? "check Gateway/TWS"}`,
          });
          setMessage(null);
        } else {
          setTestResult({ ok: false, text: status.error ?? "Unknown error" });
          setMessage(null);
        }
        if (nextProvider === "mcp") {
          const latestAuth = await window.electronAPI.ib.getMcpAuthStatus().catch(() => null);
          if (requestSeqRef.current === seq && latestAuth) {
            setMcpAuth(latestAuth);
          }
        }
      } catch (err) {
        if (requestSeqRef.current !== seq) return;
        setTestResult({ ok: false, text: err instanceof Error ? err.message : String(err) });
        setMessage(null);
      } finally {
        if (requestSeqRef.current === seq) setTesting(false);
      }
    } catch (err) {
      if (requestSeqRef.current !== seq) return;
      const text = err instanceof Error ? err.message : String(err);
      setMessage({ tone: "bad", text });
    } finally {
      if (requestSeqRef.current === seq) setSaving(false);
    }
  };

  const saveImmediate = (patch: Partial<IbSettings>, options: { runTest?: boolean } = {}) => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    const merged = { ...pendingPatchRef.current, ...patch };
    pendingPatchRef.current = {};
    setSettings((prev) => (prev ? { ...prev, ...merged } : prev));
    return flushSave(merged, options);
  };

  const saveDebounced = (patch: Partial<IbSettings>) => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };
    setSettings((prev) => (prev ? { ...prev, ...patch } : prev));
    saveTimerRef.current = setTimeout(() => {
      const merged = pendingPatchRef.current;
      pendingPatchRef.current = {};
      void flushSave(merged, { runTest: false });
    }, 600);
  };

  const handleEndpointChange = (rawValue: string) => {
    setEndpointDraft(rawValue);
    const trimmed = rawValue.trim();
    if (!trimmed) {
      setEndpointError("Endpoint URL cannot be empty.");
      delete pendingPatchRef.current.mcpEndpoint;
      return;
    }
    if (!isValidMcpEndpoint(trimmed)) {
      setEndpointError("Must be a valid https:// URL (or http://localhost / 127.0.0.1).");
      delete pendingPatchRef.current.mcpEndpoint;
      return;
    }
    setEndpointError(null);
    saveDebounced({ mcpEndpoint: trimmed });
  };

  const handleEndpointBlur = () => {
    const trimmed = endpointDraft.trim();
    if (!trimmed) {
      setEndpointDraft(DEFAULT_MCP_ENDPOINT);
      setEndpointError(null);
      saveDebounced({ mcpEndpoint: DEFAULT_MCP_ENDPOINT });
    }
  };

  const {
    statusSupported: moomooApiSupported,
    updateSupported: moomooUpdateSupported,
    loginSupported: moomooLoginSupported,
  } = getMoomooCliSupport(hasElectron);

  const provider: IbProvider = settings.provider === "mcp" ? "mcp" : "gateway";
  const persistedEndpoint = settings.mcpEndpoint ?? DEFAULT_MCP_ENDPOINT;
  const env = settings.environment || "paper";
  const showPortWarning =
    provider === "gateway" &&
    ((env === "paper" && settings.port !== 4002) || (env === "live" && settings.port !== 4001));

  const badgeStatus = testResult
    ? testResult.ok
      ? "ok"
      : "bad"
    : provider === "mcp"
      ? mcpAuth?.connected
        ? "ok"
        : mcpAuth?.expired
          ? "bad"
          : "pending"
      : "pending";

  const badgeLabel = testResult
    ? testResult.ok
      ? "Connected"
      : "Disconnected"
    : provider === "mcp"
      ? mcpAuth?.connected
        ? "Authorized"
        : mcpAuth?.expired
          ? "Token Expired"
          : "Pending OAuth"
      : "Configured";

  return (
    <div className="space-y-6">
      {/* Section 1: IBKR Connector */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex flex-wrap items-center gap-3">
            <BrokerIcon broker="ibkr" size={20} />
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              IBKR Connector
            </span>
            <StatusBadge status={badgeStatus} label={badgeLabel} />
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {provider === "mcp"
                ? `MCP · ${persistedEndpoint}`
                : `Gateway · ${env.toUpperCase()} · ${settings.host || "127.0.0.1"}:${settings.port}`}
            </span>
          </div>
        </div>

        <div
          className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden"
          style={{ borderColor: "var(--shell-border)" }}
        >
          {/* Row 1: Connection Mode Segmented Control */}
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
                Connection Mode
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                选择免网关 OAuth MCP 或本地 IB Gateway / TWS TCP 接口
              </div>
            </div>

            <div
              role="group"
              aria-label="IBKR connection mode"
              className="inline-flex rounded-xl bg-slate-100/90 dark:bg-slate-800/70 p-1 gap-0.5"
            >
              {(
                [
                  { id: "mcp" as const, label: "IBKR Official MCP" },
                  { id: "gateway" as const, label: "IB Gateway / TWS" },
                ] as const
              ).map((mode) => {
                const active = provider === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    aria-pressed={active}
                    disabled={saving}
                    onClick={() => {
                      if (!active) {
                        void saveImmediate(
                          { provider: mode.id },
                          { runTest: mode.id === "gateway" },
                        );
                      }
                    }}
                    className={cn(
                      "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-60",
                      active
                        ? "bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-cyan-300"
                        : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100",
                    )}
                  >
                    {mode.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Row 2: Active Mode Configuration */}
          {provider === "mcp" ? (
            <div className="px-6 py-5 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-sm font-medium text-slate-800 dark:text-slate-100">
                    IBKR 官方 MCP OAuth 授权
                  </span>
                  <StatusBadge
                    status={mcpAuth?.connected ? "ok" : mcpAuth?.expired ? "bad" : "pending"}
                    label={
                      mcpAuth?.connected
                        ? `已授权 (${mcpAuth.scope || "mcp.read"})`
                        : mcpAuth?.expired
                          ? "授权已过期"
                          : "未授权"
                    }
                  />
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  在系统浏览器完成 2FA 登录，凭证经系统钥匙串 (
                  <code className="font-mono">safeStorage</code>) 加密托管。
                </p>
                {mcpAuth?.connected ? (
                  <p className="font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                    Account: {mcpAuth.maskedAccountId ?? "OAuth Linked"} · Scope: {mcpAuth.scope}
                    {mcpAuth.expiresAt
                      ? ` · Expires: ${new Date(mcpAuth.expiresAt).toLocaleString()}`
                      : ""}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!hasElectron || authorizingMcp || saving}
                  onClick={() => {
                    void (async () => {
                      if (!window.electronAPI?.ib) return;
                      setAuthorizingMcp(true);
                      setConfirmDisconnectMcp(false);
                      setTestResult(null);
                      setMessage({
                        tone: "pending",
                        text: "已在系统浏览器打开 IBKR OAuth 登录页，请在浏览器完成登录并授权（180 秒内有效）...",
                      });
                      try {
                        const res = await window.electronAPI.ib.authorizeMcp();
                        if (res.ok && res.auth) {
                          setMcpAuth(res.auth);
                          setMessage({
                            tone: "ok",
                            text: "IBKR MCP 授权成功，正在测试接口连通性...",
                          });
                          await flushSave({}, { runTest: true });
                        } else {
                          setMessage({
                            tone: "bad",
                            text: res.error || "IBKR MCP 授权失败，请重试。",
                          });
                        }
                      } catch (err) {
                        setMessage({
                          tone: "bad",
                          text: err instanceof Error ? err.message : String(err),
                        });
                      } finally {
                        setAuthorizingMcp(false);
                      }
                    })();
                  }}
                >
                  {authorizingMcp
                    ? "等待浏览器授权..."
                    : mcpAuth?.connected
                      ? "重新授权 IBKR"
                      : "登录并授权 IBKR"}
                </Button>

                {mcpAuth?.connected || mcpAuth?.expired ? (
                  confirmDisconnectMcp ? (
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="border-rose-400/60 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:border-rose-500/40 dark:text-rose-300"
                        disabled={authorizingMcp}
                        onClick={() => {
                          void (async () => {
                            if (!window.electronAPI?.ib) return;
                            try {
                              const res = await window.electronAPI.ib.disconnectMcp();
                              setMcpAuth(res.auth ?? null);
                              setTestResult(null);
                              setMessage({
                                tone: "pending",
                                text: "已解除 IBKR MCP 本地 OAuth 授权，后续刷新需重新登录授权。",
                              });
                            } catch (err) {
                              setMessage({
                                tone: "bad",
                                text: err instanceof Error ? err.message : "断开 IBKR MCP 失败",
                              });
                            } finally {
                              setConfirmDisconnectMcp(false);
                            }
                          })();
                        }}
                      >
                        确认断开
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setConfirmDisconnectMcp(false)}
                      >
                        取消
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={authorizingMcp}
                      onClick={() => setConfirmDisconnectMcp(true)}
                      className="text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-300"
                    >
                      解除授权
                    </Button>
                  )
                ) : null}
              </div>
            </div>
          ) : (
            <div className="px-6 py-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <label className="space-y-1.5 text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-300">Environment</span>
                <Select
                  value={settings.environment}
                  onChange={(e) => {
                    void saveImmediate({ environment: e.target.value as "paper" | "live" });
                  }}
                  className="h-8 text-xs"
                >
                  <option value="paper">Paper</option>
                  <option value="live">Live</option>
                </Select>
              </label>

              <label className="space-y-1.5 text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-300">Host</span>
                <Input
                  value={settings.host}
                  onChange={(e) => saveDebounced({ host: e.target.value })}
                  placeholder="127.0.0.1"
                  className="h-8 font-mono text-xs"
                />
              </label>

              <label className="space-y-1.5 text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-300">Port</span>
                <Input
                  type="number"
                  value={settings.port}
                  onChange={(e) =>
                    saveDebounced({
                      port: parseInt(e.target.value, 10) || (env === "paper" ? 4002 : 4001),
                    })
                  }
                  className="h-8 font-mono tabular-nums text-xs"
                />
                {showPortWarning ? (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400">
                    建议端口: {env === "paper" ? "4002" : "4001"}
                  </p>
                ) : null}
              </label>

              <label className="space-y-1.5 text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-300">Client ID</span>
                <Input
                  type="number"
                  value={settings.clientId}
                  onChange={(e) =>
                    saveDebounced({
                      clientId: parseInt(e.target.value, 10) || (env === "paper" ? 111 : 11),
                    })
                  }
                  className="h-8 font-mono tabular-nums text-xs"
                />
              </label>
            </div>
          )}

          {/* Row 3: Progressive Disclosure for Advanced Parameters */}
          <div className="px-6 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-200">高级连接参数</span>
                <span className="font-mono text-[11px] text-slate-400">
                  Allowlist: {settings.accountAllowlist || "All"} · Timeout: {settings.timeoutSec}s
                </span>
              </div>
              <button
                type="button"
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced((v) => !v)}
                className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
              >
                {showAdvanced ? "收起" : "展开"}
              </button>
            </div>

            {showAdvanced && (
              <div
                className="mt-3 pt-3 border-t grid grid-cols-1 gap-4 sm:grid-cols-2"
                style={{ borderColor: "var(--shell-border)" }}
              >
                {provider === "mcp" && (
                  <label className="space-y-1.5 text-xs sm:col-span-2">
                    <span className="font-medium text-slate-600 dark:text-slate-300">
                      MCP Endpoint URL
                    </span>
                    <Input
                      value={endpointDraft}
                      onChange={(e) => handleEndpointChange(e.target.value)}
                      onBlur={handleEndpointBlur}
                      placeholder={DEFAULT_MCP_ENDPOINT}
                      aria-invalid={Boolean(endpointError)}
                      className={cn("h-8 font-mono text-xs", endpointError && "border-rose-500")}
                    />
                    {endpointError ? (
                      <p className="text-[11px] text-rose-600 dark:text-rose-400">
                        {endpointError}
                      </p>
                    ) : null}
                  </label>
                )}

                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-slate-600 dark:text-slate-300">
                    Account Allowlist
                  </span>
                  <Input
                    value={settings.accountAllowlist}
                    onChange={(e) => saveDebounced({ accountAllowlist: e.target.value })}
                    placeholder="U1234567 (comma-separated)"
                    className="h-8 font-mono text-xs"
                  />
                </label>

                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-slate-600 dark:text-slate-300">
                    Timeout (seconds)
                  </span>
                  <Input
                    type="number"
                    value={settings.timeoutSec}
                    onChange={(e) =>
                      saveDebounced({
                        timeoutSec: Math.max(1, parseInt(e.target.value, 10) || 10),
                      })
                    }
                    className="h-8 font-mono tabular-nums text-xs"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Row 4: Action Footer */}
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50 dark:bg-slate-950/30">
            <div className="text-xs min-w-0">
              {testResult ? (
                <span
                  className={cn(
                    "font-mono",
                    testResult.ok
                      ? "text-emerald-700 dark:text-emerald-300"
                      : "text-amber-700 dark:text-amber-300",
                  )}
                >
                  {testResult.text}
                </span>
              ) : message ? (
                <span
                  className={cn(
                    message.tone === "ok"
                      ? "text-emerald-700 dark:text-emerald-300"
                      : message.tone === "bad"
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-slate-500 dark:text-slate-400",
                  )}
                >
                  {message.text}
                </span>
              ) : (
                <span className="text-slate-500 dark:text-slate-400">
                  非对话路径保持严格只读，下单确认统一交由 IBKR REVIEW_AND_APPROVE。
                </span>
              )}
            </div>

            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => void saveImmediate({}, { runTest: true })}
              disabled={!hasElectron || saving || testing || Boolean(endpointError)}
              className="shrink-0"
            >
              {saving || testing ? "Testing..." : "Save & Test Connection"}
            </Button>
          </div>
        </div>
      </section>

      {/* Section 2: Moomoo CLI Peer Surface */}
      <MoomooCliStatusSection
        status={moomooStatus}
        checking={moomooChecking}
        updating={moomooUpdating}
        loggingIn={moomooLoggingIn}
        checkError={moomooError}
        updateResult={moomooUpdateResult}
        supported={moomooApiSupported}
        updateSupported={moomooUpdateSupported}
        loginSupported={moomooLoginSupported}
        onRecheck={() => void refreshMoomooStatus(true)}
        onUpdate={() => void handleUpdateMoomooCli()}
        onLogin={() => void handleLoginMoomooCli()}
      />
    </div>
  );
}
