/**
 * AMO 2027 — offline tests for strategy tool identity, strict contract
 * validation, catalog-only recommendations and selection guards.
 *
 * No network, paid inference or database: tools run against an in-memory store
 * and `globalThis.fetch` is replaced with a throwing guard by the helpers.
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
  STRATEGY_USER_KEY,
  createStrategyRequestContext,
  rankServices,
} from "../src/mastra/strategy/index.ts";
import { strategyTools } from "../src/mastra/tools/strategy-tools.ts";
import {
  OTHER_OWNER,
  REAL_ESTATE_SERVICE_ORDER,
  USER_A,
  USER_B,
  assertNoDecisionOrOwnerKeys,
  contextFor,
  execTool,
  newStore,
  readState,
  realEstateInputs,
  seedWorkspace,
  sparseDiagnostics,
  sparseProfile,
} from "./fixtures/strategy/helpers.mts";

test("requestContext is the only identity source: missing user fails closed and forged owner ids are rejected", async () => {
  const store = newStore();
  const { profile } = realEstateInputs();

  // No RequestContext at all.
  const noContext = await execTool(strategyTools.getBusinessProfile, {});
  assert.equal(noContext.ok, false);
  assert.equal(noContext.error.code, "UNAUTHENTICATED");

  // RequestContext without the verified user key.
  const emptyContext = createStrategyRequestContext({ user: { id: USER_A }, store });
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

  // `createStrategyRequestContext` rejects an empty id and pins the Mastra resource id.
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
  assert.equal(await readState(store, USER_A), undefined, "rejected profile must not be persisted");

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
  assert.notEqual(await readState(store, USER_A), undefined, "verified user's workspace is written");
  assert.equal(await readState(store, USER_B), undefined, "client-supplied owner must not receive data");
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
  assert.equal(await readState(store, USER_B), undefined);
});

test("profile and diagnostics tools are contract-shaped; invalid or forged payloads are rejected", async () => {
  const store = newStore();
  const requestContext = contextFor(store);
  const { profile, diagnostics } = realEstateInputs();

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
  const afterBadProfile = await readState(store, USER_A);
  assert.equal(afterBadProfile?.profile?.company.name, "Harbourview Realty", "invalid update must not overwrite saved profile");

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
  const afterBadDiagnostics = await readState(store, USER_A);
  assert.deepEqual(afterBadDiagnostics?.diagnostics?.goals, diagnostics.goals);
});

test("real-estate recommendations are catalog-only, deterministic, undecided and evidence-free", async () => {
  const store = newStore();
  const requestContext = await seedWorkspace(store);
  const { profile, diagnostics } = realEstateInputs();

  const result = await execTool(strategyTools.recommendServices, {}, requestContext);
  assert.equal(result.ok, true);
  assert.equal(result.catalogOnly, true);
  assert.equal(result.undecided, true);
  assert.equal(recommendationDraftListSchema.safeParse(result.recommendations).success, true);

  const ids = result.recommendations.map((recommendation: Record<string, any>) => recommendation.serviceId);
  assert.deepEqual(ids, REAL_ESTATE_SERVICE_ORDER);
  assert.ok(ids.every((id: string) => CATALOG_SERVICE_IDS.includes(id)), "only catalog ids may be recommended");
  // Real-estate journey: WhatsApp lead qualification and appointment scheduling
  // are the top two proposals.
  assert.equal(ids[0], "whatsapp-lead-qualification");
  assert.equal(ids[1], "appointment-scheduling");

  for (const recommendation of result.recommendations as Array<Record<string, any>>) {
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
  assert.equal(recommendationDraftListSchema.safeParse(again.recommendations).success, true);

  // The read tool reflects proposals without exposing decisions.
  const state = await execTool(strategyTools.getBusinessProfile, {}, requestContext);
  assert.deepEqual(state.proposedServiceIds, REAL_ESTATE_SERVICE_ORDER);
  assert.equal(state.hasStrategyBrief, false);
  assertNoDecisionOrOwnerKeys(state, "getBusinessProfile output");
  // Pure ranking agrees with the tool output.
  assert.deepEqual(rankServices(profile, diagnostics), result.recommendations);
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
  const afterNone = await readState(store, USER_A);
  assert.deepEqual(afterNone?.recommendations, []);

  // Smaller agency: only services with real signals are proposed; catalog
  // services with no matching signal are not.
  const smaller = sparseDiagnostics({
    goals: ["Respond to WhatsApp leads faster"],
    painPoints: ["Agents qualify leads manually"],
    currentTools: ["WhatsApp Business"],
  });
  await execTool(strategyTools.saveDiagnostics, { diagnostics: smaller }, requestContext);
  const proposed = await execTool(strategyTools.recommendServices, {}, requestContext);
  assert.equal(proposed.ok, true);
  const proposedIds = proposed.recommendations.map((recommendation: Record<string, any>) => recommendation.serviceId);
  assert.equal(proposedIds.includes("whatsapp-lead-qualification"), true);
  assert.equal(proposedIds.includes("appointment-scheduling"), false);
  assert.equal(proposedIds.includes("ai-website-assistant"), false);

  // Selecting a catalog service that was not proposed is rejected, and no brief is persisted.
  const notProposed = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["appointment-scheduling"] },
    requestContext,
  );
  assert.equal(notProposed.ok, false);
  assert.equal(notProposed.error.code, "SERVICE_NOT_RECOMMENDED");
  assert.equal((await readState(store, USER_A))?.strategyBrief, null);

  const unknown = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["not-a-service"] },
    requestContext,
  );
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, "UNKNOWN_SERVICE");
  assert.equal((await readState(store, USER_A))?.strategyBrief, null);

  const duplicate = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["whatsapp-lead-qualification", "whatsapp-lead-qualification"] },
    requestContext,
  );
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.error.code, "INVALID_SELECTION");
  assert.equal((await readState(store, USER_A))?.strategyBrief, null);

  const empty = await execTool(strategyTools.generateStrategyBrief, { selectedServiceIds: [] }, requestContext);
  assert.equal(empty.error, true, "empty selection is rejected by the strict input schema");
  assert.equal((await readState(store, USER_A))?.strategyBrief, null);
});
