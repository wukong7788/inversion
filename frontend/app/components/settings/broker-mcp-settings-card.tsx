import { useEffect, useRef, useState } from "react";
import { BrokerIcon } from "~/components/icons/broker-icons";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { cn } from "~/lib/utils";
import { StatusBadge } from "./status-badge";

interface BrokerCardMeta {
  title: string;
  subtitle: string;
  defaultEndpoint: string;
  presets: BrokerMcpEndpointPreset[];
  safetyNotice: string;
}

const BROKER_CARD_META: Record<"longbridge" | "robinhood", BrokerCardMeta> = {
  longbridge: {
    title: "Longbridge MCP（长桥证券）",
    subtitle:
      "官方远程托管 OAuth 2.1 MCP（免配 App Key/Secret）。支持美/港/新/A 股行情、期权链、基本面、持仓与 App 确认下单。",
    defaultEndpoint: "https://mcp.longbridge.com",
    presets: [
      {
        id: "global",
        label: "国际节点 (mcp.longbridge.com)",
        endpoint: "https://mcp.longbridge.com",
      },
      { id: "cn", label: "大陆优化 (mcp.longbridge.cn)", endpoint: "https://mcp.longbridge.cn" },
    ],
    safetyNotice:
      "非交易资金操作（转账、出入金、凭证修改）保持拦截；下单由长桥风控与 App 确认兜底。",
  },
  robinhood: {
    title: "Robinhood MCP（Agentic Trading）",
    subtitle:
      "官方远程托管 OAuth 2.1 + PKCE MCP。支持美股现货、期权、Crypto 查询与下单（隔离在独立 Agentic 子账户内）。",
    defaultEndpoint: "https://agent.robinhood.com/mcp/trading",
    presets: [
      {
        id: "trading",
        label: "Agentic Trading (agent.robinhood.com)",
        endpoint: "https://agent.robinhood.com/mcp/trading",
      },
    ],
    safetyNotice:
      "使用前需先在 Robinhood Mobile App 开通并注资独立的 Agentic Trading 子账户；资金划转与主账户资产保持隔离。",
  },
};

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

export function BrokerMcpSettingsCard({ brokerId }: { brokerId: "longbridge" | "robinhood" }) {
  const meta = BROKER_CARD_META[brokerId];
  const [hasElectron, setHasElectron] = useState(false);
  const [settings, setSettings] = useState<BrokerMcpSettings | null>(null);
  const [auth, setAuth] = useState<IbMcpAuthStatus | null>(null);
  const [endpointDraft, setEndpointDraft] = useState(meta.defaultEndpoint);
  const [endpointError, setEndpointError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [toolsPreview, setToolsPreview] = useState<IbMcpToolInfo[]>([]);
  const [message, setMessage] = useState<{ tone: "ok" | "bad" | "pending"; text: string } | null>(
    null,
  );
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const reqSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const api = window.electronAPI?.brokerMcp;
    const available = Boolean(api);
    setHasElectron(available);
    if (!available || !api) {
      return () => {
        mountedRef.current = false;
      };
    }
    let cancelled = false;
    void (async () => {
      try {
        const [loadedSettings, loadedAuth] = await Promise.all([
          api.getSettings(brokerId),
          api.getAuthStatus(brokerId).catch(() => null),
        ]);
        if (cancelled) return;
        setSettings(loadedSettings);
        setEndpointDraft(loadedSettings.mcpEndpoint || meta.defaultEndpoint);
        setAuth(loadedAuth);
      } catch (err) {
        if (!cancelled) {
          setMessage({ tone: "bad", text: err instanceof Error ? err.message : String(err) });
        }
      }
    })();
    return () => {
      cancelled = true;
      mountedRef.current = false;
    };
  }, [brokerId, meta.defaultEndpoint]);

  if (!hasElectron) return null;

  if (!settings) {
    return (
      <section
        className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md px-6 py-5 text-xs text-slate-500 dark:text-slate-400"
        style={{ borderColor: "var(--shell-border)" }}
      >
        正在加载 {meta.title} 配置...
      </section>
    );
  }

  const isAuthorized = Boolean(auth?.connected);
  const isExpired = Boolean(auth?.expired);
  const isEndpointMismatch = Boolean(auth?.endpointMismatch);
  const badgeStatus = isAuthorized ? "ok" : isExpired || isEndpointMismatch ? "bad" : "pending";
  const badgeLabel = isAuthorized
    ? auth?.maskedAccountId
      ? `已授权 (${auth.maskedAccountId})`
      : "已授权"
    : isEndpointMismatch
      ? "节点已变更，需重授权"
      : isExpired
        ? "授权已过期"
        : "未授权";

  const saveAndTest = async (nextEndpointRaw: string, runTest: boolean) => {
    const api = window.electronAPI?.brokerMcp;
    if (!api) return;
    const trimmed = nextEndpointRaw.trim();
    if (!isValidMcpEndpoint(trimmed)) {
      setEndpointError("请输入合法的 HTTPS 地址（或本机回环 HTTP）。");
      return;
    }
    const seq = ++reqSeqRef.current;
    setEndpointError(null);
    setSaving(true);
    setTestResult(null);
    setMessage(null);
    try {
      const saved = await api.saveSettings(brokerId, { mcpEndpoint: trimmed });
      if (reqSeqRef.current !== seq) return;
      setSettings(saved);
      setEndpointDraft(saved.mcpEndpoint);
      const latestAuth = await api.getAuthStatus(brokerId).catch(() => null);
      if (reqSeqRef.current !== seq) return;
      setAuth(latestAuth);

      if (!runTest) {
        setMessage({
          tone: latestAuth?.connected ? "ok" : "pending",
          text: latestAuth?.connected
            ? "端点已保存。如切换了新节点，建议重新授权一次 OAuth 令牌。"
            : "端点已保存。请点击「登录并授权」完成 OAuth 连接。",
        });
        return;
      }

      setTesting(true);
      setMessage({ tone: "pending", text: `正在检测 ${meta.title} 连通性...` });
      const status = await api.testConnection(brokerId);
      if (reqSeqRef.current !== seq) return;
      if (status.ok && status.connection?.connected) {
        const toolsCount = Array.isArray(status.toolsDiscovered)
          ? status.toolsDiscovered.length
          : 0;
        setTestResult({
          ok: true,
          text: `连通正常 — ${status.connection.host}（发现 ${toolsCount} 个上游工具）`,
        });
        setMessage(null);
        const listed = await api
          .listTools(brokerId, { forceRefresh: true, allowOrders: true })
          .catch(() => null);
        if (reqSeqRef.current === seq && listed?.ok && Array.isArray(listed.tools)) {
          setToolsPreview(listed.tools);
        }
      } else if (status.authRequired) {
        setMessage({
          tone: "pending",
          text: status.error || "尚未完成 OAuth 授权，请点击下方按钮登录。",
        });
      } else {
        setTestResult({ ok: false, text: status.error || "连接校验失败" });
        setMessage(null);
      }
    } catch (err) {
      if (reqSeqRef.current === seq) {
        setMessage({ tone: "bad", text: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      if (reqSeqRef.current === seq) {
        setSaving(false);
        setTesting(false);
      }
    }
  };

  const handleAuthorize = async () => {
    const api = window.electronAPI?.brokerMcp;
    if (!api || authorizing || disconnecting) return;
    const seq = ++reqSeqRef.current;
    setAuthorizing(true);
    setMessage({ tone: "pending", text: "正在打开浏览器完成 OAuth 2.1 授权..." });
    setTestResult(null);
    try {
      if (endpointDraft.trim() !== settings.mcpEndpoint) {
        if (!isValidMcpEndpoint(endpointDraft)) {
          setEndpointError("请输入合法的 HTTPS 地址。");
          setMessage(null);
          return;
        }
        const saved = await api.saveSettings(brokerId, { mcpEndpoint: endpointDraft.trim() });
        if (!mountedRef.current || reqSeqRef.current !== seq) return;
        setSettings(saved);
      }
      const res = await api.authorize(brokerId);
      if (!mountedRef.current || reqSeqRef.current !== seq) return;
      if (res.ok && res.auth) {
        setAuth(res.auth);
        setMessage({ tone: "ok", text: "OAuth 授权成功，可点击「保存并测试连接」验证工具列表。" });
      } else {
        setMessage({ tone: "bad", text: res.error || "OAuth 授权失败，请重试。" });
      }
    } catch (err) {
      if (mountedRef.current && reqSeqRef.current === seq) {
        setMessage({ tone: "bad", text: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      if (mountedRef.current && reqSeqRef.current === seq) {
        setAuthorizing(false);
      }
    }
  };

  const handleDisconnect = async () => {
    const api = window.electronAPI?.brokerMcp;
    if (!api || disconnecting || authorizing) return;
    const seq = ++reqSeqRef.current;
    setDisconnecting(true);
    try {
      const res = await api.disconnect(brokerId);
      if (!mountedRef.current || reqSeqRef.current !== seq) return;
      setAuth(res.auth ?? null);
      setToolsPreview([]);
      setConfirmDisconnect(false);
      setTestResult(null);
      setMessage({ tone: "pending", text: "已断开连接并清除本地加密 OAuth 凭证。" });
    } catch (err) {
      if (mountedRef.current && reqSeqRef.current === seq) {
        setMessage({ tone: "bad", text: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      if (mountedRef.current && reqSeqRef.current === seq) {
        setDisconnecting(false);
      }
    }
  };

  return (
    <section
      className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md p-6 space-y-4"
      style={{ borderColor: "var(--shell-border)" }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2.5 flex-wrap">
            <BrokerIcon broker={brokerId} size={22} />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {meta.title}
            </h2>
            <StatusBadge status={badgeStatus} label={badgeLabel} />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {meta.subtitle}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            variant={isAuthorized ? "outline" : "default"}
            disabled={authorizing || saving}
            onClick={() => void handleAuthorize()}
          >
            {authorizing ? "等待浏览器授权..." : isAuthorized ? "重新授权" : "登录并授权"}
          </Button>
          {isAuthorized && !confirmDisconnect && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setConfirmDisconnect(true)}
              className="text-rose-600 hover:text-rose-700 hover:bg-rose-500/10"
            >
              断开授权
            </Button>
          )}
          {isAuthorized && confirmDisconnect && (
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disconnecting}
                onClick={() => void handleDisconnect()}
                className="border-rose-500/40 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
              >
                {disconnecting ? "清除中..." : "确认清除本地凭证"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setConfirmDisconnect(false)}
              >
                取消
              </Button>
            </div>
          )}
        </div>
      </div>

      {meta.presets.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            快捷节点：
          </span>
          {meta.presets.map((preset) => {
            const active = endpointDraft.trim() === preset.endpoint;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setEndpointDraft(preset.endpoint);
                  void saveAndTest(preset.endpoint, false);
                }}
                className={cn(
                  "rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                  active
                    ? "border-cyan-500/50 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"
                    : "border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60",
                )}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2.5 items-end">
        <div className="space-y-1">
          <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
            MCP Endpoint (Streamable HTTP)
          </label>
          <Input
            value={endpointDraft}
            onChange={(e) => {
              setEndpointDraft(e.target.value);
              setEndpointError(null);
            }}
            placeholder={meta.defaultEndpoint}
            className="font-mono text-xs"
          />
          {endpointError && <p className="text-[11px] text-rose-600">{endpointError}</p>}
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={saving || testing}
          onClick={() => void saveAndTest(endpointDraft, true)}
          className="h-9"
        >
          {testing ? "测试中..." : "保存并测试连接"}
        </Button>
      </div>

      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
        {meta.safetyNotice}
      </p>

      {message && (
        <div
          className={cn(
            "rounded-xl border px-3.5 py-2.5 text-xs",
            message.tone === "ok"
              ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300"
              : message.tone === "bad"
                ? "border-rose-500/30 bg-rose-500/5 text-rose-700 dark:text-rose-300"
                : "border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-300",
          )}
        >
          {message.text}
        </div>
      )}

      {testResult && (
        <div
          className={cn(
            "rounded-xl border px-3.5 py-2.5 text-xs",
            testResult.ok
              ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300"
              : "border-rose-500/30 bg-rose-500/5 text-rose-700 dark:text-rose-300",
          )}
        >
          {testResult.text}
        </div>
      )}

      {toolsPreview.length > 0 && (
        <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800/70 space-y-1.5">
          <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
            已放行工具预览（{toolsPreview.length} 个，含只读与下单工作流）
          </p>
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 leading-relaxed max-h-24 overflow-y-auto break-words">
            {toolsPreview.map((t) => t.name).join(" · ")}
          </p>
        </div>
      )}
    </section>
  );
}
