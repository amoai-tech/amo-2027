/* eslint-disable @typescript-eslint/no-unused-vars -- type-only callback parameter names (Codacy false positives) */
"use client";

/** Ephemeral UI feedback for the wizard: busy action, error alert and status notice. */
import { useCallback, useState } from "react";
import type { Busy } from "./wizard-model";

export interface WizardFeedback {
  busy: Busy;
  actionError: string | null;
  notice: string | null;
  setBusy: (busy: Busy) => void;
  setActionError: (message: string | null) => void;
  setNotice: (message: string | null) => void;
  /** Clear the alert and notice before a new action. */
  clearMessages: () => void;
}

export function useWizardFeedback(): WizardFeedback {
  const [busy, setBusy] = useState<Busy>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const clearMessages = useCallback(() => {
    setActionError(null);
    setNotice(null);
  }, []);

  return { busy, actionError, notice, setBusy, setActionError, setNotice, clearMessages };
}
