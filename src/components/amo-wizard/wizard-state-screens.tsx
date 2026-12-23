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
            Reset demo data
          </button>
        </div>
        <p className={ui.stateFinePrint}>
          Resetting clears the saved demo draft and committed demo project in this browser. No
          account or server business data is touched.
        </p>
      </div>
    </AmoShell>
  );
}
