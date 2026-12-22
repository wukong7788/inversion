import { useEffect, useMemo, useState } from "react";
import { Badge } from "~/components/ui/badge";
import { cn } from "~/lib/utils";
import type {
  ClaimType,
  KillSwitchView,
  LogicChainView,
  LogicColumnKind,
  LogicNodeView,
  SignalStatus,
  ThesisContractView,
} from "./types";

const COLUMNS: Array<{ key: LogicColumnKind; title: string; subtitle: string }> = [
  { key: "premise", title: "1. 原子前提", subtitle: "第一性原理物理/会计支点" },
  { key: "mechanism", title: "2. 因果机制", subtitle: "单元经济与护城河传导" },
  { key: "leading_signal", title: "3. 高频领先信号", subtitle: "财报前可观测红绿灯" },
  { key: "financial_lag", title: "4. 2–8 季财务兑现", subtitle: "Lag Effect 利润/现金流" },
  { key: "rerating", title: "5. 估值重估", subtitle: "对冲 Implied Bar 的赔率" },
];

function claimBadge(claim: ClaimType): { label: string; title: string; cls: string } {
  switch (claim) {
    case "fact":
      return {
        label: "SEC 事实",
        title: "经 SEC 申报或原始文件验证的客观事实",
        cls: "bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:text-emerald-300",
      };
    case "calculation":
      return {
        label: "模型测算",
        title: "由确定性脚本计算出的定量结果",
        cls: "bg-cyan-500/10 text-cyan-700 border-cyan-500/30 dark:text-cyan-300",
      };
    case "management_statement":
      return {
        label: "管理层陈述",
        title: "管理层电话会口头陈述或指引（MGMT），不直接等同于既成财务事实",
        cls: "bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-300",
      };
    default:
      return {
        label: "逻辑推演",
        title: "基于事实与测算的因果推理或前瞻假设",
        cls: "bg-slate-500/10 text-slate-600 border-slate-400/40 dark:text-slate-300",
      };
  }
}

function signalDot(status: SignalStatus | null): string {
  if (status === "bullish") return "bg-emerald-500";
  if (status === "warning") return "bg-amber-500";
  if (status === "bearish") return "bg-rose-500";
  return "bg-slate-400";
}

function collectDownstream(edges: LogicChainView["edges"], startId: string): Set<string> {
  const result = new Set<string>([startId]);
  const queue = [startId];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const e of edges) {
      if (e.source === curr && !result.has(e.target)) {
        result.add(e.target);
        queue.push(e.target);
      }
    }
  }
  return result;
}

function collectConnectedChain(edges: LogicChainView["edges"], startId: string): Set<string> {
  const result = new Set<string>([startId]);
  const upQueue = [startId];
  while (upQueue.length > 0) {
    const curr = upQueue.shift()!;
    for (const e of edges) {
      if (e.target === curr && !result.has(e.source)) {
        result.add(e.source);
        upQueue.push(e.source);
      }
    }
  }
  for (const nid of collectDownstream(edges, startId)) {
    result.add(nid);
  }
  return result;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function humanizeAttackText(
  raw: string,
  nodeTitleById: Map<string, string>,
): { heading: string | null; body: string } {
  let replaced = raw;
  const keys = Array.from(nodeTitleById.keys()).sort((a, b) => b.length - a.length);
  if (keys.length > 0) {
    const pattern = new RegExp(
      `(?<![A-Za-z0-9_-])(${keys.map(escapeRegExp).join("|")})(?![A-Za-z0-9_-])`,
      "g",
    );
    replaced = raw.replace(pattern, (match) => {
      const title = nodeTitleById.get(match);
      return title ? `「${title}」` : match;
    });
  }
  const m = replaced.match(/^【([^】]+)】\s*([\s\S]*)$/);
  if (m) {
    return { heading: m[1].replace(/^攻击\s*/, "").trim(), body: m[2].trim() };
  }
  return { heading: null, body: replaced };
}

export function LogicChainDag({
  thesis,
  logicChain,
  factOnlyMode,
}: {
  thesis: ThesisContractView;
  logicChain: LogicChainView | null;
  factOnlyMode: boolean;
}) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredKillSwitchId, setHoveredKillSwitchId] = useState<string | null>(null);
  const [redTeamExpanded, setRedTeamExpanded] = useState(false);
  const [expandedActionIds, setExpandedActionIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSelectedNodeId(null);
    setHoveredNodeId(null);
    setHoveredKillSwitchId(null);
    setRedTeamExpanded(false);
    setExpandedActionIds({});
  }, [thesis.symbol, thesis.fiscalPeriod, thesis.status]);

  const nodeTitleById = useMemo(
    () => new Map(logicChain?.nodes.map((n) => [n.id, n.title]) ?? []),
    [logicChain],
  );

  const activeKillSwitch: KillSwitchView | null = useMemo(
    () => thesis.killSwitches.find((ks) => ks.id === hoveredKillSwitchId) ?? null,
    [thesis.killSwitches, hoveredKillSwitchId],
  );

  const killTargetNodeId = useMemo(() => {
    if (!activeKillSwitch) return null;
    return (
      activeKillSwitch.targetNodeId ?? logicChain?.killSwitchNodeLinks[activeKillSwitch.id] ?? null
    );
  }, [activeKillSwitch, logicChain]);

  const redCascadeNodes = useMemo(() => {
    if (!logicChain || !killTargetNodeId) return new Set<string>();
    return collectDownstream(logicChain.edges, killTargetNodeId);
  }, [logicChain, killTargetNodeId]);

  const highlightedChainNodes = useMemo(() => {
    if (!logicChain || killTargetNodeId) return new Set<string>();
    const anchor = hoveredNodeId ?? selectedNodeId;
    if (!anchor) return new Set<string>();
    return collectConnectedChain(logicChain.edges, anchor);
  }, [logicChain, killTargetNodeId, hoveredNodeId, selectedNodeId]);

  const selectedNode: LogicNodeView | null = useMemo(() => {
    if (!logicChain || !selectedNodeId) return null;
    return logicChain.nodes.find((n) => n.id === selectedNodeId) ?? null;
  }, [logicChain, selectedNodeId]);

  const nodesByColumn = useMemo(() => {
    const map: Record<LogicColumnKind, LogicNodeView[]> = {
      premise: [],
      mechanism: [],
      leading_signal: [],
      financial_lag: [],
      rerating: [],
    };
    if (!logicChain) return map;
    for (const node of logicChain.nodes) {
      map[node.column].push(node);
    }
    return map;
  }, [logicChain]);

  const svgOverlay = useMemo(() => {
    if (!logicChain) return null;
    const colOrder: LogicColumnKind[] = [
      "premise",
      "mechanism",
      "leading_signal",
      "financial_lag",
      "rerating",
    ];
    const coords = new Map<string, { x: number; y: number }>();
    const totalW = 1000;
    const colW = totalW / 5;
    const totalH = 300;
    for (let cIdx = 0; cIdx < colOrder.length; cIdx += 1) {
      const colNodes = nodesByColumn[colOrder[cIdx]];
      const count = Math.max(1, colNodes.length);
      colNodes.forEach((node, rIdx) => {
        coords.set(node.id, {
          x: cIdx * colW + colW / 2,
          y: ((rIdx + 1) / (count + 1)) * totalH,
        });
      });
    }
    return { coords, totalW, totalH };
  }, [logicChain, nodesByColumn]);

  return (
    <div id="section-logic" className="scroll-mt-6 space-y-6">
      {/* Stage 2 Variant Perception 3-Column Strip */}
      {thesis.variantPerception && (
        <section
          className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-sm overflow-hidden divide-y divide-slate-200/70 dark:divide-slate-800/70"
          style={{ borderColor: "var(--shell-border)" }}
        >
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Stage 2 共识剥离与预期差闸门
            </h2>
            <Badge variant={thesis.variantPerception.status === "edge" ? "success" : "secondary"}>
              {thesis.variantPerception.status === "edge" ? "EDGE 预期差成立" : "NO_EDGE"}
            </Badge>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200/70 dark:divide-slate-800/70 text-xs">
            <div className="px-6 py-4 space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                1. 市场共识叙事 (Narrative)
              </div>
              <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                {thesis.variantPerception.consensusView}
              </p>
            </div>
            <div className="px-6 py-4 space-y-1.5">
              <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 uppercase tracking-wide">
                2. 第一性原理现实 (SEC + 原文)
              </div>
              <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                {thesis.variantPerception.firstPrinciplesReality}
              </p>
            </div>
            <div className="px-6 py-4 space-y-1.5">
              <div className="text-[11px] font-semibold text-cyan-700 dark:text-cyan-300 uppercase tracking-wide">
                3. 结构性预期差 (Mismatch)
              </div>
              <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                {thesis.variantPerception.mismatchMechanism}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Stage 4 5-Column Interactive Causal DAG */}
      {logicChain && (
        <section
          className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-sm overflow-hidden divide-y divide-slate-200/70 dark:divide-slate-800/70"
          style={{ borderColor: "var(--shell-border)" }}
        >
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Stage 4 活体因果逻辑树{" "}
              <span className="font-mono tabular-nums font-normal text-slate-500 dark:text-slate-400">
                (logic-chain/v1 · {logicChain.fiscalPeriod})
              </span>
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>点击节点查看四元证据</span>
              <span>·</span>
              <span>悬停下方 Kill-Switch 高亮断裂传导链</span>
              {factOnlyMode && <Badge variant="default">已淡化管理层陈述与推演</Badge>}
            </div>
          </div>

          <div className="px-6 py-5">
            <div className="relative overflow-x-auto pb-1">
              {svgOverlay && (
                <svg
                  viewBox={`0 0 ${svgOverlay.totalW} ${svgOverlay.totalH}`}
                  preserveAspectRatio="none"
                  className="pointer-events-none hidden lg:block absolute inset-0 w-full h-full"
                >
                  <defs>
                    <marker
                      id="dag-arrow-slate"
                      markerWidth="6"
                      markerHeight="6"
                      refX="5"
                      refY="3"
                      orient="auto"
                    >
                      <path d="M0,0 L6,3 L0,6 Z" fill="#94a3b8" />
                    </marker>
                    <marker
                      id="dag-arrow-cyan"
                      markerWidth="6"
                      markerHeight="6"
                      refX="5"
                      refY="3"
                      orient="auto"
                    >
                      <path d="M0,0 L6,3 L0,6 Z" fill="#06b6d4" />
                    </marker>
                    <marker
                      id="dag-arrow-red"
                      markerWidth="6"
                      markerHeight="6"
                      refX="5"
                      refY="3"
                      orient="auto"
                    >
                      <path d="M0,0 L6,3 L0,6 Z" fill="#f43f5e" />
                    </marker>
                  </defs>
                  {logicChain.edges.map((edge) => {
                    const p1 = svgOverlay.coords.get(edge.source);
                    const p2 = svgOverlay.coords.get(edge.target);
                    if (!p1 || !p2) return null;
                    const dx = (p2.x - p1.x) * 0.5;
                    const d = `M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}`;
                    const isRed =
                      redCascadeNodes.has(edge.source) && redCascadeNodes.has(edge.target);
                    const isChainHighlighted =
                      !isRed &&
                      highlightedChainNodes.has(edge.source) &&
                      highlightedChainNodes.has(edge.target);
                    return (
                      <path
                        key={`${edge.source}->${edge.target}`}
                        d={d}
                        fill="none"
                        stroke={isRed ? "#f43f5e" : isChainHighlighted ? "#06b6d4" : "#94a3b8"}
                        strokeOpacity={isRed || isChainHighlighted ? 0.95 : 0.22}
                        strokeWidth={isRed ? 2.75 : isChainHighlighted ? 2.25 : 1.25}
                        strokeDasharray={edge.sensitivity === "low" ? "4 3" : undefined}
                        markerEnd={
                          isRed
                            ? "url(#dag-arrow-red)"
                            : isChainHighlighted
                              ? "url(#dag-arrow-cyan)"
                              : "url(#dag-arrow-slate)"
                        }
                      />
                    );
                  })}
                </svg>
              )}

              <div className="relative z-10 grid grid-cols-1 lg:grid-cols-5 gap-4 min-w-[780px] lg:min-w-0">
                {COLUMNS.map((col) => (
                  <div key={col.key} className="space-y-2.5">
                    <div className="pb-2 border-b border-slate-200/70 dark:border-slate-800/70">
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {col.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {col.subtitle}
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      {nodesByColumn[col.key].map((node) => {
                        const cb = claimBadge(node.claimType);
                        const dimmed =
                          factOnlyMode &&
                          (node.claimType === "management_statement" ||
                            node.claimType === "inference");
                        const isRed = redCascadeNodes.has(node.id);
                        const isSel = selectedNodeId === node.id;
                        const isChain = !isRed && !isSel && highlightedChainNodes.has(node.id);

                        return (
                          <button
                            key={node.id}
                            type="button"
                            onMouseEnter={() => setHoveredNodeId(node.id)}
                            onMouseLeave={() => setHoveredNodeId(null)}
                            onClick={() => setSelectedNodeId(isSel ? null : node.id)}
                            className={cn(
                              "w-full text-left rounded-xl border p-3 transition-all bg-white/90 dark:bg-slate-950/75 space-y-1.5 cursor-pointer",
                              dimmed && "opacity-30",
                              isRed &&
                                "border-rose-500 ring-2 ring-rose-500/35 bg-rose-50/75 dark:bg-rose-950/40",
                              isSel && !isRed && "border-cyan-500 ring-2 ring-cyan-500/30",
                              isChain && "border-cyan-400/70 bg-cyan-50/40 dark:bg-cyan-950/20",
                            )}
                            style={
                              !isRed && !isSel && !isChain
                                ? { borderColor: "var(--shell-border)" }
                                : undefined
                            }
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span
                                title={cb.title}
                                className={cn(
                                  "inline-flex items-center rounded border px-1.5 py-0 text-[11px] font-mono font-medium",
                                  cb.cls,
                                )}
                              >
                                {cb.label}
                              </span>
                              {node.signalStatus && (
                                <span className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                  <span
                                    className={cn(
                                      "inline-block size-2 rounded-full",
                                      signalDot(node.signalStatus),
                                    )}
                                  />
                                  {node.cadence ?? "监控"}
                                </span>
                              )}
                            </div>
                            <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 leading-snug">
                              {node.title}
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                              {node.detail}
                            </p>
                            {node.currentReading && (
                              <div className="pt-0.5 font-mono tabular-nums text-[11px] text-slate-700 dark:text-slate-200">
                                {node.currentReading}
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Selected Node Evidence Footer (Flat Flush Band) */}
          {selectedNode && (
            <div className="px-6 py-4 bg-slate-50/60 dark:bg-slate-900/40 text-xs space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  节点证据溯源：{selectedNode.title}
                </span>
                <span className="font-mono tabular-nums text-[11px] text-slate-400 dark:text-slate-500">
                  id={selectedNode.id} · {selectedNode.claimType}
                </span>
              </div>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                {selectedNode.detail}
              </p>
              {selectedNode.evidenceIds.length > 0 ? (
                <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70 border-t border-slate-200/70 dark:border-slate-800/70">
                  {selectedNode.evidenceIds.map((evId) => {
                    const ev = logicChain.evidenceRefs.find((r) => r.id === evId);
                    if (!ev) return null;
                    return (
                      <div key={ev.id} className="py-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                          <span className="text-cyan-700 dark:text-cyan-300">
                            {ev.sourceKind} · {ev.locator}
                          </span>
                          {ev.secStatus && <Badge variant="success">SEC {ev.secStatus}</Badge>}
                        </div>
                        {ev.quote && (
                          <blockquote className="text-[11px] italic text-slate-500 dark:text-slate-400 border-l-2 border-cyan-500/60 pl-2.5">
                            “{ev.quote}”
                          </blockquote>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  该节点属于推理/前瞻判断，无直接原始财务引用（开启“仅看事实与测算”时将淡化）。
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {/* Stage 3 Isolated Red-Team Reverse Stress Test & Quantitative Kill-Switches */}
      {thesis.killSwitches.length > 0 && (
        <section
          className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-sm overflow-hidden divide-y divide-slate-200/70 dark:divide-slate-800/70"
          style={{ borderColor: "var(--shell-border)" }}
        >
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Stage 3 独立红队反推与定量证伪线 (Kill-Switches)
            </h2>
            {thesis.redTeamSummary && (
              <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                独立红队 · {thesis.redTeamSummary.model} · {thesis.redTeamSummary.horizonMonths}{" "}
                个月逆向压力测试
              </span>
            )}
          </div>

          {thesis.redTeamSummary && (
            <div className="px-6 py-4 bg-rose-50/40 dark:bg-rose-950/20 text-xs text-rose-950 dark:text-rose-100 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  {thesis.redTeamSummary.horizonMonths} 个月逆向压力情景核心摘要
                </span>
                <button
                  type="button"
                  onClick={() => setRedTeamExpanded((prev) => !prev)}
                  className="text-[11px] font-medium text-rose-700 dark:text-rose-300 hover:underline cursor-pointer"
                >
                  {redTeamExpanded
                    ? "收起推演详情"
                    : `展开完整压力推演与 ${thesis.redTeamSummary.topAttacks.length} 条攻击链`}
                </button>
              </div>
              <p
                className={cn(
                  "leading-relaxed text-slate-700 dark:text-slate-200",
                  !redTeamExpanded && "line-clamp-2",
                )}
              >
                {thesis.redTeamSummary.fatalScenario}
              </p>
              {redTeamExpanded && thesis.redTeamSummary.topAttacks.length > 0 && (
                <ul className="divide-y divide-rose-200/60 dark:divide-rose-900/40 border-t border-rose-200/60 dark:border-rose-900/40">
                  {thesis.redTeamSummary.topAttacks.map((atk, idx) => {
                    const parsed = humanizeAttackText(atk, nodeTitleById);
                    return (
                      <li key={idx} className="py-2.5 text-[11px] leading-relaxed space-y-0.5">
                        {parsed.heading && (
                          <div className="font-semibold text-rose-800 dark:text-rose-200">
                            {parsed.heading}
                          </div>
                        )}
                        <p className="text-slate-700 dark:text-slate-200">{parsed.body}</p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {/* Flat Kill-Switch Rows (Zero Box-in-Box) */}
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
            {thesis.killSwitches.map((ks) => {
              const targetNodeId =
                ks.targetNodeId ?? logicChain?.killSwitchNodeLinks[ks.id] ?? null;
              const targetNodeTitle = targetNodeId ? nodeTitleById.get(targetNodeId) : null;
              const actionOpen = Boolean(expandedActionIds[ks.id]);
              const isHovered = hoveredKillSwitchId === ks.id;
              return (
                <div
                  key={ks.id}
                  onMouseEnter={() => setHoveredKillSwitchId(ks.id)}
                  onMouseLeave={() => setHoveredKillSwitchId(null)}
                  className={cn(
                    "px-6 py-4 text-xs transition-colors space-y-2.5",
                    isHovered && "bg-rose-50/40 dark:bg-rose-950/20",
                  )}
                >
                  <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                          {ks.metric}
                        </span>
                        <Badge
                          variant={
                            ks.status === "triggered"
                              ? "danger"
                              : ks.status === "warning"
                                ? "warning"
                                : "success"
                          }
                        >
                          {ks.status === "triggered"
                            ? "已触发"
                            : ks.status === "warning"
                              ? "警戒观察"
                              : "安全"}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                        {ks.condition}
                      </p>
                      <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px]">
                        {targetNodeId ? (
                          <button
                            type="button"
                            onClick={() => setSelectedNodeId(targetNodeId)}
                            className="text-cyan-700 dark:text-cyan-300 hover:underline font-medium cursor-pointer"
                          >
                            锚定节点: {targetNodeTitle ?? targetNodeId}
                          </button>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">全局防线</span>
                        )}
                        {ks.action && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedActionIds((prev) => ({
                                ...prev,
                                [ks.id]: !prev[ks.id],
                              }))
                            }
                            className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 underline cursor-pointer"
                          >
                            {actionOpen ? "收起预案" : "查看应对预案"}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="lg:w-80 shrink-0 grid grid-cols-2 gap-4 font-mono tabular-nums text-[11px]">
                      <div className="space-y-0.5">
                        <div className="text-rose-600 dark:text-rose-400 font-medium font-sans">
                          证伪红线
                        </div>
                        <div className="text-slate-800 dark:text-slate-100 leading-snug">
                          {ks.threshold}
                        </div>
                      </div>
                      <div className="space-y-0.5">
                        <div className="text-slate-500 dark:text-slate-400 font-medium font-sans">
                          当前读数
                        </div>
                        <div className="text-slate-700 dark:text-slate-200 leading-snug">
                          {ks.currentReading || "待采集"}
                        </div>
                      </div>
                    </div>
                  </div>

                  {actionOpen && ks.action && (
                    <div className="border-l-2 border-slate-300 dark:border-slate-700 pl-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {ks.action}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
