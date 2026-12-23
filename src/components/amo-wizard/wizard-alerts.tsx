"use client";

/** Action error alert + polite status notice shared by wizard screens. */
import { AlertIcon, CheckCircleIcon } from "./amo-ui";
import ui from "./amo-ui.module.css";

export function WizardAlerts({
  actionError,
  notice,
}: {
  actionError: string | null;
  notice: string | null;
}) {
  return (
    <>
      {actionError ? (
        <div className={ui.actionError} role="alert">
          <AlertIcon className={ui.fieldErrorIcon} />
          <span>{actionError}</span>
        </div>
      ) : null}
      {notice ? (
        <p className={ui.notice} role="status">
          <CheckCircleIcon className={ui.noteIcon} />
          <span>{notice}</span>
        </p>
      ) : null}
    </>
  );
}
