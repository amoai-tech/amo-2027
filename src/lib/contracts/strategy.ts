/**
 * AMO 2027 shared contracts — recommendations (wizard step 3) and strategy
 * brief / readiness (wizard step 4).
 *
 * Recommendation decisions are stored in step 3 answers (`accepted` or
 * `rejected`); undecided AI proposals live in step 3 suggestions and carry no
 * decision. The strategy brief names the selected catalog services and carries
 * the readiness assessment plus roadmap preview. At review/approval the
 * snapshot contract requires `selectedServiceIds` to be exactly the accepted
 * recommendations and every phase/service criterion to reference an accepted
 * service, so rejected recommendations can never enter the approved plan.
 *
 * No owner/auth fields: ownership is server-derived (see business-profile.ts).
 */
import { z } from "zod";
import {
  addContractIssue,
  evidenceSchema,
  LIMITS,
  mediumTextSchema,
  schemaVersionSchema,
  serviceIdSchema,
  shortTextSchema,
} from "./business-profile";
import { readinessLevelSchema } from "./diagnostics";
import { roadmapSchema } from "./roadmap";

/** Expected business impact of a recommended service (no guaranteed ROI). */
export const impactLevelSchema = z.enum(["low", "medium", "high"]);
export type ImpactLevel = z.infer<typeof impactLevelSchema>;

/** Implementation effort for a recommended service. */
export const effortLevelSchema = z.enum(["low", "medium", "high"]);
export type EffortLevel = z.infer<typeof effortLevelSchema>;

/** Risk severity used by the readiness assessment. */
export const severityLevelSchema = z.enum(["low", "medium", "high"]);
export type SeverityLevel = z.infer<typeof severityLevelSchema>;

/** Client decision for a proposed recommendation (stored in step 3 answers). */
export const recommendationDecisionSchema = z.enum(["accepted", "rejected"]);
export type RecommendationDecision = z.infer<typeof recommendationDecisionSchema>;

const alternativeSchema = z
  .object({
    serviceId: serviceIdSchema,
    reason: mediumTextSchema,
  })
  .strict();

const recommendationDraftObjectSchema = z
  .object({
    serviceId: serviceIdSchema,
    rationale: mediumTextSchema,
    impact: impactLevelSchema,
    effort: effortLevelSchema,
    readiness: readinessLevelSchema,
    assumptions: z.array(mediumTextSchema).max(15),
    evidence: z.array(evidenceSchema).max(LIMITS.evidenceItems),
    alternatives: z.array(alternativeSchema).max(5).optional(),
  })
  .strict();

function validateRecommendationCore(
  recommendation: z.infer<typeof recommendationDraftObjectSchema>,
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  (recommendation.alternatives ?? []).forEach((alternative, index) => {
    if (alternative.serviceId === recommendation.serviceId) {
      addContractIssue(ctx, ["alternatives", index, "serviceId"], "An alternative cannot repeat the recommended serviceId");
    }
    if (seen.has(alternative.serviceId)) {
      addContractIssue(ctx, ["alternatives", index, "serviceId"], `Duplicate alternative serviceId "${alternative.serviceId}"`);
    }
    seen.add(alternative.serviceId);
  });
}

/**
 * Undecided recommendation proposal returned by the strategy agent. Lives in
 * step 3 suggestions until the client accepts or rejects it.
 */
export const recommendationDraftSchema = recommendationDraftObjectSchema.superRefine((recommendation, ctx) => {
  validateRecommendationCore(recommendation, ctx);
});
export type RecommendationDraft = z.infer<typeof recommendationDraftSchema>;

/**
 * Decided recommendation stored in step 3 answers. `decision` is accepted or
 * rejected; nothing is persisted as a decided recommendation without a choice.
 */
export const recommendationSchema = recommendationDraftObjectSchema
  .extend({ decision: recommendationDecisionSchema })
  .strict()
  .superRefine((recommendation, ctx) => {
    validateRecommendationCore(recommendation, ctx);
  });
export type Recommendation = z.infer<typeof recommendationSchema>;

function validateUniqueServiceIds(
  list: ReadonlyArray<{ serviceId: string }>,
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  list.forEach((item, index) => {
    if (seen.has(item.serviceId)) {
      addContractIssue(ctx, [index, "serviceId"], `Duplicate serviceId "${item.serviceId}"`);
    }
    seen.add(item.serviceId);
  });
}

/** Bounded list of undecided recommendation proposals (step 3 suggestions). */
export const recommendationDraftListSchema = z
  .array(recommendationDraftSchema)
  .max(LIMITS.listItems)
  .superRefine((list, ctx) => validateUniqueServiceIds(list, ctx));

/** Bounded list of decided recommendations (review snapshot: accepted only). */
export const recommendationListSchema = z
  .array(recommendationSchema)
  .max(LIMITS.listItems)
  .superRefine((list, ctx) => validateUniqueServiceIds(list, ctx));

/** Step 3 answer: decided recommendations (accepted and/or rejected). */
export const recommendationSetSchema = z
  .object({
    schemaVersion: schemaVersionSchema,
    recommendations: recommendationListSchema,
  })
  .strict();
export type RecommendationSet = z.infer<typeof recommendationSetSchema>;

/** A named risk with optional mitigation. */
export const riskSchema = z
  .object({
    description: mediumTextSchema,
    severity: severityLevelSchema,
    mitigation: mediumTextSchema.optional(),
  })
  .strict();
export type Risk = z.infer<typeof riskSchema>;

/** Step 4 readiness assessment: level, rationale, risks, prerequisites and scope. */
export const readinessAssessmentSchema = z
  .object({
    level: readinessLevelSchema,
    rationale: mediumTextSchema,
    risks: z.array(riskSchema).max(10),
    prerequisites: z.array(shortTextSchema).max(10),
    scope: z
      .object({
        included: z.array(mediumTextSchema).max(10),
        excluded: z.array(mediumTextSchema).max(10),
      })
      .strict(),
  })
  .strict();
export type ReadinessAssessment = z.infer<typeof readinessAssessmentSchema>;

const strategyBriefObjectSchema = z
  .object({
    schemaVersion: schemaVersionSchema,
    executiveSummary: mediumTextSchema,
    selectedServiceIds: z.array(serviceIdSchema).min(1).max(10),
    readiness: readinessAssessmentSchema,
    roadmap: roadmapSchema,
    nextAction: shortTextSchema,
    assumptions: z.array(mediumTextSchema).max(15),
  })
  .strict();

/**
 * Step 4 answer: the reviewed strategy brief with readiness, scope, risks,
 * roadmap preview and the selected (accepted) services. Phase `serviceIds`
 * and success-criterion `serviceId` values must reference a selected service.
 */
export const strategyBriefSchema = strategyBriefObjectSchema.superRefine((brief, ctx) => {
  const selected = new Set<string>();
  brief.selectedServiceIds.forEach((serviceId, index) => {
    if (selected.has(serviceId)) {
      addContractIssue(ctx, ["selectedServiceIds", index], `Duplicate selected serviceId "${serviceId}"`);
    }
    selected.add(serviceId);
  });

  brief.roadmap.phases.forEach((phase, phaseIndex) => {
    (phase.serviceIds ?? []).forEach((serviceId, serviceIndex) => {
      if (!selected.has(serviceId)) {
        addContractIssue(
          ctx,
          ["roadmap", "phases", phaseIndex, "serviceIds", serviceIndex],
          `Service "${serviceId}" is not in selectedServiceIds`,
        );
      }
    });
  });

  brief.roadmap.successCriteria.forEach((criterion, index) => {
    if (criterion.serviceId !== undefined && !selected.has(criterion.serviceId)) {
      addContractIssue(
        ctx,
        ["roadmap", "successCriteria", index, "serviceId"],
        `Service "${criterion.serviceId}" is not in selectedServiceIds`,
      );
    }
  });
});
export type StrategyBrief = z.infer<typeof strategyBriefSchema>;
