import { BrokerIcon } from "~/components/icons/broker-icons";
import { getMoomooBadgeInfo } from "~/components/settings/moomoo-cli-status-section";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

interface RemoteBrokerDescriptor {
  id: AgentConnectorId;
  brokerId: BrokerMcpId;
  label: string;
  defaultEndpoint: string;
  description: string;
  toolsLabel: string;
}

const REMOTE_BROKER_DESCRIPTORS: RemoteBrokerDescriptor[] = [
  {
    id: "ibkrMcp",
    brokerId: "ibkr",
    label: "IBKR MCP",
    defaultEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
    description: "免网关 OAuth 工具（账户、行情、K 线、期权链与对话委托；下单需 IB App 批准）",
    toolsLabel: "支持查询与授权委托",
  },
  {
    id: "longbridgeMcp",
    brokerId: "longbridge",
    label: "Longbridge MCP",
    defaultEndpoint: "https://mcp.longbridge.com",
    description: "长桥官方远程 OAuth MCP（美/港/新/A 股行情、期权链、持仓与 App 确认下单）",
    toolsLabel: "支持查询与下单",
  },
  {
    id: "robinhoodMcp",
    brokerId: "robinhood",
    label: "Robinhood MCP",
    defaultEndpoint: "https://agent.robinhood.com/mcp/trading",
    description: "Robinhood Agentic Trading OAuth MCP（独立子账户、行情、持仓与 App 审批下单）",
    toolsLabel: "支持查询与下单",
  },
];

interface ConnectorMenuPopoverProps {
  ibkrEnabled: boolean;
  ibkrAuth: IbMcpAuthStatus | null;
  endpoint: string;
  enabledConnectors?: Record<AgentConnectorId, boolean>;
  connectorsState?: AgentConnectorsState | null;
  hasElectron: boolean;
  bridgeSupported?: boolean;
  brokerBridgeSupported?: boolean;
  saving: boolean;
  authorizing: boolean;
  authorizingId?: AgentConnectorId | null;
  authorizingByConnector?: Partial<Record<AgentConnectorId, boolean>>;
  errorMessage: string | null;
  mcpTools?: IbMcpToolInfo[];
  toolsLoading?: boolean;
  connectorTools?: Partial<Record<AgentConnectorId, IbMcpToolInfo[]>>;
  connectorToolsLoading?: Partial<Record<AgentConnectorId, boolean>>;
  moomooStatus?: MoomooCliStatus | null;
  moomooChecking?: boolean;
  moomooUpdating?: boolean;
  moomooLoggingIn?: boolean;
  moomooError?: string | null;
  moomooUpdateResult?: AgentCliUpdateResult | null;
  moomooSupported?: boolean;
  moomooUpdateSupported?: boolean;
  moomooLoginSupported?: boolean;
  onRefreshMoomoo?: () => void;
  onUpdateMoomoo?: () => void;
  onLoginMoomoo?: () => void;
  onRefreshTools?: () => void;
  onRefreshConnectorTools?: (connectorId: AgentConnectorId) => void;
  onToggleIbkr: (nextEnabled: boolean) => void;
  onAuthorizeIbkr: () => void;
  onToggleConnector?: (connectorId: AgentConnectorId, nextEnabled: boolean) => void;
  onAuthorizeConnector?: (connectorId: AgentConnectorId) => void;
  onClose: () => void;
}

export function ConnectorMenuPopover({
  ibkrEnabled,
  ibkrAuth,
  endpoint,
  enabledConnectors,
  connectorsState,
  hasElectron,
  bridgeSupported = true,
  brokerBridgeSupported,
  saving,
  authorizing,
  authorizingId = null,
  authorizingByConnector,
  errorMessage,
  mcpTools = [],
  toolsLoading = false,
  connectorTools,
  connectorToolsLoading,
  moomooStatus = null,
  moomooChecking = false,
  moomooUpdating = false,
  moomooLoggingIn = false,
  moomooError = null,
  moomooUpdateResult = null,
  moomooSupported = false,
  moomooUpdateSupported = false,
  moomooLoginSupported = false,
  onRefreshMoomoo,
  onUpdateMoomoo,
  onLoginMoomoo,
  onRefreshTools,
  onRefreshConnectorTools,
  onToggleIbkr,
  onAuthorizeIbkr,
  onToggleConnector,
  onAuthorizeConnector,
  onClose,
}: ConnectorMenuPopoverProps) {
  const moomooBadge = getMoomooBadgeInfo(moomooStatus);
  const moomooApiFailed = Boolean(moomooStatus?.installed && moomooStatus.apiReachable === false);
  const moomooBadgeTone = moomooApiFailed ? "bad" : moomooBadge.tone;
  const moomooBadgeLabel = moomooApiFailed ? "连通异常" : moomooBadge.shortLabel;
  const moomooErrorText = moomooError ?? moomooStatus?.error ?? null;

  return (
    <div
      className="absolute bottom-full mb-2 left-0 z-50 w-84 max-h-[75vh] overflow-y-auto rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border shadow-xl divide-y divide-slate-200/70 dark:divide-slate-800/70 animate-in fade-in duration-100"
      style={{ borderColor: "var(--shell-border)" }}
    >
      <div className="flex items-center justify-between px-3.5 py-2.5">
        <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
          连接器 (Connectors)
        </span>
        <button
          type="button"
          onClick={onClose}
          className="text-[11px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 px-1 cursor-pointer"
          aria-label="关闭连接器菜单"
        >
          ✕
        </button>
      </div>

      {REMOTE_BROKER_DESCRIPTORS.map((desc) => {
        const info = connectorsState?.[desc.id];
        const enabled =
          desc.id === "ibkrMcp"
            ? (enabledConnectors?.ibkrMcp ?? ibkrEnabled)
            : Boolean(enabledConnectors?.[desc.id]);
        const auth = desc.id === "ibkrMcp" ? (info?.auth ?? ibkrAuth) : (info?.auth ?? null);
        const activeEndpoint =
          desc.id === "ibkrMcp"
            ? (info?.endpoint ?? endpoint)
            : (info?.endpoint ?? desc.defaultEndpoint);
        const isAuthorized = Boolean(auth?.connected);
        const isExpired = Boolean(auth?.expired);
        const isEndpointMismatch = Boolean(auth?.endpointMismatch);
        const isBrokerBridgeSupported =
          desc.id === "ibkrMcp" ? bridgeSupported : (brokerBridgeSupported ?? bridgeSupported);
        const isAuthorizingThis =
          Boolean(authorizingByConnector?.[desc.id]) ||
          authorizingId === desc.id ||
          (desc.id === "ibkrMcp" && authorizing);
        const tools =
          desc.id === "ibkrMcp"
            ? (connectorTools?.ibkrMcp ?? mcpTools)
            : (connectorTools?.[desc.id] ?? []);
        const isToolsLoading =
          desc.id === "ibkrMcp"
            ? (connectorToolsLoading?.ibkrMcp ?? toolsLoading)
            : Boolean(connectorToolsLoading?.[desc.id]);
        const statusText = !enabled
          ? "已关闭"
          : isAuthorized
            ? auth?.maskedAccountId
              ? `已授权 (${auth.maskedAccountId})`
              : "已授权"
            : isEndpointMismatch
              ? "节点已变更"
              : isExpired
                ? "授权已过期"
                : "未授权";

        const handleToggle = () => {
          if (onToggleConnector) {
            onToggleConnector(desc.id, !enabled);
          } else if (desc.id === "ibkrMcp") {
            onToggleIbkr(!enabled);
          }
        };

        const handleAuthorize = () => {
          if (onAuthorizeConnector) {
            onAuthorizeConnector(desc.id);
          } else if (desc.id === "ibkrMcp") {
            onAuthorizeIbkr();
          }
        };

        const handleRefresh = () => {
          if (onRefreshConnectorTools) {
            onRefreshConnectorTools(desc.id);
          } else if (desc.id === "ibkrMcp" && onRefreshTools) {
            onRefreshTools();
          }
        };

        return (
          <div key={desc.id} className="px-3.5 py-3 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <BrokerIcon broker={desc.brokerId} size={16} />
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {desc.label}
                  </span>
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-[10px] h-4 px-1.5 font-medium",
                      !enabled
                        ? "border-slate-300/80 text-slate-500 dark:border-slate-700 dark:text-slate-400"
                        : isAuthorized
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                    )}
                  >
                    {statusText}
                  </Badge>
                </div>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {desc.description}
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                aria-label={`开关 ${desc.label} 连接器`}
                disabled={saving}
                onClick={handleToggle}
                className={cn(
                  "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50",
                  enabled ? "bg-emerald-500 dark:bg-emerald-600" : "bg-slate-300 dark:bg-slate-700",
                )}
              >
                <span
                  className={cn(
                    "inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform",
                    enabled ? "translate-x-4.5" : "translate-x-1",
                  )}
                />
              </button>
            </div>

            <div className="text-[10px] font-mono text-slate-400 truncate" title={activeEndpoint}>
              {activeEndpoint}
            </div>

            {enabled && hasElectron && !isAuthorized && (
              <div className="pt-1.5 flex items-center justify-between gap-2 border-t border-slate-200/70 dark:border-slate-800/70">
                <span className="text-[10px] text-amber-600 dark:text-amber-400">
                  {isEndpointMismatch
                    ? "节点已变更，需重新授权"
                    : isExpired
                      ? "授权已过期，需重新登录"
                      : "需完成 OAuth 授权以启用工具"}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isAuthorizingThis}
                  onClick={handleAuthorize}
                  className="h-6 px-2 text-[10px] rounded-lg shrink-0"
                >
                  {isAuthorizingThis
                    ? "授权中..."
                    : isExpired || isEndpointMismatch
                      ? "重新授权"
                      : "去授权"}
                </Button>
              </div>
            )}

            {enabled && hasElectron && isAuthorized && !isBrokerBridgeSupported && (
              <div className="pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70">
                <span className="text-[10px] text-amber-600 dark:text-amber-400 leading-snug block">
                  当前 Electron 主进程未加载 MCP 实时桥接，请重启桌面端 (bun run electron:dev)
                  后生效。
                </span>
              </div>
            )}

            {enabled && hasElectron && isAuthorized && isBrokerBridgeSupported && (
              <div className="pt-1.5 space-y-1 border-t border-slate-200/70 dark:border-slate-800/70">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                    {isToolsLoading
                      ? `正在发现 ${desc.label} 工具...`
                      : tools.length > 0
                        ? `已挂载 ${tools.length} 个 MCP 工具（${desc.toolsLabel}）`
                        : `已就绪（对话时自动挂载 ${desc.label} 工具）`}
                  </span>
                  {(onRefreshConnectorTools || (desc.id === "ibkrMcp" && onRefreshTools)) && (
                    <button
                      type="button"
                      disabled={isToolsLoading}
                      onClick={handleRefresh}
                      className="text-[10px] text-cyan-600 hover:text-cyan-700 dark:text-cyan-400 dark:hover:text-cyan-300 disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      {isToolsLoading ? "刷新中" : "刷新工具"}
                    </button>
                  )}
                </div>
                {tools.length > 0 && (
                  <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 leading-relaxed max-h-20 overflow-y-auto break-words">
                    {tools
                      .slice(0, 12)
                      .map((tool) => tool.name)
                      .join(" · ")}
                    {tools.length > 12 ? ` · +${tools.length - 12}` : ""}
                  </p>
                )}
              </div>
            )}
          </div>
        );
      })}

      {errorMessage && (
        <div className="px-3.5 py-2">
          <p className="text-[10px] text-rose-600 dark:text-rose-400 leading-snug">
            {errorMessage}
          </p>
        </div>
      )}

      <div className="px-3.5 py-3 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <BrokerIcon broker="moomoo" size={16} />
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Moomoo CLI
              </span>
              <Badge
                variant="outline"
                className={cn(
                  "text-[10px] h-4 px-1.5 font-medium",
                  moomooBadgeTone === "ok"
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : moomooBadgeTone === "bad"
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                      : moomooBadgeTone === "stale"
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                        : "border-slate-300/80 text-slate-500 dark:border-slate-700 dark:text-slate-400",
                )}
              >
                {moomooBadgeLabel}
              </Badge>
              {moomooStatus?.version ? (
                <span className="text-[10px] font-mono tabular-nums text-slate-400">
                  v{moomooStatus.version}
                </span>
              ) : null}
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed">
              行情、期权研究与交易 CLI（批量快照、期权链、账户与实时/模拟下单）
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 pt-0.5">
            {hasElectron && moomooStatus?.installed && onUpdateMoomoo ? (
              <button
                type="button"
                disabled={
                  moomooUpdating || moomooChecking || moomooLoggingIn || !moomooUpdateSupported
                }
                onClick={onUpdateMoomoo}
                title={
                  !moomooUpdateSupported
                    ? "请重启桌面端后启用一键升级"
                    : moomooStatus.updateAvailable && moomooStatus.latestVersion
                      ? `升级至 v${moomooStatus.latestVersion}`
                      : "检查并升级 Moomoo CLI"
                }
                className={cn(
                  "rounded-md border px-1.5 py-0.5 text-[10px] font-medium disabled:opacity-50 cursor-pointer shrink-0 transition-colors",
                  moomooStatus.updateAvailable
                    ? "border-cyan-500/40 bg-cyan-500/10 text-cyan-700 hover:bg-cyan-500/20 dark:text-cyan-300"
                    : "border-slate-300/80 bg-white/60 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300 dark:hover:bg-slate-800",
                )}
              >
                {moomooUpdating
                  ? "升级中..."
                  : moomooStatus.updateAvailable && moomooStatus.latestVersion
                    ? `升级 v${moomooStatus.latestVersion}`
                    : "升级"}
              </button>
            ) : null}
            {hasElectron && moomooSupported && onRefreshMoomoo ? (
              <button
                type="button"
                disabled={moomooChecking || moomooUpdating || moomooLoggingIn}
                onClick={onRefreshMoomoo}
                className="text-[10px] text-cyan-600 hover:text-cyan-700 dark:text-cyan-400 dark:hover:text-cyan-300 disabled:opacity-50 cursor-pointer shrink-0"
              >
                {moomooChecking ? "检测中..." : "重新检测"}
              </button>
            ) : null}
          </div>
        </div>

        {!hasElectron ? (
          <p className="text-[10px] text-slate-400">仅桌面端支持检测本地 Moomoo CLI 状态。</p>
        ) : !moomooSupported ? (
          <p className="text-[10px] text-amber-600 dark:text-amber-400 leading-snug">
            当前 Electron 主进程未提供 Moomoo CLI 状态接口，请重启桌面端后生效。
          </p>
        ) : moomooStatus ? (
          <div className="pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70 space-y-1">
            {!moomooStatus.installed ? (
              <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                未检测到 <code className="font-mono">moomoo</code>{" "}
                CLI，安装并登录后可用于高速批量扫链。
              </p>
            ) : moomooStatus.expired || !moomooStatus.loggedIn ? (
              <div className="flex items-center justify-between gap-2">
                <span
                  className={cn(
                    "text-[10px] leading-snug",
                    moomooStatus.expired
                      ? "text-rose-600 dark:text-rose-400"
                      : "text-amber-600 dark:text-amber-400",
                  )}
                >
                  {moomooStatus.expired
                    ? "登录凭证已过期或失效，需重新授权"
                    : "尚未登录，需完成浏览器 OAuth 授权"}
                </span>
                {onLoginMoomoo ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={moomooLoggingIn || moomooUpdating || !moomooLoginSupported}
                    onClick={onLoginMoomoo}
                    title={
                      !moomooLoginSupported
                        ? "请重启桌面端后启用一键登录"
                        : "打开浏览器完成 Moomoo OAuth 登录"
                    }
                    className="h-6 px-2 text-[10px] rounded-lg shrink-0"
                  >
                    {moomooLoggingIn ? "登录中..." : moomooStatus.expired ? "重新登录" : "去登录"}
                  </Button>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
                <span
                  className={cn(
                    "font-mono tabular-nums",
                    moomooStatus.apiReachable === true
                      ? "text-emerald-700 dark:text-emerald-300"
                      : moomooStatus.apiReachable === false
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-slate-500 dark:text-slate-400",
                  )}
                >
                  {moomooStatus.apiReachable === true
                    ? `API 连通正常${moomooStatus.apiLatencyMs !== null ? ` (${moomooStatus.apiLatencyMs} ms)` : ""}`
                    : moomooStatus.apiReachable === false
                      ? "API 连通异常"
                      : "登录有效 · 点击「重新检测」校验 API 连通"}
                </span>
                <span className="text-[9px] font-mono text-slate-500 dark:text-slate-400">
                  {moomooStatus.quotePermissions.length > 0
                    ? moomooStatus.quotePermissions.join(", ")
                    : moomooStatus.quoteEnabled
                      ? "quote:read"
                      : "只读行情未开通"}
                </span>
              </div>
            )}
            {moomooError ||
            (moomooStatus.loggedIn && !moomooStatus.expired && moomooStatus.error) ? (
              <p className="text-[10px] text-rose-600 dark:text-rose-400 leading-snug">
                {moomooError ?? moomooStatus.error}
              </p>
            ) : null}
            {moomooUpdateResult ? (
              <p
                className={cn(
                  "text-[10px] leading-snug",
                  moomooUpdateResult.ok
                    ? "text-emerald-700 dark:text-emerald-300"
                    : "text-rose-600 dark:text-rose-400",
                )}
              >
                {moomooUpdateResult.message}
              </p>
            ) : null}
          </div>
        ) : moomooErrorText ? (
          <p className="text-[10px] text-rose-600 dark:text-rose-400">{moomooErrorText}</p>
        ) : (
          <p className="text-[10px] text-slate-400">
            {moomooChecking
              ? "正在检测 Moomoo CLI 与 API 连通性..."
              : "正在读取 Moomoo CLI 状态..."}
          </p>
        )}
      </div>
    </div>
  );
}
