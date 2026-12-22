import { cn } from "~/lib/utils";
import { AGENT_EFFORT_OPTIONS, AGENT_MODEL_OPTIONS } from "~/utils/agent-model-config";

interface EffortMenuPopoverProps {
  modelId?: string;
  onSelectModel?: (modelId: string) => void;
  effort: AgentReasoningEffort;
  onSelectEffort: (level: AgentReasoningEffort) => void;
}

/**
 * Dropdown menu for selecting Agent model and reasoning effort level.
 */
export function EffortMenuPopover({
  modelId,
  onSelectModel,
  effort,
  onSelectEffort,
}: EffortMenuPopoverProps) {
  return (
    <div
      className="absolute bottom-full mb-2 left-0 z-50 w-64 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border shadow-xl p-1.5 animate-in fade-in duration-100 space-y-0.5"
      style={{ borderColor: "var(--shell-border)" }}
    >
      {onSelectModel ? (
        <>
          <div className="px-2.5 py-1 text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
            模型选择 (Model)
          </div>
          {AGENT_MODEL_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onSelectModel(opt.id)}
              className={cn(
                "w-full text-left px-2.5 py-1.5 rounded-xl text-xs transition-colors flex flex-col gap-0.5",
                modelId === opt.id
                  ? "bg-cyan-50/80 dark:bg-cyan-950/40 text-cyan-600 dark:text-cyan-300 font-medium"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60",
              )}
            >
              <div className="flex items-center justify-between">
                <span>{opt.label}</span>
                {modelId === opt.id && <span className="text-[10px]">✓</span>}
              </div>
              <span className="text-[10px] text-slate-400 font-normal">{opt.desc}</span>
            </button>
          ))}
          <div className="my-1 border-t border-slate-200/70 dark:border-slate-800/70" />
        </>
      ) : null}
      <div className="px-2.5 py-1 text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
        思考强度 (Reasoning Effort)
      </div>
      {AGENT_EFFORT_OPTIONS.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onSelectEffort(opt.value)}
          className={cn(
            "w-full text-left px-2.5 py-1.5 rounded-xl text-xs transition-colors flex flex-col gap-0.5",
            effort === opt.value
              ? "bg-cyan-50/80 dark:bg-cyan-950/40 text-cyan-600 dark:text-cyan-300 font-medium"
              : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60",
          )}
        >
          <div className="flex items-center justify-between">
            <span>{opt.label}</span>
            {effort === opt.value && <span className="text-[10px]">✓</span>}
          </div>
          <span className="text-[10px] text-slate-400 font-normal">{opt.desc}</span>
        </button>
      ))}
    </div>
  );
}
