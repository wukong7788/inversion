import { AgentIcon } from "~/components/ui/icons";
import { AGENT_CLI_LABELS } from "~/types/agent";

interface EmptyStateProps {
  cli?: AgentCli;
  activeProject?: AgentProject | null;
  hasProjects?: boolean;
  onSelectHint?: (hint: string) => void;
  onEditProject?: (project: AgentProject) => void;
  onOpenSystemPrompt?: () => void;
}

export function EmptyState({
  cli = "agy",
  activeProject = null,
  hasProjects = false,
  onSelectHint,
  onEditProject,
  onOpenSystemPrompt,
}: EmptyStateProps) {
  const hints = [
    "对 NVDA 执行第一性原理拆解与逆向红队压力测试（omdo + Reverse-DCF）",
    "扫描 AAPL 7–14 DTE 卖方期权策略与风险预算约束",
    "对比 MSFT 与 GOOGL 近四季度 SEC 指标与云业务增速",
    "通过 IBKR MCP 诊断当前持仓风险敞口与希腊字母分布",
  ];

  const handleClick = (hint: string) => {
    if (onSelectHint) {
      onSelectHint(hint);
      return;
    }
    const textarea = document.querySelector("textarea");
    if (textarea) {
      const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      nativeInputValueSetter?.call(textarea, hint);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      textarea.focus();
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-center justify-center py-14 text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-2xl border border-cyan-500/25 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300">
        <AgentIcon size={22} />
      </div>

      {activeProject ? (
        <button
          type="button"
          onClick={() => onEditProject?.(activeProject)}
          className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs font-medium text-cyan-700 hover:bg-cyan-500/15 dark:text-cyan-300 transition-colors cursor-pointer"
          title="点击查看或修改此项目的专属提示词"
        >
          <span>当前项目：{activeProject.name}</span>
          <span className="text-[11px] opacity-75">· 系统提示词 + 项目提示词</span>
        </button>
      ) : hasProjects ? (
        <button
          type="button"
          onClick={() => onOpenSystemPrompt?.()}
          className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-slate-300/80 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-800/60 px-3 py-1 text-xs text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 transition-colors cursor-pointer"
          title="点击查看或编辑系统提示词"
        >
          <span className="size-1.5 rounded-full bg-slate-400" />
          <span>自由对话 · 仅加载系统提示词与通用工具</span>
        </button>
      ) : null}

      <h3 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
        {activeProject ? `${activeProject.name} · Agent Alpha` : "Agent Alpha 研究工作台"}
      </h3>
      <p className="mt-2 max-w-lg text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
        由本地 {AGENT_CLI_LABELS[cli]} CLI 驱动，原生接入 omdo SEC 事实源、第一性原理 ×
        逆向红队推演、期权风控契约与 IBKR MCP / Moomoo CLI 诊断链路。
      </p>

      <div className="mt-6 w-full rounded-2xl border border-slate-200/80 dark:border-slate-800/80 bg-white/75 dark:bg-slate-900/55 divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden text-left">
        {hints.map((hint) => (
          <button
            type="button"
            key={hint}
            onClick={() => handleClick(hint)}
            className="w-full flex items-center justify-between gap-3 px-5 py-3 text-xs text-slate-700 hover:bg-slate-50/90 hover:text-cyan-700 dark:text-slate-300 dark:hover:bg-slate-800/45 dark:hover:text-cyan-300 transition-colors cursor-pointer"
          >
            <span className="leading-relaxed">{hint}</span>
            <span className="text-slate-400 shrink-0">›</span>
          </button>
        ))}
      </div>
    </div>
  );
}
