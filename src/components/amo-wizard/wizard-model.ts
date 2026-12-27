/**
 * AMO 2027 wizard — shared view types and pure helpers for the wizard UI.
 * No React and no storage here: labels, per-step metadata, status text and the
 * RPC-shaped save request. Lookups use explicit switches/maps instead of
 * dynamic object indexing so they stay type-safe and lint-clean.
 */
import type { ReviewSnapshot, SaveWizardStepInput, WizardDraft } from "@/lib/contracts";
import { makeProjectName } from "@/lib/amo-wizard/approval";
import { getServiceDisplay } from "@/lib/amo-wizard/catalog";
import { formatIsoDateTime } from "@/lib/amo-wizard/format";
import { canOpenStep, isStepSaved, type StepAnswerInput } from "@/lib/amo-wizard/state";

export type ViewStep = 1 | 2 | 3 | 4 | 5;
export type Busy = "saving" | "reviewing" | "approving" | "resetting" | null;

/** Load state of the wizard screen. A discriminated union avoids nullable draft unions. */
export type WizardLoad =
  | { status: "loading" }
  | { status: "ready"; draft: WizardDraft }
  | { status: "error"; message: string };

export const VIEW_STEPS: ReadonlyArray<ViewStep> = [1, 2, 3, 4, 5];

/** Error codes after which the newest saved draft must be reloaded before retrying. */
export const RELOAD_CODES: ReadonlySet<string> = new Set([
  "REVISION_CONFLICT",
  "SESSION_MISMATCH",
  "CORRUPT_STATE",
  "APPROVAL_NOT_READY",
  "ALREADY_APPROVED",
]);

export interface StepMeta {
  eyebrow: string;
  title: string;
  lead: string;
}

export function stepMeta(step: ViewStep): StepMeta {
  switch (step) {
    case 1:
      return {
        eyebrow: "Step 1 of 5 · Business context",
        title: "Tell us about your agency",
        lead: "Start with the basics. We use this to tailor diagnostics and recommendations — leave anything you do not know blank and we will record it as an open question.",
      };
    case 2:
      return {
        eyebrow: "Step 2 of 5 · Diagnostics",
        title: "Where are leads slipping today?",
        lead: "Share goals, pain points, tools, volume and budget. This is what the strategy is built from, so be as specific as you can.",
      };
    case 3:
      return {
        eyebrow: "Step 3 of 5 · Recommendations",
        title: "Choose the services that fit",
        lead: "Four services for a residential agency, based on your diagnostics. Accept or reject each one explicitly — nothing is created until you approve at Launch.",
      };
    case 4:
      return {
        eyebrow: "Step 4 of 5 · Strategy brief",
        title: "Review your strategy and roadmap",
        lead: "This is the plan we will freeze for approval. Check the summary, readiness, scope and phased roadmap before you continue.",
      };
    case 5:
      return {
        eyebrow: "Step 5 of 5 · Launch",
        title: "Approve and launch your project",
        lead: "Here is exactly what will be created. Approving is the only step that creates a project.",
      };
  }
}

export function stepLabel(step: ViewStep): string {
  switch (step) {
    case 1:
      return "Business context";
    case 2:
      return "Diagnostics";
    case 3:
      return "Recommendations";
    case 4:
      return "Strategy brief";
    case 5:
      return "Launch";
  }
}

/** Whether a data step (1-4) already has a saved answer; Launch is never "saved". */
export function isSavedStep(draft: WizardDraft, step: ViewStep): boolean {
  if (step === 5) return false;
  return isStepSaved(draft, step);
}

/** Short status text shown under the step label in the stepper. */
export function stepStatusLabel(draft: WizardDraft, step: ViewStep, isCurrent: boolean): string {
  if (step === 5) {
    if (draft.status !== "review") return "Locked";
    return isCurrent ? "Approve" : "Ready";
  }
  if (!canOpenStep(draft, step)) return "Locked";
  if (isStepSaved(draft, step)) return "Saved";
  return "In progress";
}

/** Whether the draft has a frozen review that can be shown/continued/applauded. */
export function isReviewed(draft: WizardDraft): boolean {
  return draft.status === "review" && draft.reviewSnapshot !== null;
}

/** Build the RPC-shaped save request for the current draft (session + revision). */
export function toSaveRequest(input: StepAnswerInput, draft: WizardDraft): SaveWizardStepInput {
  switch (input.step) {
    case 1:
      return { step: 1, sessionId: draft.id, expectedRevision: draft.revision, answers: input.answers };
    case 2:
      return { step: 2, sessionId: draft.id, expectedRevision: draft.revision, answers: input.answers };
    case 3:
      return { step: 3, sessionId: draft.id, expectedRevision: draft.revision, answers: input.answers };
    case 4:
      return { step: 4, sessionId: draft.id, expectedRevision: draft.revision, answers: input.answers };
  }
}

export interface SnapshotSummary {
  projectName: string;
  phaseCount: number;
  taskCount: number;
  milestoneCount: number;
  serviceNames: string[];
  nextAction: string;
}

/** Human summary of what a frozen review snapshot describes (Launch/Approved). */
export function summarizeSnapshot(snapshot: ReviewSnapshot): SnapshotSummary {
  const brief = snapshot.strategyBrief;
  return {
    projectName: makeProjectName(snapshot),
    phaseCount: brief.roadmap.phases.length,
    taskCount: brief.roadmap.phases.reduce((total, phase) => total + phase.tasks.length, 0),
    milestoneCount: brief.roadmap.milestones.length,
    serviceNames: brief.selectedServiceIds.map((serviceId) => getServiceDisplay(serviceId).name),
    nextAction: brief.nextAction,
  };
}

/** One row of the read-only summary list (Launch / Approved screens). */
export interface SummaryRowData {
  label: string;
  value: string;
}

export interface ApprovedSummary {
  projectName: string;
  approvedLabel: string;
  rows: SummaryRowData[];
}

/** Summary shown on the Approved screen after a successful commit. */
export function summarizeApproved(draft: WizardDraft): ApprovedSummary {
  const snapshot = draft.reviewSnapshot;
  const summary = snapshot ? summarizeSnapshot(snapshot) : undefined;
  const approvedLabel = formatIsoDateTime(draft.approvedAt) ?? "—";
  const rows: SummaryRowData[] = summary
    ? [
        { label: "Services", value: summary.serviceNames.join(", ") },
        { label: "Roadmap", value: `${summary.phaseCount} phases · ${summary.taskCount} tasks` },
        { label: "Next action", value: summary.nextAction },
      ]
    : [];
  return { projectName: summary?.projectName ?? "Your project", approvedLabel, rows };
}
