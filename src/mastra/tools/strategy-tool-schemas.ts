/**
 * AMO 2027 — strict Zod input/output schemas for the strategy tools.
 *
 * Output schemas are success/error unions: every expected failure is a typed,
 * model-safe value that still validates, so Mastra's output validation never
 * turns a domain error into an opaque tool error. Contract schemas are reused
 * directly (`businessProfileSchema`, `diagnosticsSchema`, ...) so there is one
 * validator for persisted shapes.
 */
import { z } from "zod";
import {
  businessProfileSchema,
  diagnosticsSchema,
  effortLevelSchema,
  impactLevelSchema,
  mediumTextSchema,
  readinessLevelSchema,
  recommendationDraftListSchema,
  roadmapSchema,
  serviceIdSchema,
  shortTextSchema,
  strategyBriefSchema,
} from "@/lib/contracts";
import { strategyToolErrorSchema } from "@/mastra/strategy/errors";

export const catalogServiceSchema = z.strictObject({
  id: serviceIdSchema,
  name: shortTextSchema,
  summary: mediumTextSchema,
  capabilities: z.array(shortTextSchema).min(1).max(10),
  phase: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  impact: impactLevelSchema,
  effort: effortLevelSchema,
  readiness: readinessLevelSchema,
  prerequisites: z.array(shortTextSchema).max(10),
});

export const getBusinessProfileOutputSchema = z.union([
  z.strictObject({
    ok: z.literal(true),
    profile: businessProfileSchema.nullable(),
    diagnostics: diagnosticsSchema.nullable(),
    proposedServiceIds: z.array(serviceIdSchema).max(30),
    hasStrategyBrief: z.boolean(),
  }),
  strategyToolErrorSchema,
]);

export const updateBusinessProfileOutputSchema = z.union([
  z.strictObject({
    ok: z.literal(true),
    profile: businessProfileSchema,
    resetDerived: z.literal(true),
  }),
  strategyToolErrorSchema,
]);

export const saveDiagnosticsOutputSchema = z.union([
  z.strictObject({
    ok: z.literal(true),
    diagnostics: diagnosticsSchema,
    resetDerived: z.literal(true),
  }),
  strategyToolErrorSchema,
]);

export const getServiceCatalogOutputSchema = z.union([
  z.strictObject({
    ok: z.literal(true),
    services: z.array(catalogServiceSchema),
  }),
  strategyToolErrorSchema,
]);

export const recommendServicesOutputSchema = z.union([
  z.strictObject({
    ok: z.literal(true),
    recommendations: recommendationDraftListSchema,
    catalogOnly: z.literal(true),
    undecided: z.literal(true),
  }),
  strategyToolErrorSchema,
]);

export const generateStrategyBriefOutputSchema = z.union([
  z.strictObject({
    ok: z.literal(true),
    strategyBrief: strategyBriefSchema,
    roadmap: roadmapSchema,
    selectedServiceIds: z.array(serviceIdSchema).min(1).max(10),
    approvalRequired: z.literal(true),
    status: z.literal("draft"),
  }),
  strategyToolErrorSchema,
]);
