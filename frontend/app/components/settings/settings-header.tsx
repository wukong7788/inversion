import { Link } from "react-router";
import { buttonVariants } from "~/components/ui/button";
import { SettingsIcon } from "~/components/ui/icons";
import { cn } from "~/lib/utils";

export function SettingsHeader() {
  return (
    <header className="app-header">
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex size-9 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-600 dark:bg-cyan-500/20 dark:text-cyan-300 border border-cyan-500/30">
          <SettingsIcon size={18} />
        </div>
        <div className="min-w-0">
          <h1 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Settings
          </h1>
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">
            外观、加密凭证、本地工作区与券商连接器
          </p>
        </div>
      </div>

      <Link to="/" className={cn(buttonVariants({ size: "sm", variant: "outline" }), "px-3")}>
        <span>←</span>
        <span>Agent Alpha</span>
      </Link>
    </header>
  );
}
