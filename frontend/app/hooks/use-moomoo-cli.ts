import { useCallback, useEffect, useRef, useState } from "react";

export function isCliUpdateResult(value: unknown): value is AgentCliUpdateResult {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  return (
    typeof result.ok === "boolean" &&
    typeof result.updated === "boolean" &&
    typeof result.upToDate === "boolean" &&
    typeof result.message === "string" &&
    (typeof result.previousVersion === "string" || result.previousVersion === null) &&
    (typeof result.currentVersion === "string" || result.currentVersion === null)
  );
}

export function isMoomooCliStatus(value: unknown): value is MoomooCliStatus {
  if (!value || typeof value !== "object") return false;
  const status = value as Record<string, unknown>;
  return (
    typeof status.installed === "boolean" &&
    typeof status.loggedIn === "boolean" &&
    typeof status.expired === "boolean" &&
    typeof status.quoteEnabled === "boolean" &&
    typeof status.tradeEnabled === "boolean" &&
    typeof status.status === "string" &&
    ["not_installed", "logged_in", "logged_out", "expired", "error"].includes(status.status) &&
    (status.apiReachable === null || typeof status.apiReachable === "boolean") &&
    [status.apiLatencyMs, status.expiresAt].every(
      (item) => item === null || (typeof item === "number" && Number.isFinite(item)),
    ) &&
    [status.path, status.version, status.clientName, status.error].every(
      (item) => item === null || typeof item === "string",
    ) &&
    (status.updateAvailable === undefined || typeof status.updateAvailable === "boolean") &&
    (status.latestVersion === undefined ||
      status.latestVersion === null ||
      typeof status.latestVersion === "string") &&
    typeof status.checkedAt === "string" &&
    Array.isArray(status.quotePermissions) &&
    status.quotePermissions.every((item: unknown) => typeof item === "string")
  );
}

export function parseMoomooLoginResult(value: unknown): { ok: boolean; message: string | null } {
  if (!value || typeof value !== "object") {
    return { ok: false, message: null };
  }
  const record = value as Record<string, unknown>;
  return {
    ok: record.ok === true,
    message: typeof record.message === "string" ? record.message : null,
  };
}

/**
 * Executes the Moomoo OAuth login IPC flow while preserving failure errors across post-login
 * status refreshes and respecting component mount state.
 */
export async function executeMoomooLoginAction(params: {
  loginFn: (() => Promise<unknown>) | undefined;
  refreshStatus: (
    checkConnectivity: boolean,
    options?: { preserveError?: boolean },
  ) => Promise<unknown>;
  isMounted: () => boolean;
  setLoggingIn: (loggingIn: boolean) => void;
  setError: (error: string | null) => void;
}): Promise<void> {
  const { loginFn, refreshStatus, isMounted, setLoggingIn, setError } = params;
  if (!loginFn) {
    if (isMounted()) {
      setError("当前 Electron 主进程尚未加载一键登录接口，请重启桌面端后再试。");
    }
    return;
  }
  if (isMounted()) {
    setLoggingIn(true);
    setError(null);
  }
  try {
    const raw: unknown = await loginFn();
    const { ok, message } = parseMoomooLoginResult(raw);
    if (!ok && isMounted()) {
      setError(message || "Moomoo CLI 登录失败，请重试。");
    }
    if (isMounted()) {
      await refreshStatus(true, { preserveError: !ok });
    }
  } catch (err) {
    if (isMounted()) {
      setError(err instanceof Error ? err.message : String(err));
    }
  } finally {
    if (isMounted()) {
      setLoggingIn(false);
    }
  }
}

export function getMoomooCliSupport(hasElectron: boolean): {
  statusSupported: boolean;
  updateSupported: boolean;
  loginSupported: boolean;
} {
  const ibApi = hasElectron && typeof window !== "undefined" ? window.electronAPI?.ib : undefined;
  return {
    statusSupported: Boolean(ibApi?.getMoomooCliStatus),
    updateSupported: Boolean(ibApi?.updateMoomooCli),
    loginSupported: Boolean(ibApi?.loginMoomooCli),
  };
}

/**
 * Shared React hook managing Moomoo CLI status checks, updates, and OAuth login
 * with runtime payload validation, single-flight guards, and unmount safety.
 */
export function useMoomooCli() {
  const [moomooStatus, setMoomooStatus] = useState<MoomooCliStatus | null>(null);
  const [moomooChecking, setMoomooChecking] = useState(false);
  const [moomooUpdating, setMoomooUpdating] = useState(false);
  const [moomooLoggingIn, setMoomooLoggingIn] = useState(false);
  const [moomooError, setMoomooError] = useState<string | null>(null);
  const [moomooUpdateResult, setMoomooUpdateResult] = useState<AgentCliUpdateResult | null>(null);

  const mountedRef = useRef(true);
  const requestInFlight = useRef(false);
  const updateInFlight = useRef(false);
  const loginInFlight = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const applyRawMoomooStatus = useCallback((raw: unknown): MoomooCliStatus | null => {
    if (!isMoomooCliStatus(raw)) return null;
    if (mountedRef.current) {
      setMoomooStatus(raw);
    }
    return raw;
  }, []);

  const refreshMoomooStatus = useCallback(
    async (
      checkConnectivity = false,
      options: { preserveError?: boolean } = {},
    ): Promise<MoomooCliStatus | null> => {
      const getStatusFn =
        typeof window !== "undefined" ? window.electronAPI?.ib?.getMoomooCliStatus : undefined;
      if (!getStatusFn || requestInFlight.current) return null;
      requestInFlight.current = true;
      if (mountedRef.current) {
        setMoomooChecking(true);
        if (!options.preserveError) {
          setMoomooError(null);
        }
      }
      try {
        const raw: unknown = await getStatusFn({ checkConnectivity });
        if (!isMoomooCliStatus(raw)) {
          throw new Error("桌面端未返回有效的 Moomoo CLI 状态。");
        }
        if (mountedRef.current) {
          setMoomooStatus(raw);
        }
        return raw;
      } catch (err) {
        if (!options.preserveError && mountedRef.current) {
          setMoomooError(err instanceof Error ? err.message : String(err));
        }
        return null;
      } finally {
        requestInFlight.current = false;
        if (mountedRef.current) {
          setMoomooChecking(false);
        }
      }
    },
    [],
  );

  const handleUpdateMoomooCli = useCallback(async () => {
    const updateFn =
      typeof window !== "undefined" ? window.electronAPI?.ib?.updateMoomooCli : undefined;
    if (!updateFn) {
      if (mountedRef.current) {
        setMoomooUpdateResult({
          ok: false,
          previousVersion: moomooStatus?.version ?? null,
          currentVersion: moomooStatus?.version ?? null,
          updated: false,
          upToDate: false,
          message: "当前 Electron 主进程尚未加载一键升级接口，请重启桌面端后再试。",
        });
      }
      return;
    }
    if (updateInFlight.current) return;
    updateInFlight.current = true;
    if (mountedRef.current) {
      setMoomooUpdating(true);
      setMoomooUpdateResult(null);
    }
    try {
      const raw: unknown = await updateFn();
      if (!isCliUpdateResult(raw)) {
        throw new Error("桌面端未返回有效的 Moomoo CLI 升级结果。");
      }
      if (mountedRef.current) {
        setMoomooUpdateResult(raw);
        await refreshMoomooStatus(true);
      }
    } catch (err) {
      if (mountedRef.current) {
        setMoomooUpdateResult({
          ok: false,
          previousVersion: moomooStatus?.version ?? null,
          currentVersion: moomooStatus?.version ?? null,
          updated: false,
          upToDate: false,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      updateInFlight.current = false;
      if (mountedRef.current) {
        setMoomooUpdating(false);
      }
    }
  }, [moomooStatus?.version, refreshMoomooStatus]);

  const handleLoginMoomooCli = useCallback(async () => {
    const loginFn =
      typeof window !== "undefined" ? window.electronAPI?.ib?.loginMoomooCli : undefined;
    if (loginFn && loginInFlight.current) return;
    if (loginFn) {
      loginInFlight.current = true;
    }
    try {
      await executeMoomooLoginAction({
        loginFn,
        refreshStatus: refreshMoomooStatus,
        isMounted: () => mountedRef.current,
        setLoggingIn: setMoomooLoggingIn,
        setError: setMoomooError,
      });
    } finally {
      loginInFlight.current = false;
    }
  }, [refreshMoomooStatus]);

  return {
    moomooStatus,
    moomooChecking,
    moomooUpdating,
    moomooLoggingIn,
    moomooError,
    moomooUpdateResult,
    applyRawMoomooStatus,
    refreshMoomooStatus,
    handleUpdateMoomooCli,
    handleLoginMoomooCli,
  };
}
