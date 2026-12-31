"use client";

/** Full-page states for the wizard: loading the draft, and an unreadable draft. */
import { AlertIcon, AmoShell } from "./amo-ui";
import ui from "./amo-ui.module.css";

export function WizardLoading({ accountEmail }: { accountEmail?: string | null }) {
  return (
    <AmoShell active="wizard" accountEmail={accountEmail}>
      <div className={ui.stateCard} role="status" aria-live="polite">
        <span className={ui.spinner} aria-hidden="true" />
        <h1 className={ui.stateTitle}>Loading your draft…</h1>
        <p className={ui.stateText}>Loading the plan saved to your account.</p>
      </div>
    </AmoShell>
  );
}

export function WizardLoadError({
  message,
  busy,
  onRetry,
  onReset,
  accountEmail,
}: {
  message: string;
  busy: boolean;
  onRetry: () => void;
  onReset: () => void;
  accountEmail?: string | null;
}) {
  return (
    <AmoShell active="wizard" accountEmail={accountEmail}>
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
            Resume saved plan
          </button>
        </div>
        <p className={ui.stateFinePrint}>
          Recovery does not delete your saved plan or approved project.
        </p>
      </div>
    </AmoShell>
  );
}
