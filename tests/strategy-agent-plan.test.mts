/**
 * AMO 2027 — offline tests for deterministic strategy planning, the native
 * `amo-strategy-plan` workflow and the async/fail-closed workspace store seam.
 *
 * No network, paid inference or database: pure catalog functions, mock-free
 * workflow execution and in-memory/fake stores only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  businessProfileSchema,
  diagnosticsSchema,
  recommendationDraftListSchema,
  roadmapSchema,
  strategyBriefSchema,
} from "../src/lib/contracts/index.ts";
import {
  CATALOG_SERVICE_IDS,
  STRATEGY_STORE_KEY,
  createInMemoryStrategyWorkspaceStore,
  createStrategyRequestContext,
  emptyStrategyWorkspaceState,
  generateStrategyPlan,
  keywordMatches,
  rankServices,
  type StrategyWorkspaceState,
  type StrategyWorkspaceStore,
} from "../src/mastra/strategy/index.ts";
import { strategyTools } from "../src/mastra/tools/strategy-tools.ts";
import { strategyPlanWorkflow } from "../src/mastra/workflows/strategy-workflow.ts";
import {
  REAL_ESTATE_SERVICE_ORDER,
  USER_A,
  contextFor,
  execTool,
  newStore,
  readState,
  realEstateInputs,
  seedWorkspace,
  sparseDiagnostics,
  sparseProfile,
} from "./fixtures/strategy/helpers.mts";

test("word-boundary keywords avoid commission/Facebook/webinar/leadership false positives", () => {
  // Direct keyword checks: whole words, or word prefixes only with `*`.
  assert.equal(keywordMatches("commission disputes", "miss"), false);
  assert.equal(keywordMatches("enquiries are missed", "missed"), true);
  assert.equal(keywordMatches("Facebook ads", "book*"), false);
  assert.equal(keywordMatches("booking viewings", "book*"), true);
  assert.equal(keywordMatches("webinar planning", "web"), false);
  assert.equal(keywordMatches("website visitors", "website*"), true);
  assert.equal(keywordMatches("leadership training", "lead"), false);
  assert.equal(keywordMatches("qualify leads", "leads"), true);
  assert.equal(keywordMatches("after-hours enquiries", "after-hours"), true);

  // A diagnostics answer full of lookalike substrings must not trigger
  // WhatsApp, appointment, website or dashboard recommendations.
  const profile = sparseProfile();
  const diagnostics = sparseDiagnostics({
    goals: ["Grow market share"],
    painPoints: [
      "Commission disputes and Facebook ads slow the team",
      "Leadership training takes time",
      "Webinar planning is manual",
    ],
    currentTools: ["Paper"],
  });
  const ranked = rankServices(profile, diagnostics);
  assert.deepEqual(
    ranked.map((recommendation) => recommendation.serviceId),
    ["crm-integration"],
    "only manual follow-up (CRM) should match; lookalike substrings must not",
  );
  assert.equal(ranked[0].rationale.includes("commission"), false);
});

test("real-estate ranking is deterministic, catalog-only and keeps the intended order", () => {
  const { profile, diagnostics } = realEstateInputs();
  const first = rankServices(profile, diagnostics);
  const second = rankServices(profile, diagnostics);
  assert.deepEqual(first, second);
  assert.equal(recommendationDraftListSchema.safeParse(first).success, true);
  assert.deepEqual(
    first.map((recommendation) => recommendation.serviceId),
    REAL_ESTATE_SERVICE_ORDER,
  );
  assert.equal(CATALOG_SERVICE_IDS.length, 5);
  assert.ok(first.every((recommendation) => CATALOG_SERVICE_IDS.includes(recommendation.serviceId)));
  for (const recommendation of first) {
    assert.equal("decision" in recommendation, false);
    assert.deepEqual(recommendation.evidence, []);
  }
});

test("amo-strategy-plan workflow is deterministic and contract-valid with a fixed clock", async () => {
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
    assert.equal(result.status, "success", `workflow failed: ${JSON.stringify(result)}`);
    return (result as { status: "success"; result: Record<string, any> }).result;
  };

  const first = await runOnce();
  const second = await runOnce();
  assert.deepEqual(first, second, "same input and clock must produce identical output");
  assert.equal(strategyBriefSchema.safeParse(first.strategyBrief).success, true);
  assert.equal(roadmapSchema.safeParse(first.roadmap).success, true);
  assert.equal(recommendationDraftListSchema.safeParse(first.recommendations).success, true);
  assert.deepEqual(
    first.recommendations.map((recommendation: Record<string, any>) => recommendation.serviceId),
    [...REAL_ESTATE_SERVICE_ORDER],
  );
  assert.deepEqual(first.strategyBrief.selectedServiceIds, [
    "whatsapp-lead-qualification",
    "appointment-scheduling",
  ]);
  // Dates come from the supplied clock, not the wall clock.
  assert.equal(first.roadmap.phases[0].targetDate, "2027-01-13");
  assert.equal(first.roadmap.phases[1].targetDate, "2027-02-10");
  assert.equal(first.roadmap.phases.length, 2);
  assert.deepEqual(first.roadmap.phases[0].serviceIds, ["whatsapp-lead-qualification"]);
  assert.deepEqual(first.roadmap.phases[1].serviceIds, [
    "whatsapp-lead-qualification",
    "appointment-scheduling",
  ]);

  // The one-shot helper composes the same steps and agrees with the workflow.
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

test("an async (Promise-based) workspace store works end-to-end through the tools", async () => {
  const inner = createInMemoryStrategyWorkspaceStore();
  const asyncStore: StrategyWorkspaceStore = {
    get: async (userId) => {
      await Promise.resolve();
      return inner.get(userId);
    },
    set: async (userId, state, expectedRevision) => {
      await Promise.resolve();
      await inner.set(userId, state, expectedRevision);
    },
  };
  const { profile, diagnostics } = realEstateInputs();
  const requestContext = contextFor(asyncStore);

  const savedProfile = await execTool(strategyTools.updateBusinessProfile, { profile }, requestContext);
  assert.equal(savedProfile.ok, true);
  const savedDiagnostics = await execTool(strategyTools.saveDiagnostics, { diagnostics }, requestContext);
  assert.equal(savedDiagnostics.ok, true);
  const recommended = await execTool(strategyTools.recommendServices, {}, requestContext);
  assert.equal(recommended.ok, true);
  const brief = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["whatsapp-lead-qualification"] },
    requestContext,
  );
  assert.equal(brief.ok, true);
  assert.equal(strategyBriefSchema.safeParse(brief.strategyBrief).success, true);

  const stored = await asyncStore.get(USER_A);
  assert.notEqual(stored, undefined);
  assert.equal(stored?.profile?.company.name, "Harbourview Realty");
  assert.equal(stored?.strategyBrief?.selectedServiceIds[0], "whatsapp-lead-qualification");
});

test("a concurrent workspace edit during generation yields STALE_WORKSPACE and is not overwritten", async () => {
  const { profile, diagnostics } = realEstateInputs();
  const base: StrategyWorkspaceState = {
    ...emptyStrategyWorkspaceState(),
    profile,
    diagnostics,
    recommendations: rankServices(profile, diagnostics),
    selectedServiceIds: [],
    strategyBrief: null,
    updatedAt: "2026-12-23T12:00:00.000Z",
  };
  const changed: StrategyWorkspaceState = {
    ...base,
    diagnostics: { ...diagnostics, goals: ["Diagnostics changed while the brief was generating"] },
  };
  let reads = 0;
  let writes = 0;
  const racingStore: StrategyWorkspaceStore = {
    get: async () => {
      reads += 1;
      // First read feeds the plan; the second read (commit check) sees a newer
      // save, as if updateBusinessProfile/saveDiagnostics ran during the workflow.
      return reads === 1 ? base : changed;
    },
    set: async () => {
      writes += 1;
    },
  };

  const requestContext = createStrategyRequestContext({ user: { id: USER_A }, store: racingStore });
  const result = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["whatsapp-lead-qualification"] },
    requestContext,
  );
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "STALE_WORKSPACE");
  assert.match(result.error.message, /workspace changed/i);
  assert.equal(reads, 2, "generation reads once to plan and once before committing");
  assert.equal(writes, 0, "a stale draft must not overwrite newer workspace state");
});

test("recommendServices uses compare-and-set and reports STALE_WORKSPACE when diagnostics change mid-write", async () => {
  const inner = newStore();
  const { profile, diagnostics } = realEstateInputs();
  await seedWorkspace(inner);
  let injected = false;
  const racingStore: StrategyWorkspaceStore = {
    get: async (userId) => {
      const snapshot = await inner.get(userId);
      if (!injected && snapshot !== undefined) {
        injected = true;
        // Simulate saveDiagnostics winning the race after recommendServices read.
        const concurrent = await execTool(
          strategyTools.saveDiagnostics,
          { diagnostics: { ...diagnostics, goals: ["Concurrent diagnostics edit"] } },
          contextFor(inner),
        );
        assert.equal(concurrent.ok, true);
      }
      return snapshot;
    },
    set: (userId, state, expectedRevision) => inner.set(userId, state, expectedRevision),
  };

  const result = await execTool(strategyTools.recommendServices, {}, contextFor(racingStore));
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "STALE_WORKSPACE");
  assert.match(result.error.message, /workspace changed/i);

  const stored = await readState(inner);
  assert.deepEqual(stored?.diagnostics?.goals, ["Concurrent diagnostics edit"]);
  assert.deepEqual(stored?.recommendations, [], "stale recommendations must not overwrite newer diagnostics");
  assert.equal(stored?.revision, 3, "the winning diagnostics save advanced the revision");
});

test("a missing workspace store fails closed outside development/test; development may use ephemeral memory", async () => {
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    const productionContext = createStrategyRequestContext({ user: { id: USER_A } });
    assert.equal(productionContext.get(STRATEGY_STORE_KEY), undefined);
    const production = await execTool(strategyTools.getBusinessProfile, {}, productionContext);
    assert.equal(production.ok, false);
    assert.equal(production.error.code, "INTERNAL");
    assert.match(production.error.message, /workspace store is configured/i);

    process.env.NODE_ENV = "development";
    const developmentContext = createStrategyRequestContext({
      user: { id: "00000000-0000-4000-8000-000000000904" },
    });
    const development = await execTool(strategyTools.getBusinessProfile, {}, developmentContext);
    assert.equal(development.ok, true, "development keeps the in-memory default for local work");
    assert.equal(development.profile, null);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test("contract fixture shapes still parse through the public ranking API", () => {
  // Guards the shared fixtures used by the tool tests against drift.
  const { profile, diagnostics } = realEstateInputs();
  assert.equal(businessProfileSchema.safeParse(profile).success, true);
  assert.equal(diagnosticsSchema.safeParse(diagnostics).success, true);
  assert.equal(emptyStrategyWorkspaceState().profile, null);
});
