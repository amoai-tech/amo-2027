"use client";

/**
 * Renders the active wizard step. Each step is keyed by `draft.id` +
 * `draft.revision`, so reloading after REVISION_CONFLICT/SESSION_MISMATCH
 * remounts the form and re-initializes it from the newest saved draft instead
 * of keeping stale values in local state.
 */
import type { WizardDraft } from "@/lib/contracts";
import type { WizardActions } from "./use-wizard-actions";
import type { WizardDerived } from "./use-wizard-derived";
import { isReviewed, type Busy, type ViewStep } from "./wizard-model";
import { BusinessContextStep } from "./steps/business-context-step";
import { DiagnosticsStep } from "./steps/diagnostics-step";
import { LaunchStep } from "./steps/launch-step";
import { RecommendationsStep } from "./steps/recommendations-step";
import { StrategyStep } from "./steps/strategy-step";

interface StepProps {
  draft: WizardDraft;
  actions: WizardActions;
  busy: Busy;
}

interface DerivedStepProps extends StepProps {
  derived: WizardDerived;
}

function StepOne({ draft, actions, busy }: StepProps) {
  return (
    <BusinessContextStep
      initial={draft.answers.step1}
      busy={busy === "saving"}
      onSubmit={(profile) => {
        void actions.submitStep({ step: 1, answers: profile });
      }}
    />
  );
}

function StepTwo({ draft, actions, busy }: StepProps) {
  return (
    <DiagnosticsStep
      initial={draft.answers.step2}
      profile={draft.answers.step1}
      busy={busy === "saving"}
      onBack={() => {
        actions.goToStep(1);
      }}
      onSubmit={(diagnostics) => {
        void actions.submitStep({ step: 2, answers: diagnostics });
      }}
    />
  );
}

function StepThree({ draft, derived, actions, busy }: DerivedStepProps) {
  return (
    <RecommendationsStep
      proposals={derived.proposals}
      initialDecisions={derived.initialDecisions}
      proposalSource={derived.proposalSource}
      busy={busy === "saving"}
      onBack={() => {
        actions.goToStep(2);
      }}
      onSubmit={(set) => {
        void actions.submitStep({ step: 3, answers: set });
      }}
    />
  );
}

function StepFour({ draft, derived, actions, busy }: DerivedStepProps) {
  const reviewed = isReviewed(draft);
  const snapshot = draft.reviewSnapshot;
  const brief = reviewed && snapshot ? snapshot.strategyBrief : derived.generatedBrief;
  return (
    <StrategyStep
      brief={brief}
      briefSource={derived.briefSource}
      aiBriefStale={derived.aiBriefStale}
      frozen={reviewed}
      revision={draft.reviewedRevision ?? draft.revision}
      busy={busy === "reviewing"}
      onBack={() => {
        actions.goToStep(3);
      }}
      onContinue={() => {
        actions.goToStep(5);
      }}
      onSubmit={(value) => {
        void actions.submitStrategy(value);
      }}
    />
  );
}

function StepFive({ draft, actions, busy }: StepProps) {
  if (!isReviewed(draft)) return null;
  return (
    <LaunchStep
      draft={draft}
      busy={busy === "approving"}
      onBack={() => {
        actions.goToStep(4);
      }}
      onApprove={() => {
        void actions.approve();
      }}
    />
  );
}

export function WizardStepBody({
  draft,
  viewStep,
  derived,
  actions,
  busy,
}: DerivedStepProps & { viewStep: ViewStep }) {
  const remountKey = `${draft.id}:${draft.revision}`;
  switch (viewStep) {
    case 1:
      return <StepOne key={`${remountKey}:1`} draft={draft} actions={actions} busy={busy} />;
    case 2:
      return <StepTwo key={`${remountKey}:2`} draft={draft} actions={actions} busy={busy} />;
    case 3:
      return (
        <StepThree
          key={`${remountKey}:3`}
          draft={draft}
          derived={derived}
          actions={actions}
          busy={busy}
        />
      );
    case 4:
      return (
        <StepFour
          key={`${remountKey}:4`}
          draft={draft}
          derived={derived}
          actions={actions}
          busy={busy}
        />
      );
    case 5:
      return <StepFive key={`${remountKey}:5`} draft={draft} actions={actions} busy={busy} />;
  }
}
