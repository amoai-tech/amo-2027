"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  emptyStrategyWorkspaceState,
  type StrategyWorkspaceState,
} from "@/lib/contracts";
import type { StepAnswerInput } from "@/lib/amo-wizard/state";
import type { WizardGateway } from "@/lib/amo-wizard/gateway";

export interface WizardAiApi {
  workspace: StrategyWorkspaceState;
  available: boolean;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  sync(input: StepAnswerInput): Promise<void>;
}

/**
 * Load and synchronize the durable AI strategy workspace for the wizard.
 * Gateway AI methods are optional: offline-only/mock gateways simply have no
 * assistant workspace and the wizard remains fully functional.
 */
export function useWizardAiWorkspace(gateway: WizardGateway): WizardAiApi {
  const available = Boolean(gateway.loadAiWorkspace);
  const [workspace, setWorkspace] = useState<StrategyWorkspaceState>(() =>
    emptyStrategyWorkspaceState(),
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const operation = useRef(0);

  const refresh = useCallback(async (): Promise<void> => {
    if (!gateway.loadAiWorkspace) {
      setWorkspace(emptyStrategyWorkspaceState());
      setError(null);
      setLoading(false);
      return;
    }
    const currentOp = ++operation.current;
    setLoading(true);
    try {
      const next = await gateway.loadAiWorkspace();
      if (currentOp !== operation.current) return;
      setWorkspace(next ?? emptyStrategyWorkspaceState());
      setError(null);
    } catch {
      if (currentOp !== operation.current) return;
      setError("AI suggestions could not be loaded. Manual editing still works.");
    } finally {
      if (currentOp === operation.current) setLoading(false);
    }
  }, [gateway]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const sync = useCallback(
    async (input: StepAnswerInput): Promise<void> => {
      if (!gateway.syncAiWorkspaceStep) return;
      const currentOp = ++operation.current;
      setLoading(true);
      try {
        const next = await gateway.syncAiWorkspaceStep(input);
        if (currentOp !== operation.current) return;
        if (next) setWorkspace(next);
        setError(null);
      } catch {
        if (currentOp !== operation.current) return;
        setError("AI suggestions could not be synchronized; they may be stale.");
      } finally {
        if (currentOp === operation.current) setLoading(false);
      }
    },
    [gateway],
  );

  return { workspace, available, loading, error, refresh, sync };
}
