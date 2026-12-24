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
 * `amo-strategy-plan` workflow, re-checks the workspace for concurrent edits
 * and persists only a draft brief.
 */
import { createTool } from "@mastra/core/tools";
import type { RequestContext } from "@mastra/core/request-context";
import { z } from "zod";
import {
  businessProfileSchema,
  diagnosticsSchema,
  serviceIdSchema,
  type BusinessProfile,
  type Diagnostics,
} from "@/lib/contracts";
import {
  StrategyPlanError,
  StrategyWorkspaceConflictError,
  catalogSummary,
  emptyStrategyWorkspaceState,
  rankServices,
  resolveStrategyRequestContext,
  toolError,
  validateSelection,
  type StrategyToolError,
  type StrategyWorkspaceState,
  type StrategyWorkspaceStore,
} from "@/mastra/strategy";
import {
  strategyPlanOutputSchema,
  strategyPlanWorkflow,
  type StrategyPlanOutput,
} from "@/mastra/workflows/strategy-workflow";
import {
  generateStrategyBriefOutputSchema,
  getBusinessProfileOutputSchema,
  getServiceCatalogOutputSchema,
  recommendServicesOutputSchema,
  saveDiagnosticsOutputSchema,
  updateBusinessProfileOutputSchema,
} from "./strategy-tool-schemas";

function nowIso(): string {
  return new Date().toISOString();
}

async function loadState(store: StrategyWorkspaceStore, userId: string): Promise<StrategyWorkspaceState> {
  return (await store.get(userId)) ?? emptyStrategyWorkspaceState();
}

function planErrorToToolError(error: unknown, fallbackMessage: string): StrategyToolError {
  if (error instanceof StrategyPlanError) return toolError(error.code, error.message);
  if (error instanceof StrategyWorkspaceConflictError) {
    return toolError(
      "STALE_WORKSPACE",
      "The workspace changed while this update was being saved. Re-read the saved profile, diagnostics and recommendations, then retry.",
    );
  }
  return toolError("INTERNAL", fallbackMessage);
}

/** Build the next workspace state: bump revision + timestamp, then apply changes. */
function advanceState(
  current: StrategyWorkspaceState,
  changes: Partial<StrategyWorkspaceState>,
): StrategyWorkspaceState {
  return { ...current, ...changes, revision: current.revision + 1, updatedAt: nowIso() };
}

/** Read a user's workspace; ok even when nothing is saved yet. */
export const getBusinessProfileTool = createTool({
  id: "get-business-profile",
  description:
    "Read the signed-in customer's saved business profile and diagnostics, the catalog services already proposed, and whether a draft strategy brief exists. Call this first so you do not ask for saved information; identity comes from the server session, never from arguments.",
  inputSchema: z.strictObject({}),
  outputSchema: getBusinessProfileOutputSchema,
  execute: async (_input, context) => {
    const resolved = resolveStrategyRequestContext(context?.requestContext);
    if (!resolved.ok) return resolved.error;
    const state = await loadState(resolved.context.store, resolved.context.user.id);
    return {
      ok: true as const,
      profile: state.profile,
      diagnostics: state.diagnostics,
      proposedServiceIds: state.recommendations.map((recommendation) => recommendation.serviceId),
      hasStrategyBrief: state.strategyBrief !== null,
    };
  },
});

/**
 * Save the complete contract-shaped business profile for the signed-in user.
 * Changing the profile invalidates derived recommendations and draft briefs.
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
      const current = await loadState(store, user.id);
      const next = advanceState(current, {
        profile,
        recommendations: [],
        selectedServiceIds: [],
        strategyBrief: null,
      });
      await store.set(user.id, next, current.revision);
      return { ok: true as const, profile, resetDerived: true as const };
    } catch (error) {
      return planErrorToToolError(error, "The business profile could not be saved. Check the profile fields and retry.");
    }
  },
});

/** Read the fixed five-service AMO catalog. */
export const getServiceCatalogTool = createTool({
  id: "get-service-catalog",
  description:
    "Read the approved AMO service catalog (AI website assistant, WhatsApp lead qualification and follow-up, CRM integration, appointment scheduling, performance dashboard). Only these services may be recommended or selected.",
  inputSchema: z.strictObject({}),
  outputSchema: getServiceCatalogOutputSchema,
  execute: (_input, context) => {
    const resolved = resolveStrategyRequestContext(context?.requestContext);
    if (!resolved.ok) return Promise.resolve(resolved.error);
    return Promise.resolve({ ok: true as const, services: catalogSummary() });
  },
});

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
      const current = await loadState(store, user.id);
      const next = advanceState(current, {
        diagnostics,
        recommendations: [],
        selectedServiceIds: [],
        strategyBrief: null,
      });
      await store.set(user.id, next, current.revision);
      return { ok: true as const, diagnostics, resetDerived: true as const };
    } catch (error) {
      return planErrorToToolError(error, "The diagnostics could not be saved. Check the diagnostic fields and retry.");
    }
  },
});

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
      const current = await loadState(store, user.id);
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
      const next = advanceState(current, {
        recommendations,
        selectedServiceIds: [],
        strategyBrief: null,
      });
      await store.set(user.id, next, current.revision);
      return { ok: true as const, recommendations, catalogOnly: true as const, undecided: true as const };
    } catch (error) {
      return planErrorToToolError(
        error,
        "Services could not be recommended from the saved data. Check the profile and diagnostics and retry.",
      );
    }
  },
});

interface BriefWorkspace {
  state: StrategyWorkspaceState;
  profile: BusinessProfile;
  diagnostics: Diagnostics;
}

type BriefWorkspaceResult =
  | { ok: true; workspace: BriefWorkspace }
  | { ok: false; error: StrategyToolError };

async function readWorkspaceForBrief(store: StrategyWorkspaceStore, userId: string): Promise<BriefWorkspaceResult> {
  const state = await loadState(store, userId);
  const { profile, diagnostics } = state;
  if (profile === null) {
    return {
      ok: false,
      error: toolError(
        "PROFILE_REQUIRED",
        "No business profile is saved yet. Save the profile and diagnostics, then generate recommendations before building a brief.",
      ),
    };
  }
  if (diagnostics === null) {
    return {
      ok: false,
      error: toolError(
        "DIAGNOSTICS_REQUIRED",
        "No diagnostics are saved yet. Save diagnostics and generate recommendations before building a brief.",
      ),
    };
  }
  if (state.recommendations.length === 0) {
    return {
      ok: false,
      error: toolError(
        "RECOMMENDATIONS_REQUIRED",
        "No recommendations are saved yet. Call recommendServices first; the customer may only select services that were proposed.",
      ),
    };
  }
  return { ok: true, workspace: { state, profile, diagnostics } };
}

type PlanResult = { ok: true; plan: StrategyPlanOutput } | { ok: false; error: StrategyToolError };

async function runPlanWorkflow(
  profile: BusinessProfile,
  diagnostics: Diagnostics,
  selectedServiceIds: string[],
  requestContext?: RequestContext,
): Promise<PlanResult> {
  const run = await strategyPlanWorkflow.createRun();
  const result = await run.start({
    inputData: { profile, diagnostics, selectedServiceIds, generatedAt: nowIso() },
    ...(requestContext ? { requestContext } : {}),
  });
  if (result.status !== "success") {
    return {
      ok: false,
      error: toolError(
        "INTERNAL",
        "The strategy plan could not be generated. Review the saved profile, diagnostics and selected services, then try again.",
      ),
    };
  }
  return { ok: true, plan: strategyPlanOutputSchema.parse(result.result) };
}

function workspaceFingerprint(state: StrategyWorkspaceState): string {
  return JSON.stringify({
    revision: state.revision,
    profile: state.profile,
    diagnostics: state.diagnostics,
    recommendations: state.recommendations,
    selectedServiceIds: state.selectedServiceIds,
    strategyBrief: state.strategyBrief,
  });
}

/**
 * Persist the draft only if the workspace still matches the snapshot the plan
 * was built from. A concurrent profile/diagnostics save or another brief
 * generation yields `STALE_WORKSPACE` instead of overwriting newer state.
 */
type CommitResult = { ok: true } | { ok: false; error: StrategyToolError };

async function saveBriefDraft(
  store: StrategyWorkspaceStore,
  userId: string,
  before: StrategyWorkspaceState,
  plan: StrategyPlanOutput,
): Promise<CommitResult> {
  const latest = await loadState(store, userId);
  if (workspaceFingerprint(latest) !== workspaceFingerprint(before)) {
    return {
      ok: false,
      error: toolError(
        "STALE_WORKSPACE",
        "The workspace changed while the brief was being generated. Re-read the saved profile, diagnostics and recommendations, then ask the customer to confirm the selection again.",
      ),
    };
  }
  const next = advanceState(latest, {
    recommendations: plan.recommendations,
    selectedServiceIds: plan.strategyBrief.selectedServiceIds,
    strategyBrief: plan.strategyBrief,
  });
  await store.set(userId, next, latest.revision);
  return { ok: true };
}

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
      const workspace = await readWorkspaceForBrief(store, user.id);
      if (!workspace.ok) return workspace.error;
      const selected = validateSelection(selectedServiceIds, workspace.workspace.state.recommendations);
      const generated = await runPlanWorkflow(
        workspace.workspace.profile,
        workspace.workspace.diagnostics,
        selected,
        context?.requestContext,
      );
      if (!generated.ok) return generated.error;
      const commit = await saveBriefDraft(store, user.id, workspace.workspace.state, generated.plan);
      if (!commit.ok) return commit.error;
      const { plan } = generated;
      return {
        ok: true as const,
        strategyBrief: plan.strategyBrief,
        roadmap: plan.roadmap,
        selectedServiceIds: plan.strategyBrief.selectedServiceIds,
        approvalRequired: true as const,
        status: "draft" as const,
      };
    } catch (error) {
      return planErrorToToolError(error, "The strategy brief could not be generated. Review the saved data and retry.");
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
