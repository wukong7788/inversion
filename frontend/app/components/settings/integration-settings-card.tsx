import { useEffect, useState } from "react";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Select } from "~/components/ui/select";
import { cn } from "~/lib/utils";
import { StatusBadge } from "./status-badge";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function parseIntegrationSettingsPublic(value: unknown): IntegrationSettingsPublic {
  if (!isRecord(value)) {
    throw new Error("Electron returned invalid integration settings.");
  }
  const omdo = value.omdo;
  const ai = value.ai;
  if (
    !isRecord(omdo) ||
    typeof omdo.baseUrl !== "string" ||
    typeof omdo.apiKeySet !== "boolean" ||
    typeof omdo.apiKeyPreview !== "string" ||
    !isRecord(ai) ||
    typeof ai.provider !== "string" ||
    !isRecord(ai.profiles) ||
    (value.updatedAt !== null && typeof value.updatedAt !== "string")
  ) {
    throw new Error("Electron returned invalid integration settings.");
  }
  for (const profile of Object.values(ai.profiles)) {
    if (
      !isRecord(profile) ||
      typeof profile.label !== "string" ||
      typeof profile.baseUrl !== "string" ||
      typeof profile.model !== "string" ||
      typeof profile.apiKeySet !== "boolean" ||
      typeof profile.apiKeyPreview !== "string" ||
      typeof profile.apiKeyRequired !== "boolean"
    ) {
      throw new Error("Electron returned invalid integration settings.");
    }
  }
  if (!isRecord(ai.profiles[ai.provider])) {
    throw new Error("Electron returned an unknown AI provider profile.");
  }
  return value as IntegrationSettingsPublic;
}

export function ClearSecretCheckbox({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <label className="mt-2 inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 cursor-pointer">
      <Checkbox checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function IntegrationSettingsCard() {
  const [hasElectron, setHasElectron] = useState(false);
  const [settings, setSettings] = useState<IntegrationSettingsPublic | null>(null);
  const [omdoBaseUrl, setOmdoBaseUrl] = useState("https://omdo.dev");
  const [omdoApiKey, setOmdoApiKey] = useState("");
  const [clearOmdoApiKey, setClearOmdoApiKey] = useState(false);

  const [aiProvider, setAiProvider] = useState("deepseek");
  const [aiBaseUrl, setAiBaseUrl] = useState("");
  const [aiModel, setAiModel] = useState("");
  const [aiApiKey, setAiApiKey] = useState("");
  const [clearAiApiKey, setClearAiApiKey] = useState(false);

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "bad" | "pending"; text: string } | null>(
    null,
  );

  const applySettings = (loaded: IntegrationSettingsPublic) => {
    const profile = loaded.ai.profiles[loaded.ai.provider];
    setSettings(loaded);
    setOmdoBaseUrl(loaded.omdo.baseUrl);
    setOmdoApiKey("");
    setClearOmdoApiKey(false);
    setAiProvider(loaded.ai.provider);
    setAiBaseUrl(profile.baseUrl);
    setAiModel(profile.model);
    setAiApiKey("");
    setClearAiApiKey(false);
  };

  useEffect(() => {
    const available = Boolean(window.electronAPI?.getIntegrationSettings);
    setHasElectron(available);
    if (!available || !window.electronAPI?.getIntegrationSettings) return;
    let cancelled = false;
    void (async () => {
      try {
        const raw = await window.electronAPI!.getIntegrationSettings();
        if (!cancelled) applySettings(parseIntegrationSettingsPublic(raw));
      } catch (err) {
        if (!cancelled) {
          setMessage({ tone: "bad", text: err instanceof Error ? err.message : String(err) });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleProviderChange = (provider: string) => {
    setAiProvider(provider);
    const profile = settings?.ai.profiles[provider];
    if (profile) {
      setAiBaseUrl(profile.baseUrl);
      setAiModel(profile.model);
      setAiApiKey("");
      setClearAiApiKey(false);
    }
  };

  const handleSave = async () => {
    if (!window.electronAPI?.saveIntegrationSettings || saving) return;
    setSaving(true);
    setMessage({ tone: "pending", text: "Saving encrypted credentials..." });
    try {
      const raw = await window.electronAPI.saveIntegrationSettings({
        omdo: {
          baseUrl: omdoBaseUrl.trim() || "https://omdo.dev",
          ...(omdoApiKey.trim() ? { apiKey: omdoApiKey.trim() } : {}),
          ...(clearOmdoApiKey ? { clearApiKey: true } : {}),
        },
        ai: {
          provider: aiProvider,
          baseUrl: aiBaseUrl.trim(),
          model: aiModel.trim(),
          ...(aiApiKey.trim() ? { apiKey: aiApiKey.trim() } : {}),
          ...(clearAiApiKey ? { clearApiKey: true } : {}),
        },
      });
      applySettings(parseIntegrationSettingsPublic(raw));
      setMessage({ tone: "ok", text: "Encrypted integration settings saved." });
    } catch (err) {
      setMessage({ tone: "bad", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const currentProfile = settings?.ai.profiles[aiProvider];

  return (
    <div className="space-y-6">
      {/* Top header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            omdo &amp; AI Credentials
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            通过 Electron <code className="font-mono">safeStorage</code> 以{" "}
            <code className="font-mono">0600</code> 权限加密存储于本地{" "}
            <code className="font-mono">userData</code>，永不写入 Git。
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          onClick={() => {
            void handleSave();
          }}
          disabled={!hasElectron || saving}
        >
          {saving ? "Saving..." : "Save Credentials"}
        </Button>
      </div>

      {message && (
        <div
          className={cn(
            "rounded-xl border px-4 py-2.5 text-xs",
            message.tone === "ok"
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : message.tone === "bad"
                ? "border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                : "border-slate-300/60 bg-slate-500/5 text-slate-600 dark:border-slate-700 dark:text-slate-300",
          )}
        >
          {message.text}
        </div>
      )}

      {!hasElectron ? (
        <section
          className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md px-6 py-5 text-xs text-slate-500 dark:text-slate-400"
          style={{ borderColor: "var(--shell-border)" }}
        >
          In browser SSR mode, configure <code className="font-mono">OMDO_API_KEY</code> and{" "}
          <code className="font-mono">OMDO_API_BASE_URL</code> via environment variables. Encrypted
          credential management requires the Electron desktop app.
        </section>
      ) : (
        <>
          {/* Surface 1: omdo Data Platform */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                omdo Data Platform
              </span>
              <StatusBadge
                status={settings?.omdo.apiKeySet ? "ok" : "stale"}
                label={settings?.omdo.apiKeySet ? "omdo Key Set" : "omdo Key Unset"}
              />
            </div>

            <div
              className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden"
              style={{ borderColor: "var(--shell-border)" }}
            >
              <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
                    Base URL
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    SEC 财报与估值数据源端点
                  </div>
                </div>
                <Input
                  aria-label="omdo Base URL"
                  value={omdoBaseUrl}
                  onChange={(e) => setOmdoBaseUrl(e.target.value)}
                  placeholder="https://omdo.dev"
                  className="h-8 w-full sm:w-80 font-mono text-xs"
                />
              </div>

              <div className="px-6 py-4 flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-100">
                    <span>OMDO_API_KEY</span>
                    {settings?.omdo.apiKeySet && (
                      <span className="font-mono text-xs text-emerald-600 dark:text-emerald-400">
                        ({settings.omdo.apiKeyPreview})
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    用于认证 SEC 财报、8-K/13F 与估值接口
                  </div>
                </div>
                <div className="w-full sm:w-80">
                  <Input
                    aria-label="OMDO_API_KEY"
                    type="password"
                    value={omdoApiKey}
                    onChange={(e) => setOmdoApiKey(e.target.value)}
                    placeholder={
                      settings?.omdo.apiKeySet
                        ? "Leave blank to keep existing"
                        : "Enter OMDO_API_KEY"
                    }
                    className="h-8 font-mono text-xs"
                  />
                  {settings?.omdo.apiKeySet && (
                    <ClearSecretCheckbox
                      checked={clearOmdoApiKey}
                      onChange={setClearOmdoApiKey}
                      label="Clear stored omdo API key"
                    />
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Surface 2: AI Provider Profile */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                AI Provider Profile
              </span>
              {currentProfile && (
                <StatusBadge
                  status={currentProfile.apiKeySet ? "ok" : "stale"}
                  label={
                    currentProfile.apiKeySet ? `${currentProfile.label} Set` : currentProfile.label
                  }
                />
              )}
            </div>

            <div
              className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden"
              style={{ borderColor: "var(--shell-border)" }}
            >
              <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
                    Provider
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    选择默认推理服务提供商配置档
                  </div>
                </div>
                <Select
                  aria-label="AI Provider"
                  value={aiProvider}
                  onChange={(e) => handleProviderChange(e.target.value)}
                  className="h-8 w-full sm:w-80 text-xs"
                >
                  {Object.entries(settings?.ai.profiles || {}).map(([key, profile]) => (
                    <option key={key} value={key}>
                      {profile.label}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="px-6 py-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Model</span>
                  <Input
                    value={aiModel}
                    onChange={(e) => setAiModel(e.target.value)}
                    className="h-8 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Base URL</span>
                  <Input
                    value={aiBaseUrl}
                    onChange={(e) => setAiBaseUrl(e.target.value)}
                    className="h-8 font-mono text-xs"
                  />
                </label>
              </div>

              <div className="px-6 py-4 flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-100">
                    <span>API Key</span>
                    {currentProfile?.apiKeySet && (
                      <span className="font-mono text-xs text-emerald-600 dark:text-emerald-400">
                        ({currentProfile.apiKeyPreview})
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    仅用于对应 Provider 的模型调用
                  </div>
                </div>
                <div className="w-full sm:w-80">
                  <Input
                    aria-label="Provider API Key"
                    type="password"
                    value={aiApiKey}
                    onChange={(e) => setAiApiKey(e.target.value)}
                    placeholder={
                      currentProfile?.apiKeySet ? "Leave blank to keep existing" : "Enter API Key"
                    }
                    className="h-8 font-mono text-xs"
                  />
                  {currentProfile?.apiKeySet && (
                    <ClearSecretCheckbox
                      checked={clearAiApiKey}
                      onChange={setClearAiApiKey}
                      label="Clear stored provider API key"
                    />
                  )}
                </div>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
