import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { Route } from "./+types/skills";
import { Sidebar } from "~/components/sidebar";
import { SkillMarkdownModal } from "~/components/skills/skill-markdown-modal";
import { SkillRow } from "~/components/skills/skill-row";
import { Button, buttonVariants } from "~/components/ui/button";
import { SearchIcon, SkillsIcon } from "~/components/ui/icons";
import { Input } from "~/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { cn } from "~/lib/utils";
import {
  getSkillsList,
  toggleSkillStatus,
  type SkillCategory,
  type SkillItem,
} from "~/utils/skills.server";

export function meta(_args: Route.MetaArgs) {
  return [
    { title: "Inversion - Playbooks & Skills" },
    {
      name: "description",
      content: "First-Principles x Inversion playbooks and modular research skills",
    },
  ];
}

export async function loader(_args: Route.LoaderArgs) {
  const skills = await getSkillsList();
  return { skills };
}

export async function action({ request }: Route.ActionArgs) {
  if (request.method.toUpperCase() !== "POST") {
    return Response.json({ success: false, error: "Method Not Allowed" }, { status: 405 });
  }
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return Response.json({ success: false, error: "Forbidden" }, { status: 403 });
  }
  const formData = await request.formData();
  const rawSkillId = formData.get("skillId");
  const skillId = typeof rawSkillId === "string" ? rawSkillId.trim() : "";
  const enabled = formData.get("enabled") === "true";

  if (!skillId) {
    return { success: false, error: "缺少 skillId 参数" };
  }

  return toggleSkillStatus(skillId, enabled);
}

type CategoryFilter = "all" | Exclude<SkillCategory, "dev">;

const CATEGORIES: ReadonlyArray<{ id: CategoryFilter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "research", label: "投研分析" },
  { id: "quant", label: "量化策略" },
  { id: "broker", label: "券商连接" },
];

function resolveSkillCategory(raw: string | null): CategoryFilter {
  if (raw === "research" || raw === "quant" || raw === "broker") {
    return raw;
  }
  return "all";
}

export default function SkillsPage({ loaderData }: Route.ComponentProps) {
  const { skills } = loaderData;
  const [searchParams, setSearchParams] = useSearchParams();

  const selectedCategory = resolveSkillCategory(searchParams.get("category"));
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [modalSkill, setModalSkill] = useState<SkillItem | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleCategoryChange = useCallback(
    (nextCategory: string) => {
      const resolved = resolveSkillCategory(nextCategory);
      const next = new URLSearchParams(searchParams);
      if (resolved === "all") {
        next.delete("category");
      } else {
        next.set("category", resolved);
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      all: skills.length,
      research: 0,
      quant: 0,
      broker: 0,
    };
    for (const item of skills) {
      if (item.category === "research" || item.category === "quant" || item.category === "broker") {
        counts[item.category] += 1;
      }
    }
    return counts;
  }, [skills]);

  const filteredSkills = useMemo(() => {
    const trimmed = searchQuery.toLowerCase().trim();
    return skills.filter((item) => {
      if (selectedCategory !== "all" && item.category !== selectedCategory) {
        return false;
      }
      if (!trimmed) return true;
      return (
        item.name.toLowerCase().includes(trimmed) ||
        item.title.toLowerCase().includes(trimmed) ||
        item.description.toLowerCase().includes(trimmed) ||
        item.tags.some((t) => t.toLowerCase().includes(trimmed)) ||
        item.details.purpose.toLowerCase().includes(trimmed)
      );
    });
  }, [skills, selectedCategory, searchQuery]);

  const activeCount = useMemo(() => skills.filter((s) => s.enabled).length, [skills]);

  const allVisibleExpanded =
    filteredSkills.length > 0 && filteredSkills.every((item) => expandedIds.has(item.id));

  const handleToggleExpand = useCallback((skillId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(skillId)) {
        next.delete(skillId);
      } else {
        next.add(skillId);
      }
      return next;
    });
  }, []);

  const handleToggleExpandAll = useCallback(() => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleExpanded) {
        for (const item of filteredSkills) {
          next.delete(item.id);
        }
      } else {
        for (const item of filteredSkills) {
          next.add(item.id);
        }
      }
      return next;
    });
  }, [allVisibleExpanded, filteredSkills]);

  const handleResetFilters = useCallback(() => {
    setSearchQuery("");
    if (selectedCategory !== "all") {
      handleCategoryChange("all");
    }
  }, [handleCategoryChange, selectedCategory]);

  const handleCloseModal = useCallback(() => {
    setModalSkill(null);
  }, []);

  const activeCategoryLabel =
    CATEGORIES.find((cat) => cat.id === selectedCategory)?.label ?? "全部";

  const hasActiveFilter = selectedCategory !== "all" || searchQuery.trim().length > 0;

  return (
    <div className="app-shell">
      <Sidebar />
      <main className="app-main">
        <header className="app-header">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-600 dark:bg-cyan-500/20 dark:text-cyan-300 border border-cyan-500/30">
              <SkillsIcon size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                  Playbooks &amp; Skills
                </h1>
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <span
                    className={cn(
                      "size-1.5 rounded-full",
                      activeCount > 0 ? "bg-emerald-500" : "bg-slate-400",
                    )}
                    aria-hidden="true"
                  />
                  <span>
                    <span className="font-mono tabular-nums">
                      {activeCount} / {skills.length}
                    </span>{" "}
                    已启用
                  </span>
                </span>
              </div>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                Agent Alpha 运行时研究方法论与技能目录
              </p>
            </div>
          </div>

          <Link to="/" className={cn(buttonVariants({ size: "sm", variant: "outline" }), "px-3")}>
            <span>←</span>
            <span>Agent Alpha</span>
          </Link>
        </header>

        <div
          className="border-b py-2.5 shrink-0"
          style={{ borderColor: "var(--shell-border)", background: "var(--shell-header)" }}
        >
          <div className="mx-auto w-full max-w-5xl px-8 flex flex-wrap items-center justify-between gap-3">
            <Tabs value={selectedCategory} onValueChange={handleCategoryChange}>
              <TabsList>
                {CATEGORIES.map((cat) => (
                  <TabsTrigger key={cat.id} value={cat.id} className="gap-1.5">
                    <span>{cat.label}</span>
                    <span className="font-mono tabular-nums text-[11px] opacity-70">
                      {categoryCounts[cat.id]}
                    </span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>

            <div className="relative w-full sm:w-64">
              <SearchIcon
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 select-none pointer-events-none"
              />
              <Input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索名称、用途或标签..."
                className="h-8.5 pl-8 pr-7 text-xs rounded-xl bg-white/60 dark:bg-slate-900/60 border-slate-200/80 dark:border-slate-800/80"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="清空搜索"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto scrollbar-thin">
          <div className="mx-auto w-full max-w-5xl px-8 py-7 space-y-6">
            {actionError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
                <span>{actionError}</span>
                <button
                  type="button"
                  onClick={() => setActionError(null)}
                  className="text-rose-600/70 hover:text-rose-900 dark:text-rose-300/70 dark:hover:text-rose-100"
                >
                  关闭
                </button>
              </div>
            )}

            <section
              className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden"
              style={{ borderColor: "var(--shell-border)" }}
            >
              <div className="px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-baseline gap-2.5">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {activeCategoryLabel}
                  </h2>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    启用项由 Agent Alpha 自动加载，停用项将被忽略
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                    共 {filteredSkills.length} 项
                  </span>
                  {filteredSkills.length > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={handleToggleExpandAll}
                      className="h-7 px-2 text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                    >
                      {allVisibleExpanded ? "全部收起" : "全部展开"}
                    </Button>
                  )}
                </div>
              </div>

              {filteredSkills.length === 0 ? (
                <div className="px-6 py-14 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                    没有找到匹配的技能
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    请尝试调整搜索词或切换分类筛选。
                  </p>
                  {hasActiveFilter && (
                    <div className="pt-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={handleResetFilters}
                        className="h-7 px-3 text-xs text-cyan-700 hover:text-cyan-900 dark:text-cyan-300 dark:hover:text-cyan-100"
                      >
                        重置筛选
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                filteredSkills.map((skill) => (
                  <SkillRow
                    key={skill.id}
                    skill={skill}
                    expanded={expandedIds.has(skill.id)}
                    showCategoryLabel={selectedCategory === "all"}
                    onToggleExpand={() => handleToggleExpand(skill.id)}
                    onOpenMarkdown={setModalSkill}
                    onActionError={setActionError}
                  />
                ))
              )}
            </section>
          </div>
        </div>

        <SkillMarkdownModal skill={modalSkill} onClose={handleCloseModal} />
      </main>
    </div>
  );
}
