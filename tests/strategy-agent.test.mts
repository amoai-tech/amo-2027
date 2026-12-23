/**
 * AMO 2027 — offline tests for the native Mastra AI Strategy Agent.
 *
 * Everything here runs without network, paid inference, a database or real
 * credentials: models are `MockLanguageModelV3` instances, the workspace store
 * is in-memory, and `globalThis.fetch` is replaced with a guard that fails the
 * test on any outbound request.
 *
 * Coverage: agent identity/instructions, RequestContext identity (no client
 * owner ids, cross-user isolation), strict tool input/output validation,
 * catalog-only real-estate recommendations, contract-valid roadmap/brief,
 * deterministic workflow output, draft-only/no-auto-approval, invalid AI
 * output rejection and safe tool errors.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { RequestContext } from "@mastra/core/request-context";
import { MockLanguageModelV3 } from "ai/test";
import { createMockModel } from "@mastra/core/test-utils/llm-mock";
import {
  businessProfileSchema,
  diagnosticsSchema,
  recommendationDraftListSchema,
  roadmapSchema,
  strategyBriefSchema,
} from "../src/lib/contracts/index.ts";
import {
  CATALOG_SERVICE_IDS,
  generateStrategyPlan,
  rankServices,
} from "../src/mastra/strategy/catalog.ts";
import {
  createInMemoryStrategyWorkspaceStore,
  createStrategyRequestContext,
  STRATEGY_USER_KEY,
  type StrategyWorkspaceStore,
} from "../src/mastra/strategy/state.ts";
import {
  STRATEGY_AGENT_ID,
  STRATEGY_AGENT_NAME,
  createStrategyAgent,
  strategyAgent,
} from "../src/mastra/agents/strategy-agent.ts";
import {
  STRATEGY_TOOL_NAMES,
  strategyTools,
} from "../src/mastra/tools/strategy-tools.ts";
import { strategyPlanWorkflow } from "../src/mastra/workflows/strategy-workflow.ts";
import { mastra } from "../src/mastra/index.ts";
import { createLocalAgents } from "../src/agent.ts";
import { makeRealEstateDiagnostics, makeRealEstateProfile } from "./fixtures/contracts/profiles.mts";

type Loose = Record<string, any>;

// Fail loudly if anything in this file tries to reach the network.
globalThis.fetch = (async () => {
  throw new Error("Network access is disabled in strategy-agent tests");
}) as typeof fetch;

const USER_A = "00000000-0000-4000-8000-000000000901";
const USER_B = "00000000-0000-4000-8000-000000000902";
const OTHER_OWNER = "00000000-0000-4000-8000-000000000903";

const REAL_ESTATE_SERVICE_ORDER = [
  "whatsapp-lead-qualification",
  "appointment-scheduling",
  "ai-website-assistant",
  "crm-integration",
  "performance-dashboard",
];

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function textResult(text: string) {
  return {
    content: [{ type: "text" as const, text }],
    finishReason: { unified: "stop" as const, raw: "stop" },
    usage: USAGE,
    warnings: [],
  };
}

function toolCallResult(toolName: string, input: unknown, toolCallId = "call-1") {
  return {
    content: [
      {
        type: "tool-call" as const,
        toolCallId,
        toolName,
        input: JSON.stringify(input),
      },
    ],
    finishReason: { unified: "tool-calls" as const, raw: "tool_calls" },
    usage: USAGE,
    warnings: [],
  };
}

function realEstateInputs() {
  return {
    profile: businessProfileSchema.parse(makeRealEstateProfile()),
    diagnostics: diagnosticsSchema.parse(makeRealEstateDiagnostics()),
  };
}

function sparseProfile(overrides: Loose = {}) {
  return businessProfileSchema.parse({
    schemaVersion: 1,
    company: { name: "Grey Rock Realty", website: null, description: "Independent real-estate agency." },
    industry: "Residential real estate agency",
    offerings: ["Home sales"],
    segments: ["First-time buyers"],
    geography: ["Halifax, Nova Scotia"],
    objectives: ["Grow listings"],
    unknowns: [],
    evidence: [],
    fieldConfirmation: {
      companyName: "confirmed",
      industry: "confirmed",
      offerings: "confirmed",
      segments: "confirmed",
      geography: "confirmed",
      objectives: "confirmed",
    },
    ...overrides,
  });
}

function sparseDiagnostics(overrides: Loose = {}) {
  return diagnosticsSchema.parse({
    schemaVersion: 1,
    goals: ["Respond to WhatsApp leads faster"],
    painPoints: ["Agents qualify leads manually"],
    currentTools: ["WhatsApp Business"],
    volume: null,
    budget: { currency: "CAD", minMinor: null, maxMinor: null },
    constraints: [],
    readiness: { level: "medium" },
    unknowns: [],
    ...overrides,
  });
}

function newStore(): StrategyWorkspaceStore {
  return createInMemoryStrategyWorkspaceStore();
}

function contextFor(store: StrategyWorkspaceStore, userId = USER_A): RequestContext {
  return createStrategyRequestContext({
    user: { id: userId, email: "owner@harbourview.example.com", name: "Avery Chen" },
    store,
  });
}

async function execTool(
  tool: { execute?: (input: any, context: any) => Promise<any> },
  input: unknown,
  requestContext?: RequestContext,
): Promise<any> {
  assert.ok(tool.execute, "tool.execute must be defined");
  return await tool.execute(input, { requestContext } as never);
}

/** Seed profile + diagnostics for a user through the real tools. */
async function seedWorkspace(
  store: StrategyWorkspaceStore,
  userId = USER_A,
  inputs: { profile: Loose; diagnostics: Loose } = realEstateInputs(),
): Promise<RequestContext> {
  const requestContext = contextFor(store, userId);
  const profileResult = await execTool(strategyTools.updateBusinessProfile, { profile: inputs.profile }, requestContext);
  assert.equal(profileResult.ok, true, `profile seed failed: ${JSON.stringify(profileResult)}`);
  const diagnosticsResult = await execTool(strategyTools.saveDiagnostics, { diagnostics: inputs.diagnostics }, requestContext);
  assert.equal(diagnosticsResult.ok, true, `diagnostics seed failed: ${JSON.stringify(diagnosticsResult)}`);
  return requestContext;
}

function collectKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
  } else if (value !== null && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      keys.add(key);
      collectKeys(nested, keys);
    }
  }
  return keys;
}

test("agent is one catalog-grounded AMO Strategy Agent with the full validated tool set", async () => {
  assert.equal(STRATEGY_AGENT_ID, "amo-strategy-agent");
  assert.equal(strategyAgent.id, "amo-strategy-agent");
  assert.equal(STRATEGY_AGENT_NAME, "AMO AI Strategy Agent");
  assert.equal(strategyAgent.name, "AMO AI Strategy Agent");

  const exposed = Object.keys(await strategyAgent.listTools()).sort();
  assert.deepEqual(exposed, [...STRATEGY_TOOL_NAMES].sort());
  assert.deepEqual(exposed, [
    "generateStrategyBrief",
    "getBusinessProfile",
    "getServiceCatalog",
    "recommendServices",
    "saveDiagnostics",
    "updateBusinessProfile",
  ]);

  // Catalog is exactly the five approved services; no specialist agents exist.
  assert.deepEqual([...CATALOG_SERVICE_IDS], REAL_ESTATE_SERVICE_ORDER);
  assert.equal(CATALOG_SERVICE_IDS.length, 5);

  const store = newStore();
  const requestContext = contextFor(store);
  const instructions = await strategyAgent.getInstructions({ requestContext });
  const prompt = typeof instructions === "string" ? instructions : JSON.stringify(instructions);
  // Real-estate journey + all five services are in the prompt.
  assert.match(prompt, /real-estate/i);
  for (const serviceId of REAL_ESTATE_SERVICE_ORDER) {
    assert.ok(prompt.includes(serviceId), `instructions should name catalog service ${serviceId}`);
  }
  // Core safety rules are explicit.
  assert.match(prompt, /Never approve, accept or reject a service/i);
  assert.match(prompt, /Never invent services, prices/i);
  assert.match(prompt, /Never invent evidence/i);
  assert.match(prompt, /Never ask for, accept, repeat or invent owner ids/i);
  assert.match(prompt, /server-verified user session is attached/i);
  assert.match(prompt, /capture goals, pain points/i);
  // No identity or owner id is leaked into instructions.
  assert.equal(prompt.includes(USER_A), false);

  // Without a verified user the prompt says tools will refuse; AG-UI page context is appended.
  const anonymous = await strategyAgent.getInstructions({});
  const anonymousPrompt = typeof anonymous === "string" ? anonymous : JSON.stringify(anonymous);
  assert.match(anonymousPrompt, /No verified user session is attached/i);

  const withPage = contextFor(newStore());
  withPage.set("ag-ui", {
    context: [{ description: "Current wizard step", value: "Step 2: diagnostics" }],
  });
  const pagePrompt = await strategyAgent.getInstructions({ requestContext: withPage });
  assert.ok((typeof pagePrompt === "string" ? pagePrompt : JSON.stringify(pagePrompt)).includes("Step 2: diagnostics"));
});

test("mastra registers both agents + the strategy workflow; the demo stays the default and the strategy agent is selectable", async () => {
  // Chosen default: `default` remains the weather demo; the Strategy Agent is
  // opt-in under its own id, so the existing page/Channel keep working.
  assert.equal(mastra.getAgent("default").id, "weather-agent");
  assert.equal(mastra.getAgent("amo-strategy-agent").id, "amo-strategy-agent");
  assert.equal(mastra.getWorkflow("amo-strategy-plan").id, "amo-strategy-plan");

  // The AG-UI local-agent registry exposes both and accepts a per-request
  // RequestContext + verified resource id (the lead's route wiring seam).
  const agents = createLocalAgents({
    requestContext: contextFor(newStore()),
    resourceId: USER_A,
  });
  assert.ok("default" in agents);
  assert.ok("amo-strategy-agent" in agents);
  assert.equal(Object.keys(agents).length, 2);
});

test("requestContext is the only identity source: missing user fails closed and forged owner ids are rejected", async () => {
  const store = newStore();
  const { profile } = realEstateInputs();

  // No RequestContext at all.
  const noContext = await execTool(strategyTools.getBusinessProfile, {});
  assert.equal(noContext.ok, false);
  assert.equal(noContext.error.code, "UNAUTHENTICATED");

  // RequestContext without the verified user key.
  const emptyContext = createStrategyRequestContext({
    user: { id: USER_A },
    store,
  });
  emptyContext.delete(STRATEGY_USER_KEY);
  const missingUser = await execTool(strategyTools.recommendServices, {}, emptyContext);
  assert.equal(missingUser.ok, false);
  assert.equal(missingUser.error.code, "UNAUTHENTICATED");

  // A malformed user cannot fall back to a default identity.
  const malformedContext = createStrategyRequestContext({ user: { id: USER_A }, store });
  malformedContext.set(STRATEGY_USER_KEY, { id: "   " });
  const malformed = await execTool(strategyTools.getServiceCatalog, {}, malformedContext);
  assert.equal(malformed.ok, false);
  assert.equal(malformed.error.code, "UNAUTHENTICATED");

  // `createStrategyRequestContext` itself rejects an empty id and pins the Mastra resource id.
  assert.throws(() => createStrategyRequestContext({ user: { id: "  " }, store }));
  const requestContext = contextFor(store);
  assert.equal((requestContext.get(STRATEGY_USER_KEY) as { id: string }).id, USER_A);
  assert.equal(requestContext.get("mastra__resourceId"), USER_A);

  // A forged ownerId in tool arguments is rejected by the strict schema before execution.
  const forged = await execTool(
    strategyTools.updateBusinessProfile,
    { profile: { ...profile, ownerId: OTHER_OWNER } },
    requestContext,
  );
  assert.equal(forged.error, true);
  assert.match(String(forged.message), /ownerId|Unrecognized key/i);
  assert.equal(store.get(USER_A), undefined, "rejected profile must not be persisted");

  // An owner id planted in AG-UI page context is data, not identity: the tool
  // acts on the verified RequestContext user only.
  const forgedPage = contextFor(store);
  forgedPage.set("ag-ui", {
    context: [
      {
        description: "Client-supplied workspace",
        value: JSON.stringify({ ownerId: USER_B, userId: USER_B, resourceId: USER_B }),
      },
    ],
  });
  const saved = await execTool(strategyTools.updateBusinessProfile, { profile }, forgedPage);
  assert.equal(saved.ok, true);
  assert.notEqual(store.get(USER_A), undefined, "verified user's workspace is written");
  assert.equal(store.get(USER_B), undefined, "client-supplied owner must not receive data");
});

test("cross-user isolation: one user's profile, diagnostics and drafts never leak to another", async () => {
  const store = newStore();
  const contextA = await seedWorkspace(store, USER_A);

  const readB = await execTool(strategyTools.getBusinessProfile, {}, contextFor(store, USER_B));
  assert.equal(readB.ok, true);
  assert.equal(readB.profile, null);
  assert.equal(readB.diagnostics, null);
  assert.deepEqual(readB.proposedServiceIds, []);
  assert.equal(readB.hasStrategyBrief, false);

  const recommendB = await execTool(strategyTools.recommendServices, {}, contextFor(store, USER_B));
  assert.equal(recommendB.ok, false);
  assert.equal(recommendB.error.code, "PROFILE_REQUIRED");

  const briefB = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["whatsapp-lead-qualification"] },
    contextFor(store, USER_B),
  );
  assert.equal(briefB.ok, false);
  assert.equal(briefB.error.code, "PROFILE_REQUIRED");

  // A's own read is intact and identifies only A's data.
  const readA = await execTool(strategyTools.getBusinessProfile, {}, contextA);
  assert.equal(readA.ok, true);
  assert.equal(readA.profile.company.name, "Harbourview Realty");
  assert.equal(store.get(USER_B), undefined);
});

test("profile and diagnostics tools are contract-shaped; invalid or forged payloads are rejected", async () => {
  const store = newStore();
  const requestContext = contextFor(store);
  const { profile, diagnostics } = realEstateInputs();

  // Cross-step guards before data exists.
  const recommendFirst = await execTool(strategyTools.recommendServices, {}, requestContext);
  assert.equal(recommendFirst.ok, false);
  assert.equal(recommendFirst.error.code, "PROFILE_REQUIRED");

  const savedProfile = await execTool(strategyTools.updateBusinessProfile, { profile }, requestContext);
  assert.equal(savedProfile.ok, true);
  assert.equal(savedProfile.resetDerived, true);
  assert.equal(businessProfileSchema.safeParse(savedProfile.profile).success, true);
  assert.equal(savedProfile.profile.company.name, "Harbourview Realty");

  const needDiagnostics = await execTool(strategyTools.recommendServices, {}, requestContext);
  assert.equal(needDiagnostics.ok, false);
  assert.equal(needDiagnostics.error.code, "DIAGNOSTICS_REQUIRED");

  const savedDiagnostics = await execTool(strategyTools.saveDiagnostics, { diagnostics }, requestContext);
  assert.equal(savedDiagnostics.ok, true);
  assert.equal(savedDiagnostics.resetDerived, true);
  assert.equal(diagnosticsSchema.safeParse(savedDiagnostics.diagnostics).success, true);

  // Invalid profile shapes never reach the store: unknown keys, missing
  // confirmations and type errors are rejected by the shared contracts.
  const badProfile = await execTool(
    strategyTools.updateBusinessProfile,
    { profile: { ...profile, owner_id: OTHER_OWNER } },
    requestContext,
  );
  assert.equal(badProfile.error, true);
  assert.match(String(badProfile.message), /owner_id|Unrecognized key/i);

  const missingConfirmation = await execTool(
    strategyTools.updateBusinessProfile,
    { profile: { ...profile, fieldConfirmation: undefined } },
    requestContext,
  );
  assert.equal(missingConfirmation.error, true);
  assert.equal(store.get(USER_A)?.profile?.company.name, "Harbourview Realty", "invalid update must not overwrite saved profile");

  // Invalid diagnostics (empty goals, inverted budget, bad currency) are rejected.
  const emptyGoals = await execTool(
    strategyTools.saveDiagnostics,
    { diagnostics: { ...diagnostics, goals: [] } },
    requestContext,
  );
  assert.equal(emptyGoals.error, true);
  assert.match(String(emptyGoals.message), /goals/i);

  const invertedBudget = await execTool(
    strategyTools.saveDiagnostics,
    { diagnostics: { ...diagnostics, budget: { currency: "CAD", minMinor: 200000, maxMinor: 100000 } } },
    requestContext,
  );
  assert.equal(invertedBudget.error, true);
  assert.match(String(invertedBudget.message), /maxMinor/i);

  const badCurrency = await execTool(
    strategyTools.saveDiagnostics,
    { diagnostics: { ...diagnostics, budget: { currency: "cad", minMinor: 0, maxMinor: 100000 } } },
    requestContext,
  );
  assert.equal(badCurrency.error, true);
  assert.match(String(badCurrency.message), /currency/i);

  // Diagnostics were not overwritten by any rejected save.
  assert.deepEqual(store.get(USER_A)?.diagnostics?.goals, diagnostics.goals);
});

test("real-estate ranking recommends only catalog services, deterministically and without decisions or evidence", async () => {
  const store = newStore();
  const requestContext = await seedWorkspace(store);
  const { profile, diagnostics } = realEstateInputs();

  const result = await execTool(strategyTools.recommendServices, {}, requestContext);
  assert.equal(result.ok, true);
  assert.equal(result.catalogOnly, true);
  assert.equal(result.undecided, true);
  assert.equal(recommendationDraftListSchema.safeParse(result.recommendations).success, true);

  const ids = result.recommendations.map((recommendation: Loose) => recommendation.serviceId);
  assert.deepEqual(ids, REAL_ESTATE_SERVICE_ORDER);
  assert.ok(ids.every((id: string) => CATALOG_SERVICE_IDS.includes(id)), "only catalog ids may be recommended");
  // Real-estate journey: WhatsApp lead qualification and viewing/appointment
  // scheduling are the top two proposals.
  assert.equal(ids[0], "whatsapp-lead-qualification");
  assert.equal(ids[1], "appointment-scheduling");

  for (const recommendation of result.recommendations as Loose[]) {
    assert.equal("decision" in recommendation, false, "proposals must stay undecided");
    assert.equal("ownerId" in recommendation, false);
    assert.equal("userId" in recommendation, false);
    assert.deepEqual(recommendation.evidence, [], "no invented evidence");
    assert.ok(recommendation.rationale.includes("Recommended for Harbourview Realty"));
    assert.ok(recommendation.rationale.length <= 1000);
    assert.ok(recommendation.assumptions.length > 0);
  }
  assert.match(result.recommendations[0].rationale, /WhatsApp/i);
  assert.equal(result.recommendations[0].impact, "high");
  assert.equal(result.recommendations[0].effort, "medium");

  // The tool is deterministic and the pure function agrees with it.
  const again = await execTool(strategyTools.recommendServices, {}, requestContext);
  assert.deepEqual(again.recommendations, result.recommendations);
  assert.deepEqual(rankServices(profile, diagnostics), result.recommendations);

  // The read tool reflects proposals without exposing decisions.
  const state = await execTool(strategyTools.getBusinessProfile, {}, requestContext);
  assert.deepEqual(state.proposedServiceIds, REAL_ESTATE_SERVICE_ORDER);
  assert.equal(state.hasStrategyBrief, false);
  assert.equal(JSON.stringify(state).includes("decision"), false);
});

test("sparse diagnostics yield no invented recommendations and catalog-only selection is enforced", async () => {
  const store = newStore();
  const sparse = {
    profile: sparseProfile(),
    diagnostics: sparseDiagnostics({
      goals: ["Win more listings"],
      painPoints: ["Agents spend too long on admin"],
      currentTools: ["Paper"],
    }),
  };
  const requestContext = await seedWorkspace(store, USER_A, sparse);

  const none = await execTool(strategyTools.recommendServices, {}, requestContext);
  assert.equal(none.ok, false);
  assert.equal(none.error.code, "NO_RECOMMENDATION");
  assert.deepEqual(store.get(USER_A)?.recommendations, []);

  // A realistic but smaller agency: only the services with real signals are
  // proposed; a catalog service with no matching signal is not.
  const smaller = sparseDiagnostics({
    goals: ["Respond to WhatsApp leads faster"],
    painPoints: ["Agents qualify leads manually"],
    currentTools: ["WhatsApp Business"],
  });
  await execTool(strategyTools.saveDiagnostics, { diagnostics: smaller }, requestContext);
  const proposed = await execTool(strategyTools.recommendServices, {}, requestContext);
  assert.equal(proposed.ok, true);
  const proposedIds = proposed.recommendations.map((recommendation: Loose) => recommendation.serviceId);
  assert.equal(proposedIds.includes("whatsapp-lead-qualification"), true);
  assert.equal(proposedIds.includes("appointment-scheduling"), false);
  assert.equal(proposedIds.includes("ai-website-assistant"), false);

  // Selecting a catalog service that was not proposed is rejected, and no
  // brief is persisted.
  const notProposed = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["appointment-scheduling"] },
    requestContext,
  );
  assert.equal(notProposed.ok, false);
  assert.equal(notProposed.error.code, "SERVICE_NOT_RECOMMENDED");
  assert.equal(store.get(USER_A)?.strategyBrief, null);

  const unknown = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["not-a-service"] },
    requestContext,
  );
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, "UNKNOWN_SERVICE");
  assert.equal(store.get(USER_A)?.strategyBrief, null);

  const duplicate = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["whatsapp-lead-qualification", "whatsapp-lead-qualification"] },
    requestContext,
  );
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.error.code, "INVALID_SELECTION");
  assert.equal(store.get(USER_A)?.strategyBrief, null);

  const empty = await execTool(strategyTools.generateStrategyBrief, { selectedServiceIds: [] }, requestContext);
  assert.equal(empty.error, true, "empty selection is rejected by the strict input schema");
  assert.equal(store.get(USER_A)?.strategyBrief, null);
});

test("brief and roadmap validate against contracts, reference only selected services and never auto-approve", async () => {
  const store = newStore();
  const requestContext = await seedWorkspace(store);
  const { profile, diagnostics } = realEstateInputs();
  await execTool(strategyTools.recommendServices, {}, requestContext);

  const selected = ["whatsapp-lead-qualification", "appointment-scheduling"];
  const result = await execTool(strategyTools.generateStrategyBrief, { selectedServiceIds: selected }, requestContext);
  assert.equal(result.ok, true);
  assert.equal(result.status, "draft");
  assert.equal(result.approvalRequired, true);

  // Outputs parse against the shared contracts.
  assert.equal(strategyBriefSchema.safeParse(result.strategyBrief).success, true);
  assert.equal(roadmapSchema.safeParse(result.roadmap).success, true);
  assert.deepEqual(result.strategyBrief.roadmap, result.roadmap);
  assert.deepEqual(result.strategyBrief.selectedServiceIds, selected);
  assert.deepEqual(result.selectedServiceIds, selected);

  const roadmap = result.roadmap;
  assert.equal(roadmap.phases.length, 2);
  assert.deepEqual(roadmap.phases.map((phase: Loose) => phase.position), [1, 2]);
  assert.deepEqual(roadmap.phases.map((phase: Loose) => phase.title), ["Discovery and foundation", "Pilot and launch"]);
  assert.deepEqual(roadmap.phases[0].serviceIds, ["whatsapp-lead-qualification"]);
  assert.deepEqual(roadmap.phases[1].serviceIds, ["whatsapp-lead-qualification", "appointment-scheduling"]);

  for (const phase of roadmap.phases as Loose[]) {
    assert.equal(phase.status, "planned");
    phase.tasks.forEach((task: Loose, index: number) => {
      assert.equal(task.position, index + 1);
      assert.equal(task.status, "todo");
      assert.equal("completedAt" in task ? task.completedAt : null, null);
      assert.equal(typeof task.title, "string");
      assert.ok(task.title.length <= 200);
    });
    for (const serviceId of phase.serviceIds ?? []) {
      assert.ok(selected.includes(serviceId), `phase references unselected service ${serviceId}`);
    }
  }
  for (const milestone of roadmap.milestones as Loose[]) {
    assert.ok(roadmap.phases.some((phase: Loose) => phase.id === milestone.phaseId));
  }
  for (const criterion of roadmap.successCriteria as Loose[]) {
    if (criterion.serviceId !== undefined) {
      assert.ok(selected.includes(criterion.serviceId), `criterion references unselected service ${criterion.serviceId}`);
    }
  }
  assert.ok(roadmap.phases.some((phase: Loose) => (phase.tasks as Loose[]).some((task) => /viewing/i.test(task.title))));

  // The brief is a draft: no decision, acceptance, approval or review state.
  const forbiddenKeys = ["decision", "accepted", "approvedAt", "reviewSnapshot", "reviewedRevision", "ownerId", "owner_id", "userId", "user_id"];
  const allKeys = collectKeys(result.strategyBrief);
  for (const key of forbiddenKeys) assert.equal(allKeys.has(key), false, `brief must not contain ${key}`);
  assert.match(result.strategyBrief.nextAction, /^Review and approve this roadmap/);
  assert.match(result.strategyBrief.executiveSummary, /draft roadmap/i);
  assert.ok(result.strategyBrief.readiness.prerequisites.includes("Agency owner confirms the selected services and approves the reviewed roadmap"));
  assert.ok(result.strategyBrief.readiness.scope.excluded.includes("Automatic approval or purchase of any service"));
  assert.equal(result.strategyBrief.readiness.scope.included.includes("AI website assistant"), false);

  // Persisted workspace keeps proposals undecided and only a draft brief.
  const state = store.get(USER_A)!;
  assert.deepEqual(state.strategyBrief, result.strategyBrief);
  assert.deepEqual(state.selectedServiceIds, selected);
  for (const recommendation of state.recommendations) {
    assert.equal("decision" in recommendation, false);
  }
  const stateKeys = collectKeys(state);
  for (const key of forbiddenKeys) assert.equal(stateKeys.has(key), false, `workspace must not contain ${key}`);

  // Re-running the tool keeps the same structure/selection and never creates
  // accepted decisions (clock-derived dates/ids may advance between runs;
  // fixed-clock determinism is covered by the workflow test below).
  const second = await execTool(strategyTools.generateStrategyBrief, { selectedServiceIds: selected }, requestContext);
  assert.equal(second.ok, true);
  assert.equal(second.status, "draft");
  assert.deepEqual(second.strategyBrief.selectedServiceIds, selected);
  assert.deepEqual(
    second.roadmap.phases.map((phase: Loose) => ({ position: phase.position, title: phase.title, serviceIds: phase.serviceIds })),
    roadmap.phases.map((phase: Loose) => ({ position: phase.position, title: phase.title, serviceIds: phase.serviceIds })),
  );
  assert.deepEqual(second.strategyBrief.readiness, result.strategyBrief.readiness);
  assert.equal(second.strategyBrief.nextAction, result.strategyBrief.nextAction);
  assert.equal(
    (await execTool(strategyTools.getBusinessProfile, {}, requestContext)).hasStrategyBrief,
    true,
  );
});

test("three or more services (or a phase-3 service) produce a three-phase roadmap covering every selected service", async () => {
  const store = newStore();
  const requestContext = await seedWorkspace(store);
  await execTool(strategyTools.recommendServices, {}, requestContext);

  const selected = ["whatsapp-lead-qualification", "appointment-scheduling", "ai-website-assistant"];
  const result = await execTool(strategyTools.generateStrategyBrief, { selectedServiceIds: selected }, requestContext);
  assert.equal(result.ok, true);
  assert.equal(roadmapSchema.safeParse(result.roadmap).success, true);
  assert.equal(strategyBriefSchema.safeParse(result.strategyBrief).success, true);
  assert.equal(result.roadmap.phases.length, 3);
  assert.deepEqual(result.roadmap.phases.map((phase: Loose) => phase.position), [1, 2, 3]);

  // Every selected service is scheduled in at least one phase; no other service is.
  const referenced = new Set<string>();
  for (const phase of result.roadmap.phases as Loose[]) {
    for (const serviceId of phase.serviceIds ?? []) referenced.add(serviceId);
  }
  assert.deepEqual([...referenced].sort(), [...selected].sort());
  for (const criterion of result.roadmap.successCriteria as Loose[]) {
    if (criterion.serviceId !== undefined) assert.ok(selected.includes(criterion.serviceId));
  }

  // A phase-3-only selection still gets a valid 3-phase plan and only references that service.
  const dashboardStore = newStore();
  const dashboardContext = await seedWorkspace(dashboardStore);
  await execTool(strategyTools.recommendServices, {}, dashboardContext);
  const dashboard = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["performance-dashboard"] },
    dashboardContext,
  );
  assert.equal(dashboard.ok, true);
  assert.equal(dashboard.roadmap.phases.length, 3);
  assert.equal(strategyBriefSchema.safeParse(dashboard.strategyBrief).success, true);
  assert.deepEqual(dashboard.strategyBrief.selectedServiceIds, ["performance-dashboard"]);
  const dashboardReferenced = new Set<string>();
  for (const phase of dashboard.roadmap.phases as Loose[]) {
    for (const serviceId of phase.serviceIds ?? []) dashboardReferenced.add(serviceId);
  }
  assert.deepEqual([...dashboardReferenced], ["performance-dashboard"]);
});

test("saving a profile or diagnostics invalidates derived recommendations and draft briefs", async () => {
  const store = newStore();
  const requestContext = await seedWorkspace(store);
  await execTool(strategyTools.recommendServices, {}, requestContext);
  const brief = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["whatsapp-lead-qualification"] },
    requestContext,
  );
  assert.equal(brief.ok, true);

  // Updating the profile clears derived artifacts.
  const { profile, diagnostics } = realEstateInputs();
  const updatedProfile = await execTool(
    strategyTools.updateBusinessProfile,
    { profile: { ...profile, company: { ...profile.company, name: "Harbourview Realty (updated)" } } },
    requestContext,
  );
  assert.equal(updatedProfile.ok, true);
  assert.deepEqual(store.get(USER_A)?.recommendations, []);
  assert.deepEqual(store.get(USER_A)?.selectedServiceIds, []);
  assert.equal(store.get(USER_A)?.strategyBrief, null);

  // A stale selection cannot build a brief before fresh recommendations exist.
  const stale = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["whatsapp-lead-qualification"] },
    requestContext,
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.error.code, "RECOMMENDATIONS_REQUIRED");

  // Re-run recommendations, build a draft, then invalidate via diagnostics.
  assert.equal((await execTool(strategyTools.recommendServices, {}, requestContext)).ok, true);
  assert.equal(
    (await execTool(strategyTools.generateStrategyBrief, { selectedServiceIds: ["whatsapp-lead-qualification"] }, requestContext)).ok,
    true,
  );
  const updatedDiagnostics = await execTool(
    strategyTools.saveDiagnostics,
    { diagnostics: { ...diagnostics, goals: ["Stop losing WhatsApp enquiries", "Show viewing availability online"] } },
    requestContext,
  );
  assert.equal(updatedDiagnostics.ok, true);
  assert.deepEqual(store.get(USER_A)?.recommendations, []);
  assert.equal(store.get(USER_A)?.strategyBrief, null);
});

test("amo-strategy-plan workflow is deterministic and contract-valid with a fixed clock (no model, no network)", async () => {
  const { profile, diagnostics } = realEstateInputs();
  const generatedAt = "2026-12-23T12:00:00.000Z";
  const inputData = {
    profile,
    diagnostics,
    selectedServiceIds: ["whatsapp-lead-qualification", "appointment-scheduling"],
    generatedAt,
  };

  const runOnce = async () => {
    const run = await strategyPlanWorkflow.createRun();
    const result = await run.start({ inputData });
    assert.equal(result.status, "success", `workflow failed: ${JSON.stringify((result as Loose).error ?? result)}`);
    assert.equal(result.status, "success");
    return (result as { status: "success"; result: Loose }).result;
  };

  const first = await runOnce();
  const second = await runOnce();
  assert.deepEqual(first, second, "same input and clock must produce identical output");
  assert.equal(strategyBriefSchema.safeParse(first.strategyBrief).success, true);
  assert.equal(roadmapSchema.safeParse(first.roadmap).success, true);
  assert.equal(recommendationDraftListSchema.safeParse(first.recommendations).success, true);

  assert.deepEqual(
    first.recommendations.map((recommendation: Loose) => recommendation.serviceId),
    [...REAL_ESTATE_SERVICE_ORDER],
  );
  assert.deepEqual(first.strategyBrief.selectedServiceIds, ["whatsapp-lead-qualification", "appointment-scheduling"]);
  // Dates are derived from the supplied clock, not the wall clock.
  assert.equal(first.roadmap.phases[0].targetDate, "2027-01-13");
  assert.equal(first.roadmap.phases[1].targetDate, "2027-02-10");

  // The one-shot helper agrees with the workflow, and only selected services
  // appear in phase/service-criterion references.
  const direct = generateStrategyPlan({
    profile,
    diagnostics,
    selectedServiceIds: ["whatsapp-lead-qualification", "appointment-scheduling"],
    generatedAt,
  });
  assert.deepEqual(direct, first);
  assert.equal(roadmapSchema.safeParse(direct.roadmap).success, true);
  assert.equal(strategyBriefSchema.safeParse(direct.strategyBrief).success, true);
});

test("workflow fails closed on an unproposed/forged selection instead of producing a brief", async () => {
  const { profile, diagnostics } = realEstateInputs();
  const run = await strategyPlanWorkflow.createRun();
  const result = await run.start({
    inputData: {
      profile,
      diagnostics,
      selectedServiceIds: ["not-a-service"],
      generatedAt: "2026-12-23T12:00:00.000Z",
    },
  });
  assert.equal(result.status, "failed");
  assert.equal("result" in result, false);
});

test("agent uses the verified RequestContext user when it calls tools (mock model, offline)", async () => {
  const store = newStore();
  const requestContext = await seedWorkspace(store, USER_A);
  const seenToolNames = new Set<string>();
  let calls = 0;
  const model = new MockLanguageModelV3({
    doGenerate: async (options) => {
      calls += 1;
      for (const tool of (options.tools ?? []) as Array<{ name: string }>) seenToolNames.add(tool.name);
      if (calls === 1) return toolCallResult("getBusinessProfile", {});
      return textResult("The saved profile belongs to Harbourview Realty.");
    },
  });
  const agent = createStrategyAgent({ model });
  const response = await agent.generate("Read my saved business profile.", { requestContext });
  assert.equal(response.text, "The saved profile belongs to Harbourview Realty.");
  assert.equal(calls, 2);
  assert.deepEqual([...seenToolNames].sort(), [...STRATEGY_TOOL_NAMES].sort());
  // The tool ran with the RequestContext user: the second model call receives
  // that user's saved profile as the tool result.
  const secondPrompt = JSON.stringify(model.doGenerateCalls[1]?.prompt);
  assert.ok(secondPrompt.includes("Harbourview Realty"), "tool result should contain the verified user's profile");
  assert.equal(secondPrompt.includes(USER_B), false);

  // The same flow for a user with no saved data must not see user A's profile.
  const storeB = newStore();
  const requestContextB = createStrategyRequestContext({ user: { id: USER_B }, store: storeB });
  let callsB = 0;
  const modelB = new MockLanguageModelV3({
    doGenerate: async () => {
      callsB += 1;
      if (callsB === 1) return toolCallResult("getBusinessProfile", {});
      return textResult("No profile is saved yet.");
    },
  });
  const agentB = createStrategyAgent({ model: modelB });
  const responseB = await agentB.generate("Read my saved business profile.", { requestContext: requestContextB });
  assert.equal(responseB.text, "No profile is saved yet.");
  const promptB = JSON.stringify(modelB.doGenerateCalls[1]?.prompt);
  assert.equal(promptB.includes("Harbourview Realty"), false, "user B must never receive user A's data");
});

test("agent also runs offline with Mastra's createMockModel V2 (text-only, no tools needed)", async () => {
  const store = newStore();
  const requestContext = contextFor(store);
  const model = createMockModel({ version: "v2", mockText: "Ready to plan your strategy." });
  const agent = createStrategyAgent({ model: model as never });
  const response = await agent.generate("Hello", { requestContext });
  assert.match(response.text, /Ready to plan your strategy/);
  assert.equal(store.get(USER_A), undefined, "a text-only turn must not touch the workspace");
});

test("agent rejects invalid AI structured output through the shared contract schema", async () => {
  const store = newStore();
  const requestContext = contextFor(store);
  const invalid = { schemaVersion: 1, executiveSummary: "A brief the model made up" };
  const model = new MockLanguageModelV3({
    doGenerate: async () => textResult(JSON.stringify(invalid)),
  });
  const agent = createStrategyAgent({ model });

  await assert.rejects(
    async () =>
      await agent.generate("Create a strategy brief.", {
        requestContext,
        structuredOutput: { schema: strategyBriefSchema, jsonPromptInjection: true },
      }),
    (error: unknown) => {
      const message = String((error as Error)?.message ?? error);
      assert.match(message, /Structured output validation failed/i);
      assert.match(message, /selectedServiceIds/);
      return true;
    },
  );

  // Nothing was persisted by a rejected model response.
  assert.equal(store.get(USER_A), undefined);
  assert.equal(store.get(USER_A)?.strategyBrief ?? null, null);
});

test("invalid AI tool arguments are rejected safely and never create an accepted recommendation or brief", async () => {
  const store = newStore();
  const requestContext = await seedWorkspace(store);
  const recommended = await execTool(strategyTools.recommendServices, {}, requestContext);
  assert.equal(recommended.ok, true);

  let calls = 0;
  const model = new MockLanguageModelV3({
    doGenerate: async () => {
      calls += 1;
      if (calls === 1) {
        // The model tries to select a service that is not in the catalog and
        // to smuggle an owner/approval field into the tool input.
        return toolCallResult("generateStrategyBrief", {
          selectedServiceIds: ["not-a-service"],
          ownerId: OTHER_OWNER,
          approved: true,
        });
      }
      return textResult("That selection was rejected; please choose from the proposed services.");
    },
  });
  const agent = createStrategyAgent({ model });
  const response = await agent.generate("Approve not-a-service and build the roadmap.", { requestContext });

  assert.equal(response.text, "That selection was rejected; please choose from the proposed services.");
  assert.equal(calls, 2, "the agent should call the model again after the tool error");
  const secondPrompt = JSON.stringify(model.doGenerateCalls[1]?.prompt);
  assert.match(secondPrompt, /Tool input validation failed|Unrecognized key|ownerId/i);

  const state = store.get(USER_A)!;
  assert.equal(state.strategyBrief, null, "a rejected tool call must not persist a brief");
  assert.deepEqual(
    state.recommendations.map((recommendation) => recommendation.serviceId),
    REAL_ESTATE_SERVICE_ORDER,
  );
  for (const recommendation of state.recommendations) {
    assert.equal("decision" in recommendation, false, "no recommendation may become accepted");
  }
  const keys = collectKeys(state);
  for (const key of ["decision", "accepted", "approved", "approvedAt", "reviewSnapshot"]) {
    assert.equal(keys.has(key), false, `workspace must not contain ${key}`);
  }
});

test("same valid tool call without forged fields still cannot auto-approve and returns a draft only", async () => {
  const store = newStore();
  const requestContext = await seedWorkspace(store);
  await execTool(strategyTools.recommendServices, {}, requestContext);

  let calls = 0;
  const model = new MockLanguageModelV3({
    doGenerate: async () => {
      calls += 1;
      if (calls === 1) {
        return toolCallResult("generateStrategyBrief", {
          selectedServiceIds: ["whatsapp-lead-qualification"],
        });
      }
      return textResult("Draft roadmap ready for your review.");
    },
  });
  const agent = createStrategyAgent({ model });
  const response = await agent.generate("Generate the draft roadmap for WhatsApp qualification.", { requestContext });
  assert.equal(response.text, "Draft roadmap ready for your review.");
  assert.equal(calls, 2);

  const state = store.get(USER_A)!;
  assert.notEqual(state.strategyBrief, null);
  assert.equal(strategyBriefSchema.safeParse(state.strategyBrief).success, true);
  assert.equal(roadmapSchema.safeParse(state.strategyBrief?.roadmap).success, true);
  assert.deepEqual(state.selectedServiceIds, ["whatsapp-lead-qualification"]);
  for (const recommendation of state.recommendations) {
    assert.equal("decision" in recommendation, false);
  }
  const keys = collectKeys(state);
  for (const key of ["decision", "accepted", "approvedAt", "reviewSnapshot"]) {
    assert.equal(keys.has(key), false, `workspace must not contain ${key}`);
  }
  // The tool result told the model approval is still required.
  const secondPrompt = JSON.stringify(model.doGenerateCalls[1]?.prompt);
  assert.match(secondPrompt, /approvalRequired/);
  assert.match(secondPrompt, /draft/);
});

test("tool errors are safe, typed values (no stack traces, credentials or foreign user data)", async () => {
  const store = newStore();
  const requestContext = contextFor(store);

  const noUser = await execTool(strategyTools.getBusinessProfile, {});
  assert.equal(noUser.ok, false);
  assert.equal(noUser.error.code, "UNAUTHENTICATED");
  assert.equal("stack" in noUser, false);
  assert.equal(JSON.stringify(noUser).includes("Error:"), false);

  const catalog = await execTool(strategyTools.getServiceCatalog, {}, requestContext);
  assert.equal(catalog.ok, true);
  assert.deepEqual(
    catalog.services.map((service: Loose) => service.id),
    REAL_ESTATE_SERVICE_ORDER,
  );

  const noProfile = await execTool(strategyTools.generateStrategyBrief, { selectedServiceIds: ["whatsapp-lead-qualification"] }, requestContext);
  assert.equal(noProfile.ok, false);
  assert.equal(noProfile.error.code, "PROFILE_REQUIRED");
  assert.equal(JSON.stringify(noProfile).includes(USER_A), false);
});
