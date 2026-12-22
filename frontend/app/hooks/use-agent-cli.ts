import { useCallback, useEffect, useRef, useState } from "react";

const CLI_STORAGE_KEY = "agent_cli";
const CODEX_MODEL_KEY = "agent_codex_model";
const CODEX_EFFORT_KEY = "agent_codex_effort";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function isCodexModel(value: unknown): value is CodexAgentModel {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.label === "string" &&
    typeof value.isDefault === "boolean" &&
    Array.isArray(value.efforts) &&
    value.efforts.every(
      (option: unknown) =>
        isRecord(option) &&
        typeof option.value === "string" &&
        typeof option.description === "string",
    ) &&
    (value.defaultEffort === null ||
      (typeof value.defaultEffort === "string" &&
        value.efforts.some((option) => option.value === value.defaultEffort)))
  );
}

function isCodexStatus(value: unknown): value is CodexAgentStatus {
  return (
    isRecord(value) &&
    typeof value.available === "boolean" &&
    (value.version === null || typeof value.version === "string") &&
    (value.error === null || typeof value.error === "string") &&
    Array.isArray(value.models) &&
    value.models.every(isCodexModel)
  );
}

export function useAgentCli(hasElectron: boolean) {
  const [cli, setCli] = useState<AgentCli>("agy");
  const [status, setStatus] = useState<CodexAgentStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [modelId, setModelId] = useState("");
  const [savedEffort, setSavedEffort] = useState("");
  const requestSeq = useRef(0);

  useEffect(() => {
    try {
      if (localStorage.getItem(CLI_STORAGE_KEY) === "codex") setCli("codex");
      setModelId(localStorage.getItem(CODEX_MODEL_KEY) ?? "");
      setSavedEffort(localStorage.getItem(CODEX_EFFORT_KEY) ?? "");
    } catch {
      // Ignore storage access errors in restricted webviews.
    }
  }, []);

  const refresh = useCallback(async (force = false) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    try {
      const payload = await window.electronAPI?.agent.getCodexStatus?.(force);
      if (!isCodexStatus(payload)) throw new Error("桌面端未返回有效的 Codex 模型目录。");
      if (seq === requestSeq.current) setStatus(payload);
    } catch (error) {
      if (seq === requestSeq.current) {
        setStatus({
          available: false,
          models: [],
          version: null,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (hasElectron && cli === "codex") void refresh();
    return () => {
      requestSeq.current += 1;
    };
  }, [cli, hasElectron, refresh]);

  const model =
    status?.models.find((item) => item.id === modelId) ??
    status?.models.find((item) => item.isDefault) ??
    status?.models[0];
  const effort = model?.efforts.length ? savedEffort || (model.defaultEffort ?? "") : "";
  const effortUnsupported = Boolean(
    effort && !model?.efforts.some((item) => item.value === effort),
  );

  return {
    cli,
    selectCli(next: AgentCli) {
      setCli(next);
      localStorage.setItem(CLI_STORAGE_KEY, next);
    },
    refresh,
    status,
    loading,
    model,
    effort,
    effortUnsupported,
    ready: Boolean(status?.available && !status.error && model && !loading),
    selectModel(next: string) {
      const selection = status?.models.find((item) => item.id === next);
      if (!selection) return;
      setModelId(next);
      localStorage.setItem(CODEX_MODEL_KEY, next);
      if (!savedEffort && effort) {
        setSavedEffort(effort);
        localStorage.setItem(CODEX_EFFORT_KEY, effort);
      }
    },
    selectEffort(next: string) {
      if (!model?.efforts.some((item) => item.value === next)) return;
      setSavedEffort(next);
      localStorage.setItem(CODEX_EFFORT_KEY, next);
    },
  };
}
