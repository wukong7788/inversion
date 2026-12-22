import { getMoomooBadgeInfo } from "~/components/settings/moomoo-cli-status-section";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

interface ConnectorMenuPopoverProps {
  ibkrEnabled: boolean;
  ibkrAuth: IbMcpAuthStatus | null;
  endpoint: string;
  hasElectron: boolean;
  bridgeSupported?: boolean;
  saving: boolean;
  authorizing: boolean;
  errorMessage: string | null;
  mcpTools?: IbMcpToolInfo[];
  toolsLoading?: boolean;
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
  onToggleIbkr: (nextEnabled: boolean) => void;
  onAuthorizeIbkr: () => void;
  onClose: () => void;
}

export function ConnectorMenuPopover({
  ibkrEnabled,
  ibkrAuth,
  endpoint,
  hasElectron,
  bridgeSupported = true,
  saving,
  authorizing,
  errorMessage,
  mcpTools = [],
  toolsLoading = false,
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
  onToggleIbkr,
  onAuthorizeIbkr,
  onClose,
}: ConnectorMenuPopoverProps) {
  const isAuthorized = Boolean(ibkrAuth?.connected);
  const isExpired = Boolean(ibkrAuth?.expired);
  const moomooBadge = getMoomooBadgeInfo(moomooStatus);
  const moomooApiFailed = Boolean(moomooStatus?.installed && moomooStatus.apiReachable === false);
  const moomooBadgeTone = moomooApiFailed ? "bad" : moomooBadge.tone;
  const moomooBadgeLabel = moomooApiFailed ? "连通异常" : moomooBadge.shortLabel;
  const moomooErrorText = moomooError ?? moomooStatus?.error ?? null;

  const statusText = !ibkrEnabled
    ? "已关闭"
    : isAuthorized
      ? ibkrAuth?.maskedAccountId
        ? `已授权 (${ibkrAuth.maskedAccountId})`
        : "已授权"
      : isExpired
        ? "授权已过期"
        : "未授权";

  return (
    <div
      className="absolute bottom-full mb-2 left-0 z-50 w-80 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border shadow-xl overflow-hidden divide-y divide-slate-200/70 dark:divide-slate-800/70 animate-in fade-in duration-100"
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

      <div className="px-3.5 py-3 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                IBKR MCP
              </span>
              <Badge
                variant="outline"
                className={cn(
                  "text-[10px] h-4 px-1.5 font-medium",
                  !ibkrEnabled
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
              免网关 OAuth 工具（账户、行情、K 线、期权链与对话委托；下单需 IB App 批准）
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={ibkrEnabled}
            aria-label="开关 IBKR MCP 连接器"
            disabled={saving}
            onClick={() => onToggleIbkr(!ibkrEnabled)}
            className={cn(
              "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50",
              ibkrEnabled ? "bg-emerald-500 dark:bg-emerald-600" : "bg-slate-300 dark:bg-slate-700",
            )}
          >
            <span
              className={cn(
                "inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform",
                ibkrEnabled ? "translate-x-4.5" : "translate-x-1",
              )}
            />
          </button>
        </div>

        <div className="text-[10px] font-mono text-slate-400 truncate" title={endpoint}>
          {endpoint}
        </div>

        {ibkrEnabled && hasElectron && !isAuthorized && (
          <div className="pt-1.5 flex items-center justify-between gap-2 border-t border-slate-200/70 dark:border-slate-800/70">
            <span className="text-[10px] text-amber-600 dark:text-amber-400">
              {isExpired ? "授权已过期，需重新登录" : "需完成 OAuth 授权以读取持仓"}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={authorizing}
              onClick={onAuthorizeIbkr}
              className="h-6 px-2 text-[10px] rounded-lg shrink-0"
            >
              {authorizing ? "授权中..." : isExpired ? "重新授权" : "去授权"}
            </Button>
          </div>
        )}

        {ibkrEnabled && hasElectron && isAuthorized && !bridgeSupported && (
          <div className="pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70">
            <span className="text-[10px] text-amber-600 dark:text-amber-400 leading-snug block">
              当前 Electron 主进程未加载 MCP 实时桥接，请重启桌面端 (bun run electron:dev) 后生效。
            </span>
          </div>
        )}

        {ibkrEnabled && hasElectron && isAuthorized && bridgeSupported && (
          <div className="pt-1.5 space-y-1 border-t border-slate-200/70 dark:border-slate-800/70">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                {toolsLoading
                  ? "正在发现 IBKR MCP 工具..."
                  : mcpTools.length > 0
                    ? `已挂载 ${mcpTools.length} 个 MCP 工具（支持查询与授权委托）`
                    : "已就绪（对话时自动挂载 IBKR MCP 工具）"}
              </span>
              {onRefreshTools && (
                <button
                  type="button"
                  disabled={toolsLoading}
                  onClick={onRefreshTools}
                  className="text-[10px] text-cyan-600 hover:text-cyan-700 dark:text-cyan-400 dark:hover:text-cyan-300 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {toolsLoading ? "刷新中" : "刷新工具"}
                </button>
              )}
            </div>
            {mcpTools.length > 0 && (
              <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 leading-relaxed max-h-20 overflow-y-auto break-words">
                {mcpTools
                  .slice(0, 12)
                  .map((tool) => tool.name)
                  .join(" · ")}
                {mcpTools.length > 12 ? ` · +${mcpTools.length - 12}` : ""}
              </p>
            )}
          </div>
        )}

        {errorMessage && (
          <p className="text-[10px] text-rose-600 dark:text-rose-400 leading-snug">
            {errorMessage}
          </p>
        )}
      </div>

      <div className="px-3.5 py-3 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-1.5 flex-wrap">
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
              只读行情与期权研究 CLI（批量快照、IV Rank/HV、期权链与 Greeks；严禁下单）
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
