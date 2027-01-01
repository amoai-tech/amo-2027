"use client";

/**
 * Wizard workspace layout: rail/stepper on the left, the active step card on
 * the right. Composed from small presentational pieces; all state and actions
 * are passed in from `WizardApp`.
 */
import type { RefObject } from "react";
import type { WizardDraft } from "@/lib/contracts";
import { AmoShell, FlagIcon } from "./amo-ui";
import { WizardAlerts } from "./wizard-alerts";
import { WizardRail } from "./wizard-rail";
import { WizardStepBody } from "./wizard-step-body";
import type { WizardActions } from "./use-wizard-actions";
import type { WizardDerived } from "./use-wizard-derived";
import type { WizardFeedback } from "./use-wizard-feedback";
import { stepMeta, type ViewStep } from "./wizard-model";
import ui from "./amo-ui.module.css";

function WizardStepHeading({
  step,
  headingRef,
}: {
  step: ViewStep;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const meta = stepMeta(step);
  return (
    <header className={ui.stepHeader}>
      <p className={ui.eyebrow}>{meta.eyebrow}</p>
      <h1 id="step-title" className={ui.stepTitle} ref={headingRef} tabIndex={-1}>
        {meta.title}
      </h1>
      <p className={ui.stepLead}>{meta.lead}</p>
    </header>
  );
}

function WizardFooter({
  revision,
  busy,
  onReset,
}: {
  revision: number;
  busy: boolean;
  onReset: () => void;
}) {
  return (
    <footer className={ui.cardFooter}>
      <p className={ui.demoNote}>
        <FlagIcon className={ui.noteIcon} />
        Saved to your account · draft revision {revision}
      </p>
      <button type="button" className={ui.textButton} onClick={onReset} disabled={busy}>
        Reload saved plan
      </button>
    </footer>
  );
}

export interface WizardWorkspaceProps {
  draft: WizardDraft;
  viewStep: ViewStep;
  derived: WizardDerived;
  formGeneration: number;
  actions: WizardActions;
  feedback: WizardFeedback;
  headingRef: RefObject<HTMLHeadingElement | null>;
  accountEmail?: string | null;
  onOpenAssistant?: () => void;
  aiAvailable?: boolean;
  aiLoading?: boolean;
  aiError?: string | null;
}

export function WizardWorkspace({
  draft,
  viewStep,
  formGeneration,
  derived,
  actions,
  feedback,
  headingRef,
  accountEmail,
  onOpenAssistant,
  aiAvailable = false,
  aiLoading = false,
  aiError = null,
}: WizardWorkspaceProps) {
  return (
    <AmoShell active="wizard" accountEmail={accountEmail}>
      <div className={ui.wizardLayout}>
        <WizardRail
          draft={draft}
          viewStep={viewStep}
          onNavigate={actions.goToStep}
          onOpenAssistant={onOpenAssistant}
          aiAvailable={aiAvailable}
          aiLoading={aiLoading}
          aiError={aiError}
        />
        <section className={ui.card} aria-labelledby="step-title">
          <WizardAlerts actionError={feedback.actionError} notice={feedback.notice} />
          <WizardStepHeading step={viewStep} headingRef={headingRef} />
          <WizardStepBody
            key={formGeneration}
            draft={draft}
            viewStep={viewStep}
            derived={derived}
            actions={actions}
            busy={feedback.busy}
          />
          <WizardFooter
            revision={draft.revision}
            busy={feedback.busy !== null}
            onReset={actions.resetDemo}
          />
        </section>
      </div>
    </AmoShell>
  );
}
