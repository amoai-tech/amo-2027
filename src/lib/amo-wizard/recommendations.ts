/**
 * AMO 2027 wizard — step 3 proposals and explicit accept/reject decisions.
 *
 * In demo mode the "AI" proposals are derived deterministically from the
 * saved diagnostics and the service catalog. Proposals are NOT decisions:
 * nothing enters step 3 answers until the customer explicitly accepts or
 * rejects a service. `buildRecommendationSet` refuses to build an answer
 * while any proposal is undecided, and `buildStrategyBrief` only plans the
 * accepted services.
 */
import {
  recommendationDraftSchema,
  recommendationSchema,
  recommendationSetSchema,
  type BusinessProfile,
  type Diagnostics,
  type Recommendation,
  type RecommendationDecision,
  type RecommendationDraft,
  type RecommendationSet,
} from "@/lib/contracts";
import { SERVICE_CATALOG, type ServiceCatalogEntry } from "./catalog";
import { issuesFromZod, type FormErrors } from "./errors";
import { clip } from "./util";

/** Map of serviceId -> explicit decision. `undefined` means undecided. */
export type RecommendationDecisions = Record<string, RecommendationDecision | undefined>;

function lower(value: string): string {
  return value.toLocaleLowerCase("en");
}

/**
 * Rank catalog entries from diagnostics keywords. Every catalog service is
 * still proposed; the score only decides display/plan order. Ties keep catalog
 * order so the result is deterministic.
 */
export function rankCatalogEntries(profile: BusinessProfile, diagnostics: Diagnostics): ServiceCatalogEntry[] {
  const haystack = lower(
    [
      ...profile.objectives,
      ...diagnostics.goals,
      ...diagnostics.painPoints,
      ...diagnostics.currentTools,
      ...diagnostics.constraints,
      ...diagnostics.unknowns,
    ].join(" \n "),
  );
  const scored = SERVICE_CATALOG.map((entry, index) => {
    let score = 0;
    for (const keyword of entry.matchKeywords) {
      if (haystack.includes(keyword)) score += 1;
    }
    return { entry, index, score };
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((item) => item.entry);
}

function rationaleFor(entry: ServiceCatalogEntry, profile: BusinessProfile, diagnostics: Diagnostics): string {
  const company = profile.company.name ?? "The agency";
  const firstPain = clip(diagnostics.painPoints[0] ?? "leads are hard to keep up with", 150);
  const tools = clip(diagnostics.currentTools.slice(0, 3).join(", "), 120);
  const hasConstraint = (needle: string) =>
    diagnostics.constraints.some((constraint) => lower(constraint).includes(needle));

  switch (entry.serviceId) {
    case "lead-qualification":
      return clip(
        `${company} reported "${firstPain}" as a pain point. A WhatsApp qualification flow asks the questions agents need up front, routes ready buyers to the right agent and nudges follow-up — so viewings are booked with buyers who are ready.`,
        1000,
      );
    case "viewing-scheduling":
      return clip(
        `Once a buyer is qualified, ${company} can offer live viewing slots instead of an email thread. Confirmations and reminders keep agent calendars clear, and every booking lands in the same lead record.`,
        1000,
      );
    case "ai-website-assistant":
      return clip(
        `${company}'s website can answer routine listing and process questions before a buyer messages. The assistant hands interested visitors to the same WhatsApp qualification flow, so fewer enquiries start from scratch.`,
        1000,
      );
    case "crm-integration":
      return clip(
        `${company} already works with ${tools === "" ? "its current tools" : tools}. Connecting qualified leads and viewings to the CRM keeps one record per buyer without re-keying. This integrates with the existing CRM${hasConstraint("crm") ? " — it does not replace it, even with the current constraint" : ""}.`,
        1000,
      );
    default:
      return clip(`${entry.summary} Recommended for ${company}.`, 1000);
  }
}

/**
 * Build the undecided proposals shown on step 3 (the demo "suggestions"
 * channel). Every proposal carries rationale, scores, assumptions and no
 * evidence: the demo does not fetch or invent sources.
 */
export function buildRecommendationProposals(
  profile: BusinessProfile,
  diagnostics: Diagnostics,
): RecommendationDraft[] {
  return rankCatalogEntries(profile, diagnostics).map((entry) =>
    recommendationDraftSchema.parse({
      serviceId: entry.serviceId,
      rationale: rationaleFor(entry, profile, diagnostics),
      impact: entry.impact,
      effort: entry.effort,
      readiness: entry.readiness,
      assumptions: entry.assumptions,
      evidence: [],
    }),
  );
}

export interface RecommendationSetResult {
  set?: RecommendationSet;
  errors: FormErrors;
}

/**
 * Build the decided recommendation set from explicit decisions. Returns
 * field-keyed errors (`decision:<serviceId>` and `_form`) instead of
 * guessing: every proposal must be accepted or rejected, and at least one
 * service must be accepted so there is something to plan.
 */
function decisionFor(
  decisions: RecommendationDecisions,
  serviceId: string,
): RecommendationDecision | undefined {
  for (const [key, value] of Object.entries(decisions)) {
    if (key === serviceId) return value;
  }
  return undefined;
}

function tryDecide(
  proposal: RecommendationDraft,
  decisions: RecommendationDecisions,
): { recommendation?: Recommendation; error?: string } {
  const decision = decisionFor(decisions, proposal.serviceId);
  if (decision !== "accepted" && decision !== "rejected") {
    return { error: "Accept or reject this service." };
  }
  const parsed = recommendationSchema.safeParse({ ...proposal, decision });
  if (!parsed.success) {
    return { error: "This recommendation could not be validated. Refresh and try again." };
  }
  return { recommendation: parsed.data };
}

export function buildRecommendationSet(
  proposals: ReadonlyArray<RecommendationDraft>,
  decisions: RecommendationDecisions,
): RecommendationSetResult {
  if (proposals.length === 0) {
    return { errors: { _form: "No services are available to choose from." } };
  }
  const fieldErrors: Array<[string, string]> = [];
  const chosen: Recommendation[] = [];
  for (const proposal of proposals) {
    const outcome = tryDecide(proposal, decisions);
    if (outcome.error) {
      fieldErrors.push([`decision:${proposal.serviceId}`, outcome.error]);
      continue;
    }
    if (outcome.recommendation) chosen.push(outcome.recommendation);
  }
  if (fieldErrors.length > 0) return { errors: Object.fromEntries(fieldErrors) };
  if (!chosen.some((item) => item.decision === "accepted")) {
    return { errors: { _form: "Accept at least one service so there is something to plan." } };
  }
  const parsedSet = recommendationSetSchema.safeParse({ schemaVersion: 1, recommendations: chosen });
  if (!parsedSet.success) {
    return {
      errors: {
        _form: `The selected services could not be validated: ${issuesFromZod(parsedSet.error)[0]?.message ?? "unknown error"}`,
      },
    };
  }
  return { set: parsedSet.data, errors: {} };
}

/** Rehydrate the step 3 radio state from saved answers (or start empty). */
export function decisionsFromRecommendationSet(
  set: RecommendationSet | undefined,
  proposals: ReadonlyArray<RecommendationDraft>,
): RecommendationDecisions {
  if (!set) return {};
  const byService = new Map(set.recommendations.map((item) => [item.serviceId, item.decision]));
  const entries: Array<[string, RecommendationDecision]> = [];
  for (const proposal of proposals) {
    const decision = byService.get(proposal.serviceId);
    if (decision === "accepted" || decision === "rejected") {
      entries.push([proposal.serviceId, decision]);
    }
  }
  return Object.fromEntries(entries);
}

/** Convenience: accepted recommendations in saved order. */
export function acceptedRecommendations(recommendations: ReadonlyArray<Recommendation>): Recommendation[] {
  return recommendations.filter((item) => item.decision === "accepted");
}
