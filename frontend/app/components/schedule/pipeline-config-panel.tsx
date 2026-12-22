import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Select } from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { cn } from "~/lib/utils";
import {
  BASE_PIPELINE_META,
  MAX_CONCURRENCY_OPTIONS,
  WEEKDAY_LABELS,
  parseMaxConcurrency,
  sanitizeSymbolInput,
} from "./constants";
import type { WatchlistGroupSummary } from "./manual-trigger-panel";
import { SymbolPicker } from "./symbol-picker";

type FullSchedulerForm = SchedulerSettings & {
  scope: SchedulerScopeConfig;
  pipelines: SchedulerPipelinesConfig;
};

export function PipelineConfigPanel({
  form,
  groups,
  knownSymbols,
  bridgeAvailable,
  saving,
  isDirty,
  running = false,
  busy = false,
  activeRunPhase = null,
  onRunTrack,
  onChange,
  onSave,
}: {
  form: FullSchedulerForm;
  groups: WatchlistGroupSummary[];
  knownSymbols: string[];
  bridgeAvailable: boolean;
  saving: boolean;
  isDirty: boolean;
  running?: boolean;
  busy?: boolean;
  activeRunPhase?: string | null;
  onRunTrack?: (pipeline: SchedulerPipelineName) => void;
  onChange: (updater: (prev: FullSchedulerForm) => FullSchedulerForm) => void;
  onSave: () => void;
}) {
  const [expandedTracks, setExpandedTracks] = useState<Record<string, boolean>>({});
  const scope = form.scope;

  let scopeValidationError: string | null = null;
  if (scope.type === "group") {
    if (groups.length === 0) {
      scopeValidationError = "暂无可用自选分组，请先在 Screener 创建分组。";
    } else if (!groups.some((g) => g.name === scope.groupName)) {
      scopeValidationError = "所选分组不存在或已被删除，请重新选择有效分组。";
    }
  } else if (scope.type === "symbol" && !sanitizeSymbolInput(scope.symbol)) {
    scopeValidationError = "请输入有效的单个标的代码（1–12 位字母、数字、点或短横线）。";
  }

  function toggleAdvanced(trackKey: string) {
    setExpandedTracks((prev) => ({ ...prev, [trackKey]: !prev[trackKey] }));
  }

  return (
    <div className="space-y-6">
      {/* Top Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">定时调度策略</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            配置后台定时任务的默认范围与各轨道触发时间；模型与推理强度可在对应行点击「高级」调整。
          </p>
        </div>

        <div className="flex items-center gap-3">
          {isDirty && (
            <span className="inline-flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-300">
              <span className="size-1.5 rounded-full bg-amber-500" />
              <span>有未保存修改</span>
            </span>
          )}
          <Button
            type="button"
            size="sm"
            disabled={!bridgeAvailable || saving || Boolean(scopeValidationError)}
            onClick={onSave}
          >
            {saving ? "保存中..." : "保存配置"}
          </Button>
        </div>
      </div>

      {/* Surface 1: Global Rules */}
      <section className="space-y-2.5">
        <div className="px-1 text-xs font-medium text-slate-500 dark:text-slate-400">
          全局执行规则
        </div>
        <div
          className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden"
          style={{ borderColor: "var(--shell-border)" }}
        >
          {/* Row 1: Default Scope */}
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
                默认执行范围
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                后台定时任务触发时自动扫描的标的范围
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  aria-label="定时默认范围"
                  value={scope.type}
                  disabled={!bridgeAvailable || saving}
                  onChange={(e) => {
                    const nextType = e.target.value as SchedulerScopeType;
                    onChange((prev) => ({
                      ...prev,
                      scope: {
                        type: nextType,
                        groupName:
                          nextType === "group"
                            ? prev.scope.groupName || groups[0]?.name || ""
                            : prev.scope.groupName,
                        symbol:
                          nextType === "symbol"
                            ? prev.scope.symbol || knownSymbols[0] || ""
                            : prev.scope.symbol,
                      },
                    }));
                  }}
                  className="h-8 w-32 text-xs"
                >
                  <option value="starred">星标标的</option>
                  <option value="all">全部标的</option>
                  <option value="group">指定分组</option>
                  <option value="symbol">单个标的</option>
                </Select>

                {scope.type === "group" && (
                  <Select
                    aria-label="默认执行分组"
                    value={groups.some((g) => g.name === scope.groupName) ? scope.groupName : ""}
                    disabled={!bridgeAvailable || saving || groups.length === 0}
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        scope: { ...prev.scope, groupName: e.target.value },
                      }))
                    }
                    className="h-8 w-44 text-xs"
                  >
                    {groups.length === 0 ? (
                      <option value="">暂无自定义分组</option>
                    ) : (
                      <>
                        {!groups.some((g) => g.name === scope.groupName) && (
                          <option value="">请选择有效分组</option>
                        )}
                        {groups.map((g) => (
                          <option key={g.name} value={g.name}>
                            {g.name}
                          </option>
                        ))}
                      </>
                    )}
                  </Select>
                )}

                {scope.type === "symbol" && (
                  <SymbolPicker
                    ariaLabel="默认单标的"
                    value={scope.symbol}
                    knownSymbols={knownSymbols}
                    disabled={!bridgeAvailable || saving}
                    onChange={(nextSym) =>
                      onChange((prev) => ({
                        ...prev,
                        scope: { ...prev.scope, symbol: nextSym },
                      }))
                    }
                  />
                )}
              </div>
              {scopeValidationError && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400">
                  {scopeValidationError}
                </p>
              )}
            </div>
          </div>

          {/* Row 2: Max symbols per run */}
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
                单次处理上限
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                每条轨道单次运行最多处理的标的数量（1–20）
              </div>
            </div>
            <Input
              aria-label="单次上限"
              type="number"
              min={1}
              max={20}
              value={form.maxSymbolsPerRun}
              disabled={!bridgeAvailable || saving}
              onChange={(e) =>
                onChange((prev) => ({
                  ...prev,
                  maxSymbolsPerRun: Math.max(1, Math.min(20, Number(e.target.value) || 1)),
                }))
              }
              className="h-8 w-20 font-mono tabular-nums text-xs text-right"
            />
          </div>

          {/* Row 3: Max concurrency */}
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
                并行 Agent 数
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                同时运行的子 Agent 上限（1–4，默认 2；过高可能触发接口限流）
              </div>
            </div>
            <Select
              aria-label="并行 Agent 数"
              value={String(form.maxConcurrency)}
              disabled={!bridgeAvailable || saving}
              onChange={(e) => {
                const parsed = parseMaxConcurrency(e.target.value);
                if (parsed !== null) {
                  onChange((prev) => ({ ...prev, maxConcurrency: parsed }));
                }
              }}
              className="h-8 w-32 font-mono tabular-nums text-xs"
            >
              {MAX_CONCURRENCY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </div>

          {/* Row 4: Auto refresh screener */}
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
                跑完自动刷新 Screener
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                流水线结束后同步刷新最新行情与估值快照
              </div>
            </div>
            <Switch
              checked={form.autoRefreshScreener}
              disabled={!bridgeAvailable || saving}
              onCheckedChange={(checked) =>
                onChange((prev) => ({ ...prev, autoRefreshScreener: checked }))
              }
            />
          </div>
        </div>
      </section>

      {/* Surface 2: Pipeline Tracks */}
      <section className="space-y-2.5">
        <div className="px-1 text-xs font-medium text-slate-500 dark:text-slate-400">
          流水线轨道
        </div>
        <div
          className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden"
          style={{ borderColor: "var(--shell-border)" }}
        >
          {BASE_PIPELINE_META.map(({ key, title, desc }) => {
            const cfg = form.pipelines[key];
            const isNarrative = key === "narrative_pulse";
            const isExpanded = Boolean(expandedTracks[key]);

            return (
              <div key={key} className="px-6 py-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
                      {title}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">{desc}</div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Select
                      aria-label={`${title} 频率`}
                      value={cfg.scheduleType}
                      disabled={!bridgeAvailable || saving}
                      onChange={(e) =>
                        onChange((prev) => ({
                          ...prev,
                          pipelines: {
                            ...prev.pipelines,
                            [key]: {
                              ...prev.pipelines[key],
                              scheduleType: e.target.value as SchedulerScheduleType,
                            },
                          },
                        }))
                      }
                      className="h-8 w-28 text-xs"
                    >
                      <option value="weekdays">工作日</option>
                      <option value="daily">每天</option>
                      <option value="weekly">每周</option>
                    </Select>

                    {cfg.scheduleType === "weekly" && (
                      <Select
                        aria-label={`${title} 周几`}
                        value={String(cfg.weeklyDay)}
                        disabled={!bridgeAvailable || saving}
                        onChange={(e) =>
                          onChange((prev) => ({
                            ...prev,
                            pipelines: {
                              ...prev.pipelines,
                              [key]: { ...prev.pipelines[key], weeklyDay: Number(e.target.value) },
                            },
                          }))
                        }
                        className="h-8 w-24 text-xs"
                      >
                        {WEEKDAY_LABELS.map((d) => (
                          <option key={d.value} value={d.value}>
                            {d.label}
                          </option>
                        ))}
                      </Select>
                    )}

                    <Input
                      aria-label={`${title} 时间`}
                      type="time"
                      value={cfg.timeLocal}
                      disabled={!bridgeAvailable || saving}
                      onChange={(e) =>
                        onChange((prev) => ({
                          ...prev,
                          pipelines: {
                            ...prev.pipelines,
                            [key]: { ...prev.pipelines[key], timeLocal: e.target.value },
                          },
                        }))
                      }
                      className="h-8 w-26 font-mono tabular-nums text-xs"
                    />

                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => toggleAdvanced(key)}
                      className={cn(
                        "h-8 rounded-lg px-2.5 text-xs font-medium transition-colors",
                        isExpanded
                          ? "bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100"
                          : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200",
                      )}
                    >
                      {isExpanded ? "收起" : "高级"}
                    </button>

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`手动运行 ${title}`}
                      disabled={
                        !bridgeAvailable ||
                        saving ||
                        running ||
                        busy ||
                        Boolean(scopeValidationError)
                      }
                      onClick={() => onRunTrack?.(key)}
                      className="h-8 px-2.5 text-xs"
                    >
                      {running && activeRunPhase === `running_${key}` ? "运行中..." : "运行"}
                    </Button>

                    <Switch
                      aria-label={`启用 ${title}`}
                      checked={cfg.enabled}
                      disabled={!bridgeAvailable || saving}
                      onCheckedChange={(checked) =>
                        onChange((prev) => ({
                          ...prev,
                          pipelines: {
                            ...prev.pipelines,
                            [key]: { ...prev.pipelines[key], enabled: checked },
                          },
                        }))
                      }
                    />
                  </div>
                </div>

                {isExpanded && (
                  <div
                    className="mt-3 pt-3 border-t grid grid-cols-1 gap-3 sm:grid-cols-3"
                    style={{ borderColor: "var(--shell-border)" }}
                  >
                    <label className="space-y-1 text-xs">
                      <span className="text-slate-500 dark:text-slate-400">执行 CLI</span>
                      <Select
                        aria-label={`${title} CLI`}
                        value={isNarrative ? "agy" : cfg.cli}
                        disabled={!bridgeAvailable || saving || isNarrative}
                        title={
                          isNarrative
                            ? "叙事脉搏固定使用 Agy Gemini 4 Hydrogen 全网检索"
                            : undefined
                        }
                        onChange={(e) =>
                          onChange((prev) => ({
                            ...prev,
                            pipelines: {
                              ...prev.pipelines,
                              [key]: {
                                ...prev.pipelines[key],
                                cli: e.target.value as AgentCli,
                              },
                            },
                          }))
                        }
                        className="h-8 text-xs"
                      >
                        <option value="agy">agy</option>
                        <option value="codex">codex</option>
                      </Select>
                    </label>

                    <label className="space-y-1 text-xs">
                      <span className="text-slate-500 dark:text-slate-400">模型</span>
                      <Input
                        aria-label={`${title} 模型`}
                        value={cfg.model}
                        disabled={!bridgeAvailable || saving}
                        onChange={(e) =>
                          onChange((prev) => ({
                            ...prev,
                            pipelines: {
                              ...prev.pipelines,
                              [key]: { ...prev.pipelines[key], model: e.target.value },
                            },
                          }))
                        }
                        className="h-8 font-mono text-xs"
                      />
                    </label>

                    <label className="space-y-1 text-xs">
                      <span className="text-slate-500 dark:text-slate-400">推理强度</span>
                      <Select
                        aria-label={`${title} 推理强度`}
                        value={cfg.effort}
                        disabled={!bridgeAvailable || saving}
                        onChange={(e) =>
                          onChange((prev) => ({
                            ...prev,
                            pipelines: {
                              ...prev.pipelines,
                              [key]: { ...prev.pipelines[key], effort: e.target.value },
                            },
                          }))
                        }
                        className="h-8 text-xs"
                      >
                        <option value="low">low</option>
                        <option value="medium">medium</option>
                        <option value="high">high</option>
                      </Select>
                    </label>
                  </div>
                )}
              </div>
            );
          })}

          {/* Track B: Thesis Stage 0-5 */}
          <div className="px-6 py-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
                  逻辑推演草稿 · Thesis Stage 0–5
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  输出固定落盘为草稿 (draft.json)，需在「待发布草稿」或 Ticker Graph 批准后发布
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Select
                  aria-label="Thesis 触发模式"
                  value={form.pipelines.thesis_deduction.triggerMode}
                  disabled={!bridgeAvailable || saving}
                  onChange={(e) =>
                    onChange((prev) => ({
                      ...prev,
                      pipelines: {
                        ...prev.pipelines,
                        thesis_deduction: {
                          ...prev.pipelines.thesis_deduction,
                          triggerMode: e.target.value as "cascade_draft" | "manual_only",
                        },
                      },
                    }))
                  }
                  className="h-8 w-44 text-xs"
                >
                  <option value="cascade_draft">基石更新后自动草稿</option>
                  <option value="manual_only">仅亮 Stale 提示</option>
                </Select>

                <button
                  type="button"
                  aria-expanded={Boolean(expandedTracks.thesis_deduction)}
                  onClick={() => toggleAdvanced("thesis_deduction")}
                  className={cn(
                    "h-8 rounded-lg px-2.5 text-xs font-medium transition-colors",
                    expandedTracks.thesis_deduction
                      ? "bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100"
                      : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200",
                  )}
                >
                  {expandedTracks.thesis_deduction ? "收起" : "高级"}
                </button>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label="手动运行 逻辑推演草稿"
                  disabled={
                    !bridgeAvailable || saving || running || busy || Boolean(scopeValidationError)
                  }
                  onClick={() => onRunTrack?.("thesis_deduction")}
                  className="h-8 px-2.5 text-xs"
                >
                  {running && activeRunPhase === "running_thesis_deduction" ? "运行中..." : "运行"}
                </Button>

                <Switch
                  aria-label="启用 Thesis Stage 0-5 自动推演"
                  checked={form.pipelines.thesis_deduction.enabled}
                  disabled={!bridgeAvailable || saving}
                  onCheckedChange={(checked) =>
                    onChange((prev) => ({
                      ...prev,
                      pipelines: {
                        ...prev.pipelines,
                        thesis_deduction: { ...prev.pipelines.thesis_deduction, enabled: checked },
                      },
                    }))
                  }
                />
              </div>
            </div>

            {expandedTracks.thesis_deduction && (
              <div
                className="mt-3 pt-3 border-t grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
                style={{ borderColor: "var(--shell-border)" }}
              >
                <label className="space-y-1 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Builder CLI</span>
                  <Select
                    aria-label="Builder CLI"
                    value={form.pipelines.thesis_deduction.cli}
                    disabled={!bridgeAvailable || saving}
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        pipelines: {
                          ...prev.pipelines,
                          thesis_deduction: {
                            ...prev.pipelines.thesis_deduction,
                            cli: e.target.value as AgentCli,
                          },
                        },
                      }))
                    }
                    className="h-8 text-xs"
                  >
                    <option value="agy">agy</option>
                    <option value="codex">codex</option>
                  </Select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Builder 模型</span>
                  <Input
                    aria-label="Builder 模型"
                    value={form.pipelines.thesis_deduction.model}
                    disabled={!bridgeAvailable || saving}
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        pipelines: {
                          ...prev.pipelines,
                          thesis_deduction: {
                            ...prev.pipelines.thesis_deduction,
                            model: e.target.value,
                          },
                        },
                      }))
                    }
                    className="h-8 font-mono text-xs"
                  />
                </label>

                <label className="space-y-1 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Builder 推理强度</span>
                  <Select
                    aria-label="Builder 推理强度"
                    value={form.pipelines.thesis_deduction.effort}
                    disabled={!bridgeAvailable || saving}
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        pipelines: {
                          ...prev.pipelines,
                          thesis_deduction: {
                            ...prev.pipelines.thesis_deduction,
                            effort: e.target.value,
                          },
                        },
                      }))
                    }
                    className="h-8 text-xs"
                  >
                    <option value="low">low</option>
                    <option value="medium">medium</option>
                    <option value="high">high</option>
                  </Select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">红队独立模型</span>
                  <Input
                    aria-label="红队独立模型"
                    value={form.pipelines.thesis_deduction.redTeamModel}
                    disabled={!bridgeAvailable || saving}
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        pipelines: {
                          ...prev.pipelines,
                          thesis_deduction: {
                            ...prev.pipelines.thesis_deduction,
                            redTeamModel: e.target.value,
                          },
                        },
                      }))
                    }
                    className="h-8 font-mono text-xs"
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
