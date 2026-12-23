/* eslint-disable @typescript-eslint/no-unused-vars -- type-only callback parameter names (Codacy false positives) */
"use client";

/**
 * Load/start the draft and own the current view step. `startDraft` is
 * idempotent, so React StrictMode's double-effect does not create two drafts.
 * An AbortController guards against setting state after unmount/reload.
 */
import { useCallback, useEffect, useState } from "react";
import type { WizardDraft } from "@/lib/contracts";
import { userMessage } from "@/lib/amo-wizard/errors";
import type { WizardGateway } from "@/lib/amo-wizard/gateway";
import { deriveViewStep } from "@/lib/amo-wizard/state";
import type { ViewStep, WizardLoad } from "./wizard-model";

export interface WizardLoadApi {
  load: WizardLoad;
  viewStep: ViewStep;
  setViewStep: (step: ViewStep) => void;
  setDraft: (draft: WizardDraft) => void;
  setLoadError: (message: string) => void;
  reloadDraft: () => Promise<WizardDraft | undefined>;
  retry: () => void;
}

export function useWizardLoad(gateway: WizardGateway): WizardLoadApi {
  const [load, setLoad] = useState<WizardLoad>({ status: "loading" });
  const [viewStep, setViewStep] = useState<ViewStep>(1);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ status: "loading" });
    void (async () => {
      try {
        const draft = await gateway.startDraft();
        if (controller.signal.aborted) return;
        setLoad({ status: "ready", draft });
        setViewStep(deriveViewStep(draft));
      } catch (error) {
        if (controller.signal.aborted) return;
        setLoad({ status: "error", message: userMessage(error) });
      }
    })();
    return () => {
      controller.abort();
    };
  }, [gateway, nonce]);

  const retry = useCallback(() => {
    setLoad({ status: "loading" });
    setNonce((value) => value + 1);
  }, []);

  const setDraft = useCallback((draft: WizardDraft) => {
    setLoad({ status: "ready", draft });
  }, []);

  const setLoadError = useCallback((message: string) => {
    setLoad({ status: "error", message });
  }, []);

  const reloadDraft = useCallback(async (): Promise<WizardDraft | undefined> => {
    try {
      const latest = await gateway.loadDraft();
      if (!latest) return undefined;
      setLoad({ status: "ready", draft: latest });
      setViewStep(deriveViewStep(latest));
      return latest;
    } catch (error) {
      setLoad({ status: "error", message: userMessage(error) });
      return undefined;
    }
  }, [gateway]);

  return { load, viewStep, setViewStep, setDraft, setLoadError, reloadDraft, retry };
}
