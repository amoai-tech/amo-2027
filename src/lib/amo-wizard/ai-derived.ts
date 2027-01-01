/**
 * AMO 2027 wizard — AI-first derived proposals and brief with a deterministic
 * fallback.
 *
 * A wizard step answer is always authoritative once saved. AI proposals are
 * shown only when the agent workspace was generated from the same saved
 * profile/diagnostics. The local deterministic generator remains available
 * when the assistant is disabled/unavailable or has no fresh suggestions.
 */
import type {
  RecommendationDraft,
  StrategyBrief,
  StrategyWorkspaceState,
  WizardDraft,
} from "@/lib/contracts";
import { buildRecommendationProposals } from "./recommendations";
import { buildStrategyBrief } from "./strategy";
import { acceptedServiceIds, sameServiceIdSet } from "./ai-workspace-sync";
import { jsonEqual } from "./util";

export type WizardProposalSource = "ai" | "deterministic" | "saved";
export type WizardBriefSource = "ai" | "deterministic";

export interface DerivedProposals {
  proposals: RecommendationDraft[];
  source: WizardProposalSource;
}

export interface DerivedBrief {
  brief?: StrategyBrief;
  source?: WizardBriefSource;
  aiBriefStale: boolean;
}

function aiWorkspaceMatchesSavedAnswers(
  draft: WizardDraft,
  workspace: StrategyWorkspaceState | null | undefined,
): workspace is StrategyWorkspaceState {
  const profile = draft.answers.step1;
  const diagnostics = draft.answers.step2;
  if (!workspace || !profile || !diagnostics) return false;
  return jsonEqual(workspace.profile, profile) && jsonEqual(workspace.diagnostics, diagnostics);
}

export function deriveWizardProposals(
  draft: WizardDraft,
  workspace?: StrategyWorkspaceState | null,
): DerivedProposals {
  const step1 = draft.answers.step1;
  const step2 = draft.answers.step2;
  const step3 = draft.answers.step3;

  if (step3) {
    return {
      proposals: step3.recommendations.map(({ decision: _decision, ...proposal }) => proposal),
      source: "saved",
    };
  }
  if (
    step1 &&
    step2 &&
    aiWorkspaceMatchesSavedAnswers(draft, workspace) &&
    workspace.recommendations.length > 0
  ) {
    return { proposals: workspace.recommendations, source: "ai" };
  }
  if (step1 && step2) {
    return { proposals: buildRecommendationProposals(step1, step2), source: "deterministic" };
  }
  return { proposals: [], source: "deterministic" };
}

export function deriveWizardBrief(
  draft: WizardDraft,
  workspace?: StrategyWorkspaceState | null,
): DerivedBrief {
  const step1 = draft.answers.step1;
  const step2 = draft.answers.step2;
  const step3 = draft.answers.step3;
  if (!step1 || !step2 || !step3) return { aiBriefStale: false };

  const accepted = acceptedServiceIds(step3);
  const matchingWorkspace = aiWorkspaceMatchesSavedAnswers(draft, workspace)
    ? workspace
    : null;
  const proposed = new Set(
    matchingWorkspace?.recommendations.map((proposal) => proposal.serviceId) ?? [],
  );
  if (
    matchingWorkspace &&
    matchingWorkspace.strategyBrief !== null &&
    sameServiceIdSet(matchingWorkspace.strategyBrief.selectedServiceIds, accepted) &&
    accepted.every((id) => proposed.has(id))
  ) {
    return {
      brief: matchingWorkspace.strategyBrief,
      source: "ai",
      aiBriefStale: false,
    };
  }

  // The deterministic generator only knows the legacy demo catalog. AI service
  // ids (for example whatsapp-lead-qualification) can make it throw; in that
  // case the strategy step shows its "ask the assistant" state instead of
  // inventing a fallback.
  try {
    return {
      brief: buildStrategyBrief({
        profile: step1,
        diagnostics: step2,
        recommendations: step3.recommendations,
      }),
      source: "deterministic",
      aiBriefStale: Boolean(workspace?.strategyBrief),
    };
  } catch {
    return {
      aiBriefStale: Boolean(workspace?.strategyBrief),
    };
  }
}
