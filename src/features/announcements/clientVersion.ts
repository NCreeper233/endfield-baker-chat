import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { request } from "../../api";

export type ClientVersionState =
  | { status: "skip" }
  | { status: "checking" }
  | { status: "ok" }
  | { status: "outdated"; current: string; latest: string; revision: number };

/** Compare only the display value; a leading v is accepted on either side. */
export function normalizeClientVersion(value: string): string {
  return value.trim().replace(/^v/i, "");
}

export function isClientVersionDifferent(current: string, latest: string): boolean {
  return normalizeClientVersion(current) !== normalizeClientVersion(latest);
}

export function clientVersionNotice(current: string, latest: string): string {
  return `当前版本为${current}，最新版本为${latest}，请及时更新`;
}

/** "不再显示" is tied to one backend version-update revision, not forever. */
export function shouldShowClientUpdate(
  state: ClientVersionState,
  snoozedRevision: number,
): state is Extract<ClientVersionState, { status: "outdated" }> {
  return state.status === "outdated" && state.revision !== snoozedRevision;
}

async function readLatestVersion(
  url: string,
  signal: AbortSignal,
): Promise<{ version: string; revision: number } | null> {
  try {
    const response = await request(url, undefined, "", signal, "GET");
    const value: unknown = await response.json();
    if (!value || typeof value !== "object") return null;
    const data = value as Record<string, unknown>;
    if (
      typeof data.version !== "string" ||
      !data.version.trim() ||
      typeof data.revision !== "number" ||
      !Number.isInteger(data.revision) ||
      data.revision < 1
    )
      return null;
    return { version: data.version.trim(), revision: data.revision };
  } catch {
    return null;
  }
}

/**
 * Enter-check for Tauri Windows/Android clients only. Web sessions skip it.
 * Network/backend failure is silent: a version check must never block startup.
 */
export function useClientVersionCheck(base: string): ClientVersionState {
  const [state, setState] = useState<ClientVersionState>(() =>
    isTauri() ? { status: "checking" } : { status: "skip" },
  );
  useEffect(() => {
    if (!isTauri()) {
      setState({ status: "skip" });
      return;
    }
    const controller = new AbortController();
    let active = true;
    setState({ status: "checking" });
    if (!base || !/^https?:\/\//i.test(base)) {
      setState({ status: "skip" });
      return;
    }
    const url = base.replace(/\/+$/, "") + "/v1/client-version";
    // Slow first loads (large font assets) can queue even a tiny API request.
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    void Promise.all([
      import("@tauri-apps/api/app").then((app) => app.getVersion()),
      readLatestVersion(url, controller.signal),
    ])
      .then(([current, latest]) => {
        if (!active) return;
        if (!current || !latest) {
          setState({ status: "skip" });
          return;
        }
        setState(
          isClientVersionDifferent(current, latest.version)
            ? {
                status: "outdated",
                current: current.trim(),
                latest: latest.version,
                revision: latest.revision,
              }
            : { status: "ok" },
        );
      })
      .catch(() => {
        if (active) setState({ status: "skip" });
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [base]);
  return state;
}
