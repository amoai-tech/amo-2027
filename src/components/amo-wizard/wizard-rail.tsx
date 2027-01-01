"use client";

/**
 * Left rail (desktop) / horizontal step chips (mobile) with the plan intro and
 * the accessible wizard stepper. Locked steps are exposed as disabled text,
 * reachable steps as buttons with `aria-current="step"` on the active one.
 */
import type { WizardDraft } from "@/lib/contracts";
import { canOpenStep } from "@/lib/amo-wizard/state";
import { CheckIcon, FlagIcon, LockIcon, SparkIcon } from "./amo-ui";
import {
  VIEW_STEPS,
  isSavedStep,
  stepLabel,
  stepStatusLabel,
  type ViewStep,
} from "./wizard-model";
import ui from "./amo-ui.module.css";

function StepBadge({
  step,
  isCurrent,
  saved,
  open,
}: {
  step: ViewStep;
  isCurrent: boolean;
  saved: boolean;
  open: boolean;
}) {
  const isLaunch = step === 5;
  const tone = isCurrent ? ui.stepNumberActive : saved && !isLaunch ? ui.stepNumberDone : "";
  return (
    <span className={`${ui.stepNumber} ${tone}`} aria-hidden="true">
      {saved && !isCurrent && !isLaunch ? (
        <CheckIcon />
      ) : !open ? (
        <LockIcon />
      ) : isLaunch ? (
        <FlagIcon />
      ) : (
        step
      )}
    </span>
  );
}

function StepItem({
  draft,
  step,
  isCurrent,
  onNavigate,
}: {
  draft: WizardDraft;
  step: ViewStep;
  isCurrent: boolean;
  onNavigate: (step: ViewStep) => void;
}) {
  const open = canOpenStep(draft, step);
  const saved = isSavedStep(draft, step);
  const content = (
    <>
      <StepBadge step={step} isCurrent={isCurrent} saved={saved} open={open} />
      <span className={ui.stepLabelWrap}>
        <span className={ui.stepLabel}>{stepLabel(step)}</span>
        <span className={ui.stepStatus}>{stepStatusLabel(draft, step, isCurrent)}</span>
      </span>
    </>
  );
  return (
    <li className={ui.stepItem}>
      {open ? (
        <button
          type="button"
          className={`${ui.stepButton} ${isCurrent ? ui.stepButtonActive : ""}`}
          onClick={() => {
            onNavigate(step);
          }}
          aria-current={isCurrent ? "step" : undefined}
        >
          {content}
        </button>
      ) : (
        <span className={`${ui.stepButton} ${ui.stepButtonDisabled}`} aria-disabled="true">
          {content}
        </span>
      )}
    </li>
  );
}

export function WizardRail({
  draft,
  viewStep,
  onNavigate,
  onOpenAssistant,
  aiAvailable = false,
  aiLoading = false,
  aiError = null,
}: {
  draft: WizardDraft;
  viewStep: ViewStep;
  onNavigate: (step: ViewStep) => void;
  onOpenAssistant?: () => void;
  aiAvailable?: boolean;
  aiLoading?: boolean;
  aiError?: string | null;
}) {
  return (
    <aside className={ui.rail} aria-label="Plan progress">
      <p className={ui.railEyebrow}>AMO 2027 · Real-estate AI plan</p>
      <p className={ui.railTitle}>Four stages, then an explicit launch.</p>
      <p className={ui.railText}>
        Answers save to your account as you go. Nothing is created until you approve at Launch.
      </p>
      <nav aria-label="Wizard steps">
        <ol className={ui.stepper}>
          {VIEW_STEPS.map((step) => (
            <StepItem
              key={step}
              draft={draft}
              step={step}
              isCurrent={viewStep === step}
              onNavigate={onNavigate}
            />
          ))}
        </ol>
      </nav>
      <div className={ui.aiCard}>
        <p className={ui.aiCardTitle}>AI strategy assistant</p>
        <p className={ui.aiCardText}>
          Ask it to fill this step, suggest approved services, or draft a strategy. You still
          review, save and approve every step yourself.
        </p>
        {aiError ? (
          <p className={ui.aiStatusError} role="status">
            {aiError}
          </p>
        ) : !aiAvailable ? (
          <p className={ui.aiStatus}>AI workspace suggestions are unavailable; manual entry still works.</p>
        ) : aiLoading ? (
          <p className={ui.aiStatus}>Refreshing AI suggestions…</p>
        ) : null}
        {onOpenAssistant ? (
          <button type="button" className={ui.assistantButton} onClick={onOpenAssistant}>
            <SparkIcon className={ui.assistantIcon} /> Ask the AI assistant
          </button>
        ) : null}
      </div>
      <div className={ui.railCard}>
        <p className={ui.railCardTitle}>What happens at Launch?</p>
        <p className={ui.railCardText}>
          We show the exact project that will be created from the frozen review. Approving calls
          the approval boundary; nothing is created from the form state alone.
        </p>
      </div>
    </aside>
  );
}
