/**
 * AMO 2027 — deterministic catalog ranking for the strategy agent.
 *
 * Ranking is fixed-weight, word-boundary signal matching over the saved
 * profile and diagnostics; ties break by catalog order; a service needs score
 * >= 3 to be proposed. No model, network or clock access.
 *
 * Outputs are undecided `RecommendationDraft` proposals (no `decision` field),
 * validated by `recommendationDraftListSchema`. `validateSelection` accepts only
 * catalog services that are in the current proposals, in catalog order.
 */
import {
  recommendationDraftListSchema,
  type BusinessProfile,
  type Diagnostics,
  type ReadinessLevel,
  type RecommendationDraft,
} from "@/lib/contracts";
import { CATALOG, CATALOG_BY_ID } from "./catalog";
import { StrategyPlanError } from "./errors";
import { clip } from "./utils";
import type { CatalogService, ServiceSignal, SignalField } from "./types";

/** Minimum signal weight before a service can be proposed at all. */
export const MIN_RECOMMENDATION_SCORE = 3;

function signalText(field: SignalField, profile: BusinessProfile, diagnostics: Diagnostics): string {
  switch (field) {
    case "goals":
      return diagnostics.goals.join(" ");
    case "painPoints":
      return diagnostics.painPoints.join(" ");
    case "constraints":
      return diagnostics.constraints.join(" ");
    case "currentTools":
      return diagnostics.currentTools.join(" ");
    case "unknowns":
      return diagnostics.unknowns.join(" ");
    case "volume":
      return diagnostics.volume
        ? [
            diagnostics.volume.description,
            diagnostics.volume.monthlyEnquiries !== undefined
              ? `${diagnostics.volume.monthlyEnquiries} monthly enquiries`
              : "",
            diagnostics.volume.monthlyTransactions !== undefined
              ? `${diagnostics.volume.monthlyTransactions} monthly transactions`
              : "",
          ]
            .filter((part) => part.length > 0)
            .join(" ")
        : "";
    case "industry":
      return profile.industry ?? "";
    case "offerings":
      return profile.offerings.join(" ");
    case "segments":
      return profile.segments.join(" ");
    case "objectives":
      return profile.objectives.join(" ");
    case "website":
      return profile.company.website ?? "";
  }
}

function isWordChar(char: string | undefined): boolean {
  if (char === undefined) return false;
  const code = char.charCodeAt(0);
  return (code >= 48 && code <= 57) || (code >= 97 && code <= 122);
}

/**
 * Match one keyword at a word boundary without building a dynamic RegExp. A
 * trailing `*` allows any suffix, so "enquir*" matches "enquiries" while "miss"
 * does not match "commission", "book*" does not match "Facebook" and "web" does
 * not match "webinar".
 */
export function keywordMatches(text: string, keyword: string): boolean {
  const haystack = text.toLowerCase();
  const isPrefix = keyword.endsWith("*");
  const needle = (isPrefix ? keyword.slice(0, -1) : keyword).toLowerCase();
  if (needle.length === 0) return false;
  let from = 0;
  for (;;) {
    const index = haystack.indexOf(needle, from);
    if (index === -1) return false;
    const before = index === 0 ? undefined : haystack.charAt(index - 1);
    const afterIndex = index + needle.length;
    const after = afterIndex >= haystack.length ? undefined : haystack.charAt(afterIndex);
    if (!isWordChar(before) && (isPrefix || !isWordChar(after))) return true;
    from = index + 1;
  }
}

function signalMatches(signal: ServiceSignal, profile: BusinessProfile, diagnostics: Diagnostics): boolean {
  if (signal.keywords.length === 0) {
    if (signal.fields.includes("website")) return (profile.company.website ?? "").trim().length > 0;
    if (signal.fields.includes("volume")) {
      return (
        diagnostics.volume !== null &&
        (diagnostics.volume.monthlyEnquiries !== undefined || diagnostics.volume.monthlyTransactions !== undefined)
      );
    }
    return false;
  }
  const text = signal.fields
    .map((field) => signalText(field, profile, diagnostics))
    .join(" ")
    .toLowerCase();
  return signal.keywords.some((keyword) => keywordMatches(text, keyword));
}

const READINESS_RANK = new Map<ReadinessLevel, number>([
  ["low", 0],
  ["medium", 1],
  ["high", 2],
]);

/** Cap a service's baseline readiness by the agency's overall readiness. */
function cappedReadiness(serviceReadiness: ReadinessLevel, agencyReadiness: ReadinessLevel): ReadinessLevel {
  const serviceRank = READINESS_RANK.get(serviceReadiness) ?? 0;
  const agencyRank = READINESS_RANK.get(agencyReadiness) ?? 0;
  return serviceRank <= agencyRank ? serviceReadiness : agencyReadiness;
}

function buildDraft(
  service: CatalogService,
  matched: readonly ServiceSignal[],
  company: string,
  diagnostics: Diagnostics,
): RecommendationDraft {
  return {
    serviceId: service.id,
    rationale: clip(
      `Recommended for ${company}: ${matched.map((signal) => signal.reason).join("; ")}. ${service.summary}`,
      1000,
    ),
    impact: service.impact,
    effort: service.effort,
    readiness: cappedReadiness(service.readiness, diagnostics.readiness.level),
    // No prices, capabilities or evidence beyond the catalog; research owns evidence.
    assumptions: service.assumptions.slice(0, 15).map((assumption) => clip(assumption, 1000)),
    evidence: [],
  };
}

/**
 * Rank catalog services for the saved profile + diagnostics.
 *
 * Deterministic: signals are fixed weights, ties break by catalog order.
 * Returns undecided proposals in rank order, validated by
 * `recommendationDraftListSchema`. Services below the threshold are omitted
 * rather than padded, so a sparse business never gets invented recommendations.
 */
export function rankServices(profile: BusinessProfile, diagnostics: Diagnostics): RecommendationDraft[] {
  const ranked = CATALOG.map((service, index) => {
    const matched = service.signals.filter((signal) => signalMatches(signal, profile, diagnostics));
    const score = matched.reduce((sum, signal) => sum + signal.weight, 0);
    return { service, index, score, matched };
  })
    .filter((entry) => entry.score >= MIN_RECOMMENDATION_SCORE)
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const company = profile.company.name ?? "the agency";
  const drafts = ranked.map(({ service, matched }) => buildDraft(service, matched, company, diagnostics));
  return recommendationDraftListSchema.parse(drafts);
}

/**
 * Validate a customer's explicit selection against the current proposals.
 * Returns the selection in catalog order. Throws a `StrategyPlanError` that the
 * tool layer converts to a safe error and the workflow fails closed on.
 */
export function validateSelection(
  selectedServiceIds: readonly string[],
  recommendations: readonly RecommendationDraft[],
): string[] {
  const selected = [...selectedServiceIds];
  if (selected.length === 0) {
    throw new StrategyPlanError("INVALID_SELECTION", "Select at least one proposed service before generating a brief.");
  }
  if (selected.length > 10) {
    throw new StrategyPlanError("INVALID_SELECTION", "Select at most ten services.");
  }
  if (new Set(selected).size !== selected.length) {
    throw new StrategyPlanError("INVALID_SELECTION", "Selected services must be unique.");
  }
  const unknown = selected.filter((id) => !CATALOG_BY_ID.has(id));
  if (unknown.length > 0) {
    throw new StrategyPlanError(
      "UNKNOWN_SERVICE",
      `Unknown service id ${unknown.map((id) => `"${id}"`).join(", ")}. Choose from the AMO catalog.`,
    );
  }
  const proposed = new Set(recommendations.map((recommendation) => recommendation.serviceId));
  const notProposed = selected.filter((id) => !proposed.has(id));
  if (notProposed.length > 0) {
    throw new StrategyPlanError(
      "SERVICE_NOT_RECOMMENDED",
      `Service id ${notProposed.map((id) => `"${id}"`).join(", ")} is not in the current recommendations. Ask the customer to choose from the proposed services.`,
    );
  }
  return CATALOG.filter((service) => selected.includes(service.id)).map((service) => service.id);
}
