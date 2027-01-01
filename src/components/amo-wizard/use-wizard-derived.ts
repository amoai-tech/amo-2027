"use client";

/**
 * Derived wizard data: step-3 proposals, the saved decision map and the
 * generated strategy brief. All pure/deterministic from saved answers; nothing
 * here creates a project or writes a step.
 */
import { useMemo } from "react";
import type {
  RecommendationDraft,
  StrategyBrief,
  StrategyWorkspaceState,
  WizardDraft,
} from "@/lib/contracts";
import {
  decisionsFromRecommendationSet,
  type RecommendationDecisions,
} from "@/lib/amo-wizard/recommendations";
import {
  deriveWizardBrief,
  deriveWizardProposals,
  type WizardBriefSource,
  type WizardProposalSource,
} from "@/lib/amo-wizard/ai-derived";

export interface WizardDerived {
  proposals: RecommendationDraft[];
  proposalSource: WizardProposalSource;
  initialDecisions: RecommendationDecisions;
  /** Absent when the saved answers cannot produce a brief yet. */
  generatedBrief?: StrategyBrief;
  briefSource?: WizardBriefSource;
  aiBriefStale: boolean;
}

export function useWizardDerived(
  draft: WizardDraft | undefined,
  aiWorkspace: StrategyWorkspaceState,
): WizardDerived {
  const step3 = draft?.answers.step3;

  const derivedProposals = useMemo(
    () =>
      draft
        ? deriveWizardProposals(draft, aiWorkspace)
        : { proposals: [], source: "deterministic" as const },
    [draft, aiWorkspace],
  );
  const proposals = derivedProposals.proposals;

  const initialDecisions = useMemo(
    () => decisionsFromRecommendationSet(step3, proposals),
    [step3, proposals],
  );

  const derivedBrief = useMemo(
    () => (draft ? deriveWizardBrief(draft, aiWorkspace) : { aiBriefStale: false }),
    [draft, aiWorkspace],
  );

  return {
    proposals,
    proposalSource: derivedProposals.source,
    initialDecisions,
    ...(derivedBrief.brief ? { generatedBrief: derivedBrief.brief } : {}),
    ...(derivedBrief.source ? { briefSource: derivedBrief.source } : {}),
    aiBriefStale: derivedBrief.aiBriefStale,
  };
}
