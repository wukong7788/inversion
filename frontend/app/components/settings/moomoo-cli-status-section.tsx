import { BrokerIcon } from "~/components/icons/broker-icons";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { StatusBadge } from "./status-badge";

/**
 * Maps raw Moomoo CLI status into concise UI badge tone and labels.
 */
export function getMoomooBadgeInfo(status: MoomooCliStatus | null): {
  tone: "ok" | "stale" | "bad" | "pending";
  shortLabel: string;
  headerLabel: string;
} {
  if (!status) {
    return {
      tone: "pending",
      shortLabel: "未检测",
      headerLabel: "Moomoo CLI: 未检测",
    };
  }
  if (!status.installed || status.status === "not_installed") {
    return {
      tone: "pending",
      shortLabel: "未安装",
      headerLabel: "Moomoo CLI: 未安装",
    };
  }
  if (status.status === "error") {
    return {
      tone: "bad",
      shortLabel: "检测失败",
      headerLabel: "Moomoo CLI: 检测失败",
    };
  }
  if (status.expired || status.status === "expired") {
    return {
      tone: "bad",
      shortLabel: "授权已过期",
      headerLabel: "Moomoo CLI: 已过期",
    };
  }
  if (status.loggedIn || status.status === "logged_in") {
    return {
      tone: "ok",
      shortLabel: "已登录",
      headerLabel: "Moomoo CLI: 已登录",
    };
  }
  return {
    tone: "stale",
    shortLabel: "未登录",
    headerLabel: "Moomoo CLI: 未登录",
  };
}

function formatMoomooTimestamp(value: number | string | null | undefined): string {
  if (value === null || value === undefined) return "—";
  const date = typeof value === "number" ? new Date(value * 1000) : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString();
}

interface MoomooCliStatusSectionProps {
  status: MoomooCliStatus | null;
  checking: boolean;
  updating?: boolean;
  loggingIn?: boolean;
  checkError: string | null;
  updateResult?: AgentCliUpdateResult | null;
  supported: boolean;
  updateSupported?: boolean;
  loginSupported?: boolean;
  onRecheck: () => void;
  onUpdate?: () => void;
  onLogin?: () => void;
}

/**
 * Displays local Moomoo CLI installation, login, quote permissions, and API connectivity diagnostics.
 */
export function MoomooCliStatusSection({
  status,
  checking,
  updating = false,
  loggingIn = false,
  checkError,
  updateResult = null,
  supported,
  updateSupported = false,
  loginSupported = false,
  onRecheck,
  onUpdate,
  onLogin,
}: MoomooCliStatusSectionProps) {
  const badge = getMoomooBadgeInfo(status);
  const errorText = checkError ?? status?.error ?? null;

  const metaParts: string[] = [];
  if (status?.version) metaParts.push(`v${status.version}`);
  if (status?.installed && status.quoteEnabled) {
    metaParts.push(status.tradeEnabled ? "Quote + Trade" : "只读行情");
  }
  if (status?.updateAvailable && status.latestVersion) {
    metaParts.push(`可升级至 v${status.latestVersion}`);
  }

  return (
    <section className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex flex-wrap items-center gap-3">
          <BrokerIcon broker="moomoo" size={20} />
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Moomoo CLI</span>
          <StatusBadge status={badge.tone} label={badge.shortLabel} />
          {metaParts.length > 0 && (
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {metaParts.join(" · ")}
            </span>
          )}
        </div>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          支持行情扫描、期权研究与 Moomoo 账户/订单交易（实盘需二次确认）
        </span>
      </div>

      <div
        className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden"
        style={{ borderColor: "var(--shell-border)" }}
      >
        {/* Row 1: Actions */}
        <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-600 dark:text-slate-300">
            {!supported
              ? "当前 Electron 运行时未提供 Moomoo CLI 状态接口，请重启应用后再试。"
              : status
                ? status.installed
                  ? "本地 CLI 可用，可按需校验实时行情连通性或更新版本。"
                  : "未检测到本地 moomoo CLI，安装并登录后可用于期权链与行情扫描。"
                : "正在获取 Moomoo CLI 状态..."}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {status?.installed && (status.expired || !status.loggedIn) && onLogin ? (
              <Button
                type="button"
                size="sm"
                variant="default"
                disabled={!loginSupported || loggingIn || updating || checking}
                onClick={onLogin}
              >
                {loggingIn ? "登录中..." : status.expired ? "重新登录" : "登录授权"}
              </Button>
            ) : null}
            {status?.installed && onUpdate ? (
              <Button
                type="button"
                size="sm"
                variant={status.updateAvailable ? "default" : "outline"}
                disabled={!updateSupported || updating || checking || loggingIn}
                onClick={onUpdate}
              >
                {updating
                  ? "升级中..."
                  : status.updateAvailable && status.latestVersion
                    ? `升级至 v${status.latestVersion}`
                    : "升级 CLI"}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!supported || checking || updating || loggingIn}
              onClick={onRecheck}
            >
              {checking ? "检测中..." : "重新检测"}
            </Button>
          </div>
        </div>

        {/* Row 2: 4-Column Flat Diagnostics */}
        {supported && status && (
          <div className="px-6 py-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <div className="space-y-1 min-w-0">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                安装状态
              </div>
              <div className="font-mono text-slate-800 dark:text-slate-100">
                {status.installed
                  ? `已安装${status.version ? ` (v${status.version})` : ""}`
                  : "未安装"}
              </div>
              {status.path ? (
                <div className="font-mono text-[11px] text-slate-400 truncate" title={status.path}>
                  {status.path}
                </div>
              ) : null}
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                登录与到期
              </div>
              <div className="font-mono text-slate-800 dark:text-slate-100">
                {status.loggedIn ? "已登录" : "未登录"}
                {status.expired ? " · 已过期" : ""}
                {status.clientName ? ` · ${status.clientName}` : ""}
              </div>
              {status.expiresAt !== null ? (
                <div className="font-mono text-[11px] text-slate-400">
                  Expires {formatMoomooTimestamp(status.expiresAt)}
                </div>
              ) : null}
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                行情权限
              </div>
              <div className="font-mono text-slate-800 dark:text-slate-100">
                {status.quotePermissions.length > 0
                  ? status.quotePermissions.join(", ")
                  : status.quoteEnabled
                    ? "quote:read"
                    : "无"}
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                API 连通性
              </div>
              <div
                className={cn(
                  "font-mono",
                  status.apiReachable === true
                    ? "text-emerald-700 dark:text-emerald-300"
                    : status.apiReachable === false
                      ? "text-rose-600 dark:text-rose-400"
                      : "text-slate-500 dark:text-slate-400",
                )}
              >
                {status.apiReachable === true
                  ? `连通正常${status.apiLatencyMs !== null ? ` (${status.apiLatencyMs} ms)` : ""}`
                  : status.apiReachable === false
                    ? "连通异常"
                    : "未检测"}
              </div>
              <div className="font-mono text-[11px] text-slate-400">
                Checked {formatMoomooTimestamp(status.checkedAt)}
              </div>
            </div>
          </div>
        )}

        {/* Row 3: Error / Update Feedback */}
        {(errorText || updateResult) && (
          <div className="px-6 py-3 space-y-1.5 font-mono text-[11px]">
            {errorText ? <p className="text-rose-600 dark:text-rose-400">{errorText}</p> : null}
            {updateResult ? (
              <p
                className={cn(
                  updateResult.ok
                    ? "text-emerald-700 dark:text-emerald-300"
                    : "text-rose-600 dark:text-rose-400",
                )}
              >
                {updateResult.message}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
