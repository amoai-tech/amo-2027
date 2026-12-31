/**
 * Deterministic real-estate demo data for the AMO 2027 wizard slice.
 *
 * Used to prefill a fresh draft (so the journey is one click per stage) and by
 * the offline tests. The values validate against the shared contracts; nothing
 * here talks to a network, model or database.
 */
import type {
  BusinessProfile,
  Diagnostics,
  Recommendation,
  RecommendationDraft,
} from "@/lib/contracts";
import { recommendationSchema } from "@/lib/contracts";
import {
  createDemoDiagnosticsForm,
  DEMO_BUSINESS_CONTEXT,
  validateBusinessContext,
  validateDiagnostics,
} from "./forms";
import {
  buildRecommendationProposals,
  type RecommendationDecisions,
} from "./recommendations";
import { AmoWizardError } from "./errors";

/** The demo real-estate agency profile (valid, fully confirmed). */
export function createDemoProfile(): BusinessProfile {
  const result = validateBusinessContext(DEMO_BUSINESS_CONTEXT);
  if (!result.profile) {
    throw new AmoWizardError(
      "INVALID_STATE",
      `Demo business profile is invalid: ${Object.values(result.errors).join("; ")}`,
    );
  }
  return result.profile;
}

/** The demo diagnostics (valid; budget CAD $5,000-$12,000 in minor units). */
export function createDemoDiagnostics(profile: BusinessProfile = createDemoProfile()): Diagnostics {
  const result = validateDiagnostics(createDemoDiagnosticsForm(profile));
  if (!result.diagnostics) {
    throw new AmoWizardError(
      "INVALID_STATE",
      `Demo diagnostics are invalid: ${Object.values(result.errors).join("; ")}`,
    );
  }
  return result.diagnostics;
}

/** The four demo proposals in ranked order (all undecided). */
export function createDemoProposals(): RecommendationDraft[] {
  return buildRecommendationProposals(createDemoProfile(), createDemoDiagnostics());
}

/**
 * Decide every proposal: `acceptedIds` are accepted, every other proposal is
 * rejected. Useful for deterministic tests and the "accept one, reject rest"
 * demo scenario.
 */
export function decideProposals(
  proposals: ReadonlyArray<RecommendationDraft>,
  acceptedIds: ReadonlyArray<string>,
): Recommendation[] {
  const accepted = new Set(acceptedIds);
  const decided: Recommendation[] = [];
  for (const proposal of proposals) {
    const decision = accepted.has(proposal.serviceId) ? "accepted" : "rejected";
    decided.push(recommendationSchema.parse({ ...proposal, decision }));
  }
  return decided;
}

/** Decision map for the step 3 radio cards from a list of accepted ids. */
export function decisionsFor(
  proposals: ReadonlyArray<RecommendationDraft>,
  acceptedIds: ReadonlyArray<string>,
): RecommendationDecisions {
  const accepted = new Set(acceptedIds);
  const decisions: RecommendationDecisions = {};
  for (const proposal of proposals) {
    decisions[proposal.serviceId] = accepted.has(proposal.serviceId) ? "accepted" : "rejected";
  }
  return decisions;
}
