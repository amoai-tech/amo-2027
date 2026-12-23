/* eslint-disable @typescript-eslint/no-explicit-any -- derived legacy step payload type */
"use client";

/**
 * Derived wizard data: step-3 proposals, the saved decision map and the
 * generated strategy brief. All pure/deterministic from saved answers; nothing
 * here creates a project or writes a step.
 */
import { useMemo } from "react";
import type { RecommendationDraft, StrategyBrief, WizardDraft } from "@/lib/contracts";
import {
  buildRecommendationProposals,
  decisionsFromRecommendationSet,
  type RecommendationDecisions,
} from "@/lib/amo-wizard/recommendations";
import { buildStrategyBrief } from "@/lib/amo-wizard/strategy";

export interface WizardDerived {
  proposals: RecommendationDraft[];
  initialDecisions: RecommendationDecisions;
  /** Absent when the saved answers cannot produce a brief yet. */
  generatedBrief?: StrategyBrief;
}

interface GeneratedBrief {
  brief?: StrategyBrief;
}

export function useWizardDerived(draft: WizardDraft | undefined): WizardDerived {
  const step1 = draft?.answers.step1;
  const step2 = draft?.answers.step2;
  const step3 = draft?.answers.step3;

  const proposals = useMemo(
    () => (step1 && step2 ? buildRecommendationProposals(step1, step2) : []),
    [step1, step2],
  );

  const initialDecisions = useMemo(
    () => decisionsFromRecommendationSet(step3, proposals),
    [step3, proposals],
  );

  const generated = useMemo<GeneratedBrief>(() => {
    if (!step1 || !step2 || !step3) return {};
    try {
      return {
        brief: buildStrategyBrief({
          profile: step1,
          diagnostics: step2,
          recommendations: step3.recommendations,
        }),
      };
    } catch {
      return {};
    }
  }, [step1, step2, step3]);

  return { proposals, initialDecisions, generatedBrief: generated.brief };
}
