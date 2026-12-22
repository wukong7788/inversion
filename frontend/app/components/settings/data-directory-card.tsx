import { useEffect, useState } from "react";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { cn } from "~/lib/utils";
import type { DataDirectoryHealth } from "~/utils/paths.server";
import { StatusBadge } from "./status-badge";

interface DataDirectoryCardProps {
  initialHealth: DataDirectoryHealth;
}

export function DataDirectoryCard({ initialHealth }: DataDirectoryCardProps) {
  const [hasElectron, setHasElectron] = useState(false);
  const [info, setInfo] = useState<{
    currentDataDir: string;
    defaultDataDir: string;
    isCustom: boolean;
    writable: boolean;
    exists: boolean;
    stats: {
      exists: boolean;
      isEmpty: boolean;
      earnings: boolean;
      research: boolean;
      logs: boolean;
      starred: boolean;
    };
  } | null>(null);

  const [inputDir, setInputDir] = useState(initialHealth.dataDir);
  const [initializeStructure, setInitializeStructure] = useState(true);
  const [saving, setSaving] = useState(false);
  const [relaunching, setRelaunching] = useState(false);
  const [restartRequired, setRestartRequired] = useState(false);
  const [validation, setValidation] = useState<{
    valid: boolean;
    exists: boolean;
    writable: boolean;
    error?: string;
  }>({
    valid: true,
    exists: initialHealth.exists,
    writable: initialHealth.writable,
  });
  const [stats, setStats] = useState<{
    exists: boolean;
    isEmpty: boolean;
    earnings: boolean;
    research: boolean;
    logs: boolean;
    starred: boolean;
  }>({
    exists: initialHealth.exists,
    isEmpty: false,
    earnings: initialHealth.earnings,
    research: initialHealth.research,
    logs: initialHealth.logs,
    starred: initialHealth.starred,
  });
  const [message, setMessage] = useState<{ tone: "ok" | "bad" | "pending"; text: string } | null>(
    null,
  );

  useEffect(() => {
    const available = Boolean(window.electronAPI?.dataDir);
    setHasElectron(available);
    if (!available || !window.electronAPI?.dataDir) return;
    let cancelled = false;
    void (async () => {
      try {
        const next = await window.electronAPI!.dataDir.getInfo();
        if (!cancelled && next) {
          setInfo(next);
          setInputDir(next.currentDataDir);
          setValidation({
            valid: true,
            exists: next.exists,
            writable: next.writable,
          });
          setStats(next.stats);
        }
      } catch (err) {
        if (!cancelled) {
          setMessage({
            tone: "bad",
            text: err instanceof Error ? err.message : String(err),
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSelectFolder = async () => {
    if (!window.electronAPI?.dataDir) return;
    try {
      const res = await window.electronAPI.dataDir.selectFolder();
      if (!res.canceled && res.path) {
        setInputDir(res.path);
        if (res.validation) setValidation(res.validation);
        if (res.stats) setStats(res.stats);
        setMessage(null);
      }
    } catch (err) {
      setMessage({ tone: "bad", text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleValidatePath = async (dirPath: string) => {
    if (!window.electronAPI?.dataDir || !dirPath.trim()) return;
    try {
      const res = await window.electronAPI.dataDir.validate(dirPath.trim());
      setValidation(res.validation);
      setStats(res.stats);
      if (!res.validation.writable && res.validation.error) {
        setMessage({ tone: "bad", text: res.validation.error });
      } else {
        setMessage(null);
      }
    } catch (err) {
      setMessage({ tone: "bad", text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleReset = async () => {
    if (!window.electronAPI?.dataDir || saving) return;
    const def = info?.defaultDataDir || initialHealth.dataDir;
    setInputDir(def);
    await handleValidatePath(def);
  };

  const handleSave = async () => {
    if (!window.electronAPI?.dataDir || saving) return;
    setSaving(true);
    setMessage({ tone: "pending", text: "Updating research workspace directory..." });
    try {
      const res = await window.electronAPI.dataDir.save({
        customDataDir: inputDir,
        initializeStructure,
      });
      if (res.success) {
        setRestartRequired(true);
        setMessage({
          tone: "ok",
          text: `Research workspace set to "${res.currentDataDir}". Restart application for full effect.`,
        });
        const next = await window.electronAPI.dataDir.getInfo();
        setInfo(next);
        setStats(next.stats);
      }
    } catch (err) {
      setMessage({ tone: "bad", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleRelaunch = async () => {
    if (!window.electronAPI?.relaunchApp || relaunching) return;
    setRelaunching(true);
    try {
      await window.electronAPI.relaunchApp();
    } catch (err) {
      setRelaunching(false);
      setMessage({ tone: "bad", text: err instanceof Error ? err.message : String(err) });
    }
  };

  const isCustom = info?.isCustom ?? false;
  const isDefault = info ? inputDir === info.defaultDataDir : true;
  const isCurrent = info ? inputDir === info.currentDataDir : true;

  const healthItems = [
    {
      label: "Research Graph",
      active: stats.research,
      okText: "Ready",
      emptyText: "Uninitialized",
    },
    {
      label: "Earnings & Evidence",
      active: stats.earnings,
      okText: "Available",
      emptyText: "Empty",
    },
    { label: "Starred Tickers", active: stats.starred, okText: "Active", emptyText: "None" },
    { label: "Logs", active: stats.logs, okText: "Active", emptyText: "Empty" },
  ] as const;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Research Workspace Directory
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            本地投研图谱、财报证据与星标数据存放根目录
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
            {isCustom ? "Custom" : "Default"}
          </span>
          <StatusBadge
            status={validation.writable ? "ok" : "bad"}
            label={validation.writable ? "Writable" : "Read-Only"}
          />
        </div>
      </div>

      <section
        className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden"
        style={{ borderColor: "var(--shell-border)" }}
      >
        {/* Row 1: Path Input / Browser Notice */}
        <div className="px-6 py-5 space-y-3">
          {!hasElectron ? (
            <div className="space-y-1.5 text-xs text-slate-500 dark:text-slate-400">
              <div className="font-mono text-slate-800 dark:text-slate-200 break-all">
                {initialHealth.dataDir}
              </div>
              <p>
                In browser mode, the workspace directory is controlled by{" "}
                <code className="font-mono">INVERSION_DATA_DIR</code>.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Input
                  aria-label="Research Workspace Path"
                  value={inputDir}
                  onChange={(e) => {
                    setInputDir(e.target.value);
                    setMessage(null);
                  }}
                  onBlur={(e) => {
                    void handleValidatePath(e.target.value);
                  }}
                  placeholder="/path/to/inversion/data"
                  className="font-mono text-xs flex-1 h-8"
                />

                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      void handleSelectFolder();
                    }}
                    className="text-xs"
                  >
                    Browse...
                  </Button>

                  {!isDefault && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        void handleReset();
                      }}
                      className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                    >
                      Reset Default
                    </Button>
                  )}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <Checkbox
                  checked={initializeStructure}
                  onChange={(e) => setInitializeStructure(e.target.checked)}
                />
                <span>Auto-initialize earnings &amp; research graph directories if missing</span>
              </label>

              {validation.error && (
                <p className="text-xs text-rose-600 dark:text-rose-400">{validation.error}</p>
              )}
            </>
          )}
        </div>

        {/* Row 2: Flat 4-column Health Strip (no nested boxes) */}
        <div className="px-6 py-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {healthItems.map((item) => (
            <div key={item.label} className="space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {item.label}
              </div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-800 dark:text-slate-200">
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    item.active ? "bg-emerald-500" : "bg-amber-500",
                  )}
                />
                <span>{item.active ? item.okText : item.emptyText}</span>
              </div>
            </div>
          ))}
        </div>

        {/* Row 3: Restart strip */}
        {restartRequired && (
          <div className="px-6 py-3.5 bg-amber-50/75 dark:bg-amber-950/30 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-amber-800 dark:text-amber-200">
            <span>
              Workspace directory updated. Restart application to mount the new directory.
            </span>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                void handleRelaunch();
              }}
              disabled={relaunching}
              className="shrink-0 bg-amber-600 text-white hover:bg-amber-500"
            >
              {relaunching ? "Restarting..." : "Restart Application Now"}
            </Button>
          </div>
        )}

        {/* Row 4: Electron Action Footer */}
        {hasElectron && (
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50 dark:bg-slate-950/30">
            <div className="text-xs">
              {message && !restartRequired ? (
                <span
                  className={cn(
                    message.tone === "ok"
                      ? "text-emerald-600 dark:text-emerald-400"
                      : message.tone === "bad"
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-slate-500 dark:text-slate-400",
                  )}
                >
                  {message.text}
                </span>
              ) : (
                <span className="text-slate-500 dark:text-slate-400">
                  当前路径：
                  <span className="font-mono">{info?.currentDataDir ?? initialHealth.dataDir}</span>
                </span>
              )}
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                void handleSave();
              }}
              disabled={saving || !validation.writable || (isCurrent && !restartRequired)}
            >
              {saving ? "Saving..." : "Save Directory"}
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
