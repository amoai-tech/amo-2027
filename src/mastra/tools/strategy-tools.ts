/**
 * AMO 2027 — deterministic tools for the `amo-strategy-agent`.
 *
 * Every tool is strict-Zod validated on input and output, resolves the user
 * ONLY from server `RequestContext`, and returns a safe typed error instead of
 * throwing or leaking internals. No tool accepts an owner id, an accepted
 * recommendation decision, or an approval flag; no tool calls a model, the
 * network or the database (the workspace store is injected per request).
 *
 * Flow: getBusinessProfile → updateBusinessProfile → saveDiagnostics →
 * recommendServices → (customer explicitly selects services) →
 * generateStrategyBrief. `generateStrategyBrief` runs the native
 * `amo-strategy-plan` workflow and persists only a draft brief.
 */
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import {
  businessProfileSchema,
  diagnosticsSchema,
  effortLevelSchema,
  impactLevelSchema,
  readinessLevelSchema,
  recommendationDraftListSchema,
  roadmapSchema,
  serviceIdSchema,
  shortTextSchema,
  strategyBriefSchema,
  mediumTextSchema,
} from "@/lib/contracts";
import {
  catalogSummary,
  rankServices,
  validateSelection,
} from "@/mastra/strategy/catalog";
import {
  StrategyPlanError,
  strategyToolErrorSchema,
  toolError,
  type StrategyToolError,
} from "@/mastra/strategy/errors";
import {
  emptyStrategyWorkspaceState,
  resolveStrategyRequestContext,
  type StrategyWorkspaceState,
} from "@/mastra/strategy/state";
import {
  strategyPlanOutputSchema,
  strategyPlanWorkflow,
} from "@/mastra/workflows/strategy-workflow";

function nowIso(): string {
  return new Date().toISOString();
}

function loadState(store: { get(userId: string): StrategyWorkspaceState | undefined }, userId: string): StrategyWorkspaceState {
  return store.get(userId) ?? emptyStrategyWorkspaceState();
}

const catalogServiceSchema = z.strictObject({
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

const getBusinessProfileOutputSchema = z.union([
  z.strictObject({
    ok: z.literal(true),
    profile: businessProfileSchema.nullable(),
    diagnostics: diagnosticsSchema.nullable(),
    proposedServiceIds: z.array(serviceIdSchema).max(30),
    hasStrategyBrief: z.boolean(),
  }),
  strategyToolErrorSchema,
]);

/**
 * Read the signed-in customer's saved profile, diagnostics, proposal ids and
 * whether a draft brief exists. No input: identity comes from RequestContext.
 */
export const getBusinessProfileTool = createTool({
  id: "get-business-profile",
  description:
    "Read the signed-in customer's saved business profile and diagnostics, the catalog services already proposed, and whether a draft strategy brief exists. Call this first so you do not ask for saved information; identity comes from the server session, never from arguments.",
  inputSchema: z.strictObject({}),
  outputSchema: getBusinessProfileOutputSchema,
  execute: async (_input, context) => {
    const resolved = resolveStrategyRequestContext(context?.requestContext);
    if (!resolved.ok) return resolved.error;
    const state = loadState(resolved.context.store, resolved.context.user.id);
    return {
      ok: true as const,
      profile: state.profile,
      diagnostics: state.diagnostics,
      proposedServiceIds: state.recommendations.map((recommendation) => recommendation.serviceId),
      hasStrategyBrief: state.strategyBrief !== null,
    };
  },
});

const updateBusinessProfileOutputSchema = z.union([
  z.strictObject({
    ok: z.literal(true),
    profile: businessProfileSchema,
    resetDerived: z.literal(true),
  }),
  strategyToolErrorSchema,
]);

/**
 * Save the complete contract-shaped business profile for the signed-in user.
 * Takes the full profile (read it first, then send the updated contract) so the
 * contracts remain the single validator. Changing the profile invalidates any
 * previously derived recommendations and draft brief.
 */
export const updateBusinessProfileTool = createTool({
  id: "update-business-profile",
  description:
    "Save the signed-in customer's complete business profile. Read the current profile first and send the full contract-shaped object; mark unknown facts as unknown/null instead of guessing. This invalidates earlier recommendations and strategy brief drafts.",
  inputSchema: z.strictObject({ profile: businessProfileSchema }),
  outputSchema: updateBusinessProfileOutputSchema,
  execute: async ({ profile }, context) => {
    const resolved = resolveStrategyRequestContext(context?.requestContext);
    if (!resolved.ok) return resolved.error;
    try {
      const { store, user } = resolved.context;
      const current = loadState(store, user.id);
      const next: StrategyWorkspaceState = {
        ...current,
        profile,
        recommendations: [],
        selectedServiceIds: [],
        strategyBrief: null,
        updatedAt: nowIso(),
      };
      store.set(user.id, next);
      return { ok: true as const, profile: next.profile!, resetDerived: true as const };
    } catch {
      return toolError("INTERNAL", "The business profile could not be saved. Check the profile fields and retry.");
    }
  },
});

const saveDiagnosticsOutputSchema = z.union([
  z.strictObject({
    ok: z.literal(true),
    diagnostics: diagnosticsSchema,
    resetDerived: z.literal(true),
  }),
  strategyToolErrorSchema,
]);

/**
 * Save the contract-shaped diagnostics for the signed-in user. Changing
 * diagnostics invalidates earlier recommendations and draft briefs.
 */
export const saveDiagnosticsTool = createTool({
  id: "save-diagnostics",
  description:
    "Save the signed-in customer's diagnostics: goals, pain points, current tools, enquiry volume, budget in integer minor units with a 3-letter currency, constraints, readiness and explicit unknowns. Changing diagnostics invalidates earlier recommendations and strategy brief drafts.",
  inputSchema: z.strictObject({ diagnostics: diagnosticsSchema }),
  outputSchema: saveDiagnosticsOutputSchema,
  execute: async ({ diagnostics }, context) => {
    const resolved = resolveStrategyRequestContext(context?.requestContext);
    if (!resolved.ok) return resolved.error;
    try {
      const { store, user } = resolved.context;
      const current = loadState(store, user.id);
      const next: StrategyWorkspaceState = {
        ...current,
        diagnostics,
        recommendations: [],
        selectedServiceIds: [],
        strategyBrief: null,
        updatedAt: nowIso(),
      };
      store.set(user.id, next);
      return { ok: true as const, diagnostics: next.diagnostics!, resetDerived: true as const };
    } catch {
      return toolError("INTERNAL", "The diagnostics could not be saved. Check the diagnostic fields and retry.");
    }
  },
});

const getServiceCatalogOutputSchema = z.union([
  z.strictObject({
    ok: z.literal(true),
    services: z.array(catalogServiceSchema),
  }),
  strategyToolErrorSchema,
]);

/** Read the fixed five-service AMO catalog. */
export const getServiceCatalogTool = createTool({
  id: "get-service-catalog",
  description:
    "Read the approved AMO service catalog (AI website assistant, WhatsApp lead qualification and follow-up, CRM integration, appointment scheduling, performance dashboard). Only these services may be recommended or selected.",
  inputSchema: z.strictObject({}),
  outputSchema: getServiceCatalogOutputSchema,
  execute: async (_input, context) => {
    const resolved = resolveStrategyRequestContext(context?.requestContext);
    if (!resolved.ok) return resolved.error;
    return { ok: true as const, services: catalogSummary() };
  },
});

const recommendServicesOutputSchema = z.union([
  z.strictObject({
    ok: z.literal(true),
    recommendations: recommendationDraftListSchema,
    catalogOnly: z.literal(true),
    undecided: z.literal(true),
  }),
  strategyToolErrorSchema,
]);

/**
 * Deterministically rank catalog services from the saved profile + diagnostics.
 * Returns undecided proposals only; it never accepts, rejects or approves one.
 */
export const recommendServicesTool = createTool({
  id: "recommend-services",
  description:
    "Deterministically rank services from the approved AMO catalog using the saved profile and diagnostics. Returns undecided recommendation proposals with rationale, impact, effort, readiness and assumptions. It never accepts or approves a service; the customer chooses which proposals to take forward.",
  inputSchema: z.strictObject({}),
  outputSchema: recommendServicesOutputSchema,
  execute: async (_input, context) => {
    const resolved = resolveStrategyRequestContext(context?.requestContext);
    if (!resolved.ok) return resolved.error;
    try {
      const { store, user } = resolved.context;
      const current = loadState(store, user.id);
      if (current.profile === null) {
        return toolError(
          "PROFILE_REQUIRED",
          "No business profile is saved yet. Ask for the agency's profile details and save the profile before recommending services.",
        );
      }
      if (current.diagnostics === null) {
        return toolError(
          "DIAGNOSTICS_REQUIRED",
          "No diagnostics are saved yet. Ask about goals, pain points, current tools, volume and readiness, then save diagnostics before recommending services.",
        );
      }
      const recommendations = rankServices(current.profile, current.diagnostics);
      if (recommendations.length === 0) {
        return toolError(
          "NO_RECOMMENDATION",
          "No catalog service matched the saved diagnostics. Ask about missed enquiries, viewings or bookings, website questions, manual follow-up and reporting before trying again.",
        );
      }
      const next: StrategyWorkspaceState = {
        ...current,
        recommendations,
        selectedServiceIds: [],
        strategyBrief: null,
        updatedAt: nowIso(),
      };
      store.set(user.id, next);
      return {
        ok: true as const,
        recommendations: next.recommendations,
        catalogOnly: true as const,
        undecided: true as const,
      };
    } catch (error) {
      if (error instanceof StrategyPlanError) return toolError(error.code, error.message);
      return toolError("INTERNAL", "Services could not be recommended from the saved data. Check the profile and diagnostics and retry.");
    }
  },
});

const generateStrategyBriefOutputSchema = z.union([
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

/**
 * Generate the draft strategy brief + phased roadmap for services the customer
 * explicitly selected. Runs `amo-strategy-plan`; only a draft is persisted and
 * no approval/acceptance state is created.
 */
export const generateStrategyBriefTool = createTool({
  id: "generate-strategy-brief",
  description:
    "Generate a draft strategy brief and phased roadmap for services the customer EXPLICITLY selected from the current recommendations. Pass only ids the customer chose; never guess, never pass services that were not proposed, and never treat this draft as approval. The brief still requires explicit customer approval in the wizard review step.",
  inputSchema: z.strictObject({
    selectedServiceIds: z.array(serviceIdSchema).min(1).max(10),
  }),
  outputSchema: generateStrategyBriefOutputSchema,
  execute: async ({ selectedServiceIds }, context) => {
    const resolved = resolveStrategyRequestContext(context?.requestContext);
    if (!resolved.ok) return resolved.error;
    try {
      const { store, user } = resolved.context;
      const current = loadState(store, user.id);
      if (current.profile === null) {
        return toolError(
          "PROFILE_REQUIRED",
          "No business profile is saved yet. Save the profile and diagnostics, then generate recommendations before building a brief.",
        );
      }
      if (current.diagnostics === null) {
        return toolError(
          "DIAGNOSTICS_REQUIRED",
          "No diagnostics are saved yet. Save diagnostics and generate recommendations before building a brief.",
        );
      }
      if (current.recommendations.length === 0) {
        return toolError(
          "RECOMMENDATIONS_REQUIRED",
          "No recommendations are saved yet. Call recommendServices first; the customer may only select services that were proposed.",
        );
      }
      // Pre-validate against the saved proposals for a clear safe error; the
      // workflow re-validates against freshly ranked proposals as defence in depth.
      const selected = validateSelection(selectedServiceIds, current.recommendations);

      const generatedAt = nowIso();
      const run = await strategyPlanWorkflow.createRun();
      const result = await run.start({
        inputData: {
          profile: current.profile,
          diagnostics: current.diagnostics,
          selectedServiceIds: selected,
          generatedAt,
        },
        ...(context?.requestContext ? { requestContext: context.requestContext } : {}),
      });
      if (result.status !== "success") {
        return toolError(
          "INTERNAL",
          "The strategy plan could not be generated. Review the saved profile, diagnostics and selected services, then try again.",
        );
      }
      const plan = strategyPlanOutputSchema.parse(result.result);
      const next: StrategyWorkspaceState = {
        ...current,
        recommendations: plan.recommendations,
        selectedServiceIds: plan.strategyBrief.selectedServiceIds,
        strategyBrief: plan.strategyBrief,
        updatedAt: nowIso(),
      };
      store.set(user.id, next);
      return {
        ok: true as const,
        strategyBrief: plan.strategyBrief,
        roadmap: plan.roadmap,
        selectedServiceIds: plan.strategyBrief.selectedServiceIds,
        approvalRequired: true as const,
        status: "draft" as const,
      };
    } catch (error) {
      if (error instanceof StrategyPlanError) return toolError(error.code, error.message);
      return toolError("INTERNAL", "The strategy brief could not be generated. Review the saved data and retry.");
    }
  },
});

/**
 * Tool set exposed to `amo-strategy-agent`. Keys are the names the model calls;
 * ids (kebab-case) are Mastra's stable tool identifiers.
 */
export const strategyTools = {
  getBusinessProfile: getBusinessProfileTool,
  updateBusinessProfile: updateBusinessProfileTool,
  getServiceCatalog: getServiceCatalogTool,
  saveDiagnostics: saveDiagnosticsTool,
  recommendServices: recommendServicesTool,
  generateStrategyBrief: generateStrategyBriefTool,
};

export const STRATEGY_TOOL_NAMES = Object.keys(strategyTools) as Array<keyof typeof strategyTools>;

export type { StrategyToolError };
