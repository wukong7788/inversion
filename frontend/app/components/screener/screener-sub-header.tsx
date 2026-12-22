import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";

export interface ScreenerSubHeaderGroup {
  name: string;
  count: number;
}

export function ScreenerSubHeader({
  groups,
  activeGroup,
  busy,
  onGroupChange,
  onAddGroup,
}: {
  groups: ScreenerSubHeaderGroup[];
  activeGroup: string;
  busy: boolean;
  onGroupChange: (group: string) => void;
  onAddGroup: (group: string) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [groupInput, setGroupInput] = useState("");

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = groupInput.trim();
    if (!trimmed) return;
    onAddGroup(trimmed);
    setGroupInput("");
    setCreating(false);
  }

  return (
    <div
      className="border-b py-2.5 shrink-0"
      style={{ borderColor: "var(--shell-border)", background: "var(--shell-header)" }}
    >
      <div className="mx-auto w-full max-w-[1440px] px-8 flex flex-wrap items-center justify-between gap-3">
        <Tabs value={activeGroup} onValueChange={onGroupChange}>
          <TabsList className="flex-wrap h-auto">
            {groups.map((g) => (
              <TabsTrigger key={g.name} value={g.name} className="gap-1.5">
                <span>{g.name}</span>
                <span className="font-mono tabular-nums text-[10px] text-slate-500 dark:text-slate-400">
                  {g.count}
                </span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        <div className="flex items-center gap-2 shrink-0">
          {creating ? (
            <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
              <Input
                value={groupInput}
                onChange={(e) => setGroupInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setCreating(false);
                    setGroupInput("");
                  }
                }}
                placeholder="分组名称..."
                aria-label="新建自定义分组名称"
                className="h-7 w-40 text-xs"
                autoFocus
                disabled={busy}
              />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={busy || !groupInput.trim()}
              >
                创建
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setCreating(false);
                  setGroupInput("");
                }}
              >
                取消
              </Button>
            </form>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setCreating(true)}
            >
              + 新建分组
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
