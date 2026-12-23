"use client";

/**
 * Load the committed project through the `DashboardDataSource` boundary and
 * expose loading / empty / error / ready states. An AbortController guards
 * against setting state after unmount or retry.
 */
import { useCallback, useEffect, useState } from "react";
import type { ApprovedProjectSnapshot } from "@/lib/contracts";
import {
  DashboardDataError,
  getDashboardSource,
  type DashboardDataSource,
} from "@/lib/amo-dashboard/data";

export type DashboardState =
  | { status: "loading" }
  | { status: "empty" }
  | { status: "error"; message: string; code: string | null }
  | { status: "ready"; project: ApprovedProjectSnapshot };

export interface DashboardProjectApi {
  state: DashboardState;
  retry: () => void;
}

export function useDashboardProject(
  userId: string,
  source?: DashboardDataSource,
): DashboardProjectApi {
  const [state, setState] = useState<DashboardState>({ status: "loading" });
  const [nonce, setNonce] = useState(0);

  const retry = useCallback(() => {
    setNonce((value) => value + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const dataSource = source ?? getDashboardSource(userId);
    setState({ status: "loading" });
    void (async () => {
      try {
        const project = await dataSource.loadProject();
        if (controller.signal.aborted) return;
        setState(project ? { status: "ready", project } : { status: "empty" });
      } catch (error) {
        if (controller.signal.aborted) return;
        const code = error instanceof DashboardDataError ? error.code : null;
        const message =
          error instanceof Error && error.message.trim() !== ""
            ? error.message
            : "The project could not be loaded. Please try again.";
        setState({ status: "error", message, code });
      }
    })();
    return () => {
      controller.abort();
    };
  }, [source, userId, nonce]);

  return { state, retry };
}
