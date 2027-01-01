"use client";

/**
 * Step 3 — Recommendations. Shows the demo catalog proposals and requires an
 * explicit accept/reject decision for every service. Nothing is created here;
 * rejecting all services blocks the strategy.
 */
import { useCallback, useRef, useState, type FormEvent, type RefObject } from "react";
import { useAgentContext } from "@copilotkit/react-core/v2";
import type {
  RecommendationDecision,
  RecommendationDraft,
  RecommendationSet,
} from "@/lib/contracts";
import type { FormErrors } from "@/lib/amo-wizard/errors";
import {
  buildRecommendationSet,
  type RecommendationDecisions,
} from "@/lib/amo-wizard/recommendations";
import type { WizardProposalSource } from "@/lib/amo-wizard/ai-derived";
import { ErrorSummary, InfoNote, StepActions } from "../form-controls";
import { RecommendationCard } from "./recommendation-card";
import { focusSummary, omitErrorKeys, pickError } from "./step-utils";
import ui from "../amo-ui.module.css";

function toDecisionMap(decisions: RecommendationDecisions): Map<string, RecommendationDecision> {
  const map = new Map<string, RecommendationDecision>();
  for (const [serviceId, decision] of Object.entries(decisions)) {
    if (decision === "accepted" || decision === "rejected") map.set(serviceId, decision);
  }
  return map;
}

function countDecisions(
  proposals: ReadonlyArray<RecommendationDraft>,
  decisions: ReadonlyMap<string, RecommendationDecision>,
): { accepted: number; rejected: number; undecided: number } {
  let accepted = 0;
  let rejected = 0;
  for (const proposal of proposals) {
    const decision = decisions.get(proposal.serviceId);
    if (decision === "accepted") accepted += 1;
    else if (decision === "rejected") rejected += 1;
  }
  return { accepted, rejected, undecided: proposals.length - accepted - rejected };
}

function DecisionSummaryBar({
  accepted,
  rejected,
  undecided,
}: {
  accepted: number;
  rejected: number;
  undecided: number;
}) {
  return (
    <div className={ui.summaryBar} role="group" aria-label="Decision summary">
      <span className={`${ui.summaryChip} ${accepted > 0 ? ui.summaryChipGood : ""}`}>
        {accepted} accepted
      </span>
      <span className={ui.summaryChip}>{rejected} rejected</span>
      <span className={`${ui.summaryChip} ${undecided > 0 ? ui.summaryChipPending : ""}`}>
        {undecided} undecided
      </span>
      <span className={ui.summaryNote}>
        At least one accepted service is needed to build a strategy.
      </span>
    </div>
  );
}

interface RecommendationListProps {
  proposals: ReadonlyArray<RecommendationDraft>;
  decisions: ReadonlyMap<string, RecommendationDecision>;
  errors: FormErrors;
  onDecision: (serviceId: string, decision: RecommendationDecision) => void;
}

function RecommendationList({ proposals, decisions, errors, onDecision }: RecommendationListProps) {
  return (
    <div className={ui.recList}>
      {proposals.map((proposal) => (
        <RecommendationCard
          key={proposal.serviceId}
          proposal={proposal}
          decision={decisions.get(proposal.serviceId)}
          error={pickError(errors, `decision:${proposal.serviceId}`)}
          onDecision={onDecision}
        />
      ))}
    </div>
  );
}

interface RecommendationChoices {
  decisions: Map<string, RecommendationDecision>;
  errors: FormErrors;
  setErrors: (errors: FormErrors) => void;
  choose: (serviceId: string, decision: RecommendationDecision) => void;
  summaryRef: RefObject<HTMLDivElement | null>;
}

/** Local radio state for step 3 plus per-card error clearing. */
function useRecommendationChoices(initialDecisions: RecommendationDecisions): RecommendationChoices {
  const [decisions, setDecisions] = useState<Map<string, RecommendationDecision>>(() =>
    toDecisionMap(initialDecisions),
  );
  const [errors, setErrors] = useState<FormErrors>({});
  const summaryRef = useRef<HTMLDivElement>(null);
  const choose = useCallback((serviceId: string, decision: RecommendationDecision): void => {
    setDecisions((previous) => {
      const next = new Map(previous);
      next.set(serviceId, decision);
      return next;
    });
    setErrors((previous) => omitErrorKeys(previous, [`decision:${serviceId}`, "_form"]));
  }, []);
  return { decisions, errors, setErrors, choose, summaryRef };
}

interface RecommendationsStepProps {
  proposals: ReadonlyArray<RecommendationDraft>;
  initialDecisions: RecommendationDecisions;
  proposalSource: WizardProposalSource;
  busy: boolean;
  onBack?: () => void;
  onSubmit: (_set: RecommendationSet) => void;
}

export function RecommendationsStep({
  proposals,
  initialDecisions,
  proposalSource,
  busy,
  onBack,
  onSubmit,
}: RecommendationsStepProps) {
  const { decisions, errors, setErrors, choose, summaryRef } = useRecommendationChoices(initialDecisions);

  useAgentContext({
    description:
      "Current AMO wizard step 3 service proposals and the user's explicit accept/reject decisions. The user must decide every service; never choose on their behalf.",
    value: {
      proposalSource,
      proposals: proposals.map((proposal) => ({
        serviceId: proposal.serviceId,
        rationale: proposal.rationale,
        impact: proposal.impact,
        effort: proposal.effort,
        readiness: proposal.readiness,
        assumptions: proposal.assumptions,
      })),
      decisions: Object.fromEntries(decisions),
    },
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (busy) return;
    const result = buildRecommendationSet(proposals, Object.fromEntries(decisions));
    setErrors(result.errors);
    if (!result.set) {
      focusSummary(summaryRef);
      return;
    }
    onSubmit(result.set);
  }

  const counts = countDecisions(proposals, decisions);
  return (
    <form className={ui.form} onSubmit={handleSubmit} noValidate>
      <ErrorSummary errors={errors} summaryRef={summaryRef} />
      <InfoNote>
        {proposalSource === "ai"
          ? "These proposals come from the AMO strategy assistant using the approved catalog and your saved answers. They are suggestions, not findings. Accept or reject every service explicitly: nothing is created here, and rejected services are excluded from the plan."
          : proposalSource === "saved"
            ? "These are the proposals you previously decided. Review or change each explicit decision: nothing is created here, and rejected services are excluded from the plan."
            : "The assistant has not supplied fresh recommendations for these saved answers, so the deterministic catalog fallback is shown. You can ask the assistant to recommend services, or continue with this fallback. Accept or reject every service explicitly: nothing is created here."}
      </InfoNote>
      <DecisionSummaryBar accepted={counts.accepted} rejected={counts.rejected} undecided={counts.undecided} />
      <RecommendationList
        proposals={proposals}
        decisions={decisions}
        errors={errors}
        onDecision={choose}
      />
      <StepActions
        busy={busy}
        busyLabel="Saving decisions…"
        submitLabel="Save decisions & continue"
        onBack={onBack}
        submitDisabled={proposals.length === 0}
        note="Only accepted services enter the strategy brief and roadmap. Rejected services stay out of the plan."
      />
    </form>
  );
}
