"use client";

/** Full-page states for the wizard: loading the draft, and an unreadable draft. */
import { AlertIcon, AmoShell } from "./amo-ui";
import ui from "./amo-ui.module.css";

export function WizardLoading() {
  return (
    <AmoShell active="wizard">
      <div className={ui.stateCard} role="status" aria-live="polite">
        <span className={ui.spinner} aria-hidden="true" />
        <h1 className={ui.stateTitle}>Loading your draft…</h1>
        <p className={ui.stateText}>Reading the demo draft saved in this browser.</p>
      </div>
    </AmoShell>
  );
}

export function WizardLoadError({
  message,
  busy,
  onRetry,
  onReset,
}: {
  message: string;
  busy: boolean;
  onRetry: () => void;
  onReset: () => void;
}) {
  return (
    <AmoShell active="wizard">
      <div className={ui.stateCard} role="alert">
        <span className={ui.stateIcon} aria-hidden="true">
          <AlertIcon />
        </span>
        <h1 className={ui.stateTitle}>We could not open your draft</h1>
        <p className={ui.stateText}>{message}</p>
        <div className={ui.actionsRow}>
          <button type="button" className={ui.primaryButton} onClick={onRetry}>
            Try again
          </button>
          <button type="button" className={ui.secondaryButton} onClick={onReset} disabled={busy}>
            Reset demo data
          </button>
        </div>
        <p className={ui.stateFinePrint}>
          Resetting clears the saved demo draft and committed demo project in this browser. No
          server data is touched because none is connected.
        </p>
      </div>
    </AmoShell>
  );
}
