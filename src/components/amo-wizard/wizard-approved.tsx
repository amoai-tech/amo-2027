"use client";

/**
 * Approved state of the wizard: the plan is locked and the project exists.
 * Links to the dashboard; "Start a new plan" creates a fresh draft without
 * deleting the committed project.
 */
import type { RefObject } from "react";
import Link from "next/link";
import type { WizardDraft } from "@/lib/contracts";
import { AmoShell, ArrowRightIcon, CheckCircleIcon } from "./amo-ui";
import { SummaryList } from "./wizard-summary-list";
import { WizardAlerts } from "./wizard-alerts";
import { summarizeApproved, type Busy } from "./wizard-model";
import ui from "./amo-ui.module.css";

export interface WizardApprovedProps {
  draft: WizardDraft;
  busy: Busy;
  actionError: string | null;
  notice: string | null;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onStartNewPlan: () => void;
}

export function WizardApproved({
  draft,
  busy,
  actionError,
  notice,
  headingRef,
  onStartNewPlan,
}: WizardApprovedProps) {
  const { projectName, approvedLabel, rows } = summarizeApproved(draft);
  return (
    <AmoShell active="wizard">
      <div className={ui.centered}>
        <WizardAlerts actionError={actionError} notice={notice} />
        <section className={ui.approvedCard} aria-labelledby="approved-title">
          <span className={ui.approvedIcon} aria-hidden="true">
            <CheckCircleIcon />
          </span>
          <p className={ui.eyebrow}>Launch complete · Demo project</p>
          <h1 id="approved-title" className={ui.stepTitle} ref={headingRef} tabIndex={-1}>
            Your plan is approved
          </h1>
          <p className={ui.stepLead}>
            <strong>{projectName}</strong> was created from the frozen review at revision{" "}
            {draft.reviewedRevision} and approved on {approvedLabel}. It is saved in this browser
            only — no server, authentication or payment is connected.
          </p>
          {rows.length > 0 ? <SummaryList rows={rows} /> : null}
          <div className={ui.approvedActions}>
            <Link href="/app/dashboard" className={ui.primaryButton}>
              Open dashboard <ArrowRightIcon />
            </Link>
            <button
              type="button"
              className={ui.secondaryButton}
              onClick={onStartNewPlan}
              disabled={busy !== null}
              aria-busy={busy === "resetting" || undefined}
            >
              {busy === "resetting" ? "Starting…" : "Start a new plan"}
            </button>
          </div>
          <p className={ui.demoNote}>
            The approved brief is frozen. Starting a new plan creates a fresh draft; your approved
            project remains on the dashboard until a new plan is approved.
          </p>
        </section>
      </div>
    </AmoShell>
  );
}
