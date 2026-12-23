"use client";

/**
 * Launch — the explicit approval handoff. Shows exactly what will be created
 * from the frozen review snapshot and calls `onApprove` only on the explicit
 * button press. Nothing is created from local UI state.
 */
import type { WizardDraft } from "@/lib/contracts";
import { AlertIcon, ArrowLeftIcon, CheckIcon } from "../amo-ui";
import { InfoNote } from "../form-controls";
import { SummaryList, type SummaryRowData } from "../wizard-summary-list";
import { summarizeSnapshot } from "../wizard-model";
import { RoadmapPhases } from "./roadmap-phases";
import ui from "../amo-ui.module.css";

function LaunchMissingReview({ onBack }: { onBack: () => void }) {
  return (
    <div className={ui.errorSummary} role="alert">
      <h2 className={ui.errorSummaryTitle}>
        <AlertIcon className={ui.fieldErrorIcon} />
        There is no frozen review to approve
      </h2>
      <p className={ui.errorSummaryForm}>
        Go back to the strategy brief, save it and prepare the review first.
      </p>
      <div className={ui.actionsRow}>
        <button type="button" className={ui.secondaryButton} onClick={onBack}>
          <ArrowLeftIcon /> Back to strategy
        </button>
      </div>
    </div>
  );
}

function LaunchApprovePanel({
  busy,
  onBack,
  onApprove,
}: {
  busy: boolean;
  onBack: () => void;
  onApprove: () => void;
}) {
  return (
    <div className={ui.approvePanel}>
      <div>
        <p className={ui.approveTitle}>Ready to launch?</p>
        <p className={ui.approveText}>
          Approve to create this project from the frozen brief. The approved brief stays frozen;
          you can start a new plan later without deleting this project.
        </p>
      </div>
      <div className={ui.actionsRow}>
        <button type="button" className={ui.secondaryButton} onClick={onBack} disabled={busy}>
          <ArrowLeftIcon /> Back to strategy
        </button>
        <button
          type="button"
          className={ui.primaryButton}
          onClick={onApprove}
          disabled={busy}
          aria-busy={busy || undefined}
        >
          <CheckIcon />
          {busy ? "Creating project…" : "Approve & create project"}
        </button>
      </div>
    </div>
  );
}

function launchRows(draft: WizardDraft, snapshot: NonNullable<WizardDraft["reviewSnapshot"]>): SummaryRowData[] {
  const summary = summarizeSnapshot(snapshot);
  return [
    { label: "Project", value: summary.projectName },
    { label: "Status", value: "Active" },
    { label: "Services", value: summary.serviceNames.join(", ") },
    { label: "Roadmap", value: `${summary.phaseCount} phases · ${summary.taskCount} tasks` },
    { label: "Milestones", value: String(summary.milestoneCount) },
    { label: "Next action", value: summary.nextAction },
    { label: "Frozen revision", value: `Revision ${draft.reviewedRevision ?? snapshot.revision}` },
  ];
}

export function LaunchStep({
  draft,
  busy,
  onBack,
  onApprove,
}: {
  draft: WizardDraft;
  busy: boolean;
  onBack: () => void;
  onApprove: () => void;
}) {
  const snapshot = draft.reviewSnapshot;
  if (!snapshot) return <LaunchMissingReview onBack={onBack} />;
  return (
    <div className={ui.form}>
      <InfoNote tone="launch">
        Nothing has been created yet. Approving is the only action that creates a project — it
        copies the frozen review at revision {snapshot.revision} into a new project. This is a
        demo: the project is saved in this browser, not on a server.
      </InfoNote>
      <section className={ui.section} aria-labelledby="launch-create">
        <h2 id="launch-create" className={ui.sectionTitle}>
          What will be created
        </h2>
        <SummaryList rows={launchRows(draft, snapshot)} />
      </section>
      <section className={ui.section} aria-labelledby="launch-plan">
        <h2 id="launch-plan" className={ui.sectionTitle}>
          Roadmap being committed
        </h2>
        <RoadmapPhases brief={snapshot.strategyBrief} />
      </section>
      <LaunchApprovePanel busy={busy} onBack={onBack} onApprove={onApprove} />
    </div>
  );
}
