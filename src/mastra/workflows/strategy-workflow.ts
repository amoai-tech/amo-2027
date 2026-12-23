/**
 * AMO 2027 — deterministic strategy plan workflow.
 *
 * Native Mastra workflow used by the `generateStrategyBrief` tool. It performs
 * the three deterministic stages in order and validates every intermediate
 * artifact against `src/lib/contracts`:
 *
 *   1. rank-services  — catalog-only, undecided recommendation proposals.
 *   2. build-roadmap  — 2–3 phase roadmap for the customer-selected services.
 *   3. assemble-brief — step-4 strategy brief around that roadmap.
 *
 * No model is called here. The agent remains responsible for gathering the
 * profile/diagnostics and for relaying the customer's explicit service choice;
 * the workflow only computes and validates. Approval is never performed by the
 * workflow — the brief is a draft for the wizard's review/approval RPC.
 */
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import {
  businessProfileSchema,
  diagnosticsSchema,
  isoDateTimeSchema,
  recommendationDraftListSchema,
  roadmapSchema,
  serviceIdSchema,
  strategyBriefSchema,
} from "@/lib/contracts";
import {
  assembleStrategyBrief,
  buildRoadmap,
  rankServices,
  validateSelection,
} from "@/mastra/strategy";

/** Input for the plan workflow: validated contracts + explicit customer selection. */
export const strategyPlanInputSchema = z
  .object({
    profile: businessProfileSchema,
    diagnostics: diagnosticsSchema,
    selectedServiceIds: z.array(serviceIdSchema).min(1).max(10),
    generatedAt: isoDateTimeSchema,
  })
  .strict();
export type StrategyPlanInput = z.infer<typeof strategyPlanInputSchema>;

const rankedStepOutputSchema = z
  .object({
    profile: businessProfileSchema,
    diagnostics: diagnosticsSchema,
    selectedServiceIds: z.array(serviceIdSchema).min(1).max(10),
    generatedAt: isoDateTimeSchema,
    recommendations: recommendationDraftListSchema,
  })
  .strict();

const roadmapStepOutputSchema = z
  .object({
    profile: businessProfileSchema,
    diagnostics: diagnosticsSchema,
    selectedServiceIds: z.array(serviceIdSchema).min(1).max(10),
    recommendations: recommendationDraftListSchema,
    roadmap: roadmapSchema,
  })
  .strict();

/** Output of the plan workflow: proposals, roadmap and draft strategy brief. */
export const strategyPlanOutputSchema = z
  .object({
    recommendations: recommendationDraftListSchema,
    roadmap: roadmapSchema,
    strategyBrief: strategyBriefSchema,
  })
  .strict();
export type StrategyPlanOutput = z.infer<typeof strategyPlanOutputSchema>;

const rankServicesStep = createStep({
  id: "rank-services",
  description: "Rank catalog services for the saved profile and diagnostics as undecided proposals",
  inputSchema: strategyPlanInputSchema,
  outputSchema: rankedStepOutputSchema,
  execute: ({ inputData }) => {
    const profile = businessProfileSchema.parse(inputData.profile);
    const diagnostics = diagnosticsSchema.parse(inputData.diagnostics);
    const recommendations = rankServices(profile, diagnostics);
    // Only services that were actually proposed may be selected; unknown ids
    // and non-proposed catalog services fail the run here.
    const selectedServiceIds = validateSelection(inputData.selectedServiceIds, recommendations);
    return Promise.resolve({
      profile,
      diagnostics,
      selectedServiceIds,
      generatedAt: inputData.generatedAt,
      recommendations,
    });
  },
});

const buildRoadmapStep = createStep({
  id: "build-roadmap",
  description: "Build the phased roadmap for the customer-selected services",
  inputSchema: rankedStepOutputSchema,
  outputSchema: roadmapStepOutputSchema,
  execute: ({ inputData }) => {
    const roadmap = buildRoadmap({
      profile: inputData.profile,
      diagnostics: inputData.diagnostics,
      selectedServiceIds: inputData.selectedServiceIds,
      generatedAt: inputData.generatedAt,
      recommendations: inputData.recommendations,
    });
    return Promise.resolve({
      profile: inputData.profile,
      diagnostics: inputData.diagnostics,
      selectedServiceIds: inputData.selectedServiceIds,
      recommendations: inputData.recommendations,
      roadmap,
    });
  },
});

const assembleBriefStep = createStep({
  id: "assemble-brief",
  description: "Assemble the draft strategy brief and readiness assessment around the roadmap",
  inputSchema: roadmapStepOutputSchema,
  outputSchema: strategyPlanOutputSchema,
  execute: ({ inputData }) => {
    const strategyBrief = assembleStrategyBrief({
      profile: inputData.profile,
      diagnostics: inputData.diagnostics,
      selectedServiceIds: inputData.selectedServiceIds,
      roadmap: inputData.roadmap,
      recommendations: inputData.recommendations,
    });
    return Promise.resolve({
      recommendations: inputData.recommendations,
      roadmap: inputData.roadmap,
      strategyBrief,
    });
  },
});

/**
 * `amo-strategy-plan` — rank → roadmap → brief. Registered in `src/mastra`.
 * Callers must supply a validated profile/diagnostics and the customer's
 * explicit `selectedServiceIds`; the workflow fails closed on any other input.
 */
export const strategyPlanWorkflow = createWorkflow({
  id: "amo-strategy-plan",
  description:
    "Deterministic AMO strategy plan: rank catalog services, build a phased roadmap for the customer's selection, and assemble a draft strategy brief.",
  inputSchema: strategyPlanInputSchema,
  outputSchema: strategyPlanOutputSchema,
})
  .then(rankServicesStep)
  .then(buildRoadmapStep)
  .then(assembleBriefStep)
  .commit();
