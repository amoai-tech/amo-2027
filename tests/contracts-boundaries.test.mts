/**
 * AMO-74 contract tests — Security and robustness tests: owner/auth-field rejection, version and payload-size bounds.
 *
 * Offline and deterministic; run with `npm test` (tsx --test tests/*.test.mts).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ZodTypeAny } from "zod";
import {
  approveWizardInputSchema,
  approvedProjectSnapshotSchema,
  businessProfileSchema,
  CONTRACT_VERSION_LABEL,
  contractRegistry,
  diagnosticsSchema,
  jsonByteLength,
  MAX_SNAPSHOT_JSON_BYTES,
  MAX_STEP_JSON_BYTES,
  recommendationSchema,
  recommendationSetSchema,
  recommendationSuggestionsSchema,
  reviewSnapshotSchema,
  roadmapSchema,
  saveWizardStepInputSchema,
  SCHEMA_VERSION,
  strategyBriefSchema,
  wizardAnswersSchema,
  wizardDraftSchema,
  wizardSuggestionsSchema,
} from "../src/lib/contracts/index.ts";
import { expectValid, expectInvalid, id, FIXED_EVIDENCE, FIXED_SUGGESTION, type Loose } from "./fixtures/contracts/common.mts";
import { makeRestaurantProfile, makeRestaurantDiagnostics } from "./fixtures/contracts/profiles.mts";
import { makeAcceptedRecommendation, makeRestaurantRoadmap, makeRestaurantStrategyBrief, makeRestaurantReviewSnapshot } from "./fixtures/contracts/strategy.mts";
import { makeHugeRecommendationSet, makeHugeSnapshot } from "./fixtures/contracts/huge.mts";
import { makeDraft, makeSaveStepInput } from "./fixtures/contracts/wizard.mts";
import { makeApprovedProject } from "./fixtures/contracts/project.mts";

test("client contracts reject owner and auth fields at every boundary", () => {
  const fixtures: Array<[string, ZodTypeAny, unknown]> = [
    ["businessProfile", businessProfileSchema, makeRestaurantProfile()],
    ["diagnostics", diagnosticsSchema, makeRestaurantDiagnostics()],
    ["recommendation", recommendationSchema, makeAcceptedRecommendation()],
    ["recommendationSet", recommendationSetSchema, { schemaVersion: 1, recommendations: [makeAcceptedRecommendation()] }],
    ["strategyBrief", strategyBriefSchema, makeRestaurantStrategyBrief()],
    ["roadmap", roadmapSchema, makeRestaurantRoadmap()],
    ["wizardDraft", wizardDraftSchema, makeDraft()],
    ["reviewSnapshot", reviewSnapshotSchema, makeRestaurantReviewSnapshot()],
    ["approvedProject", approvedProjectSnapshotSchema, makeApprovedProject()],
    ["saveWizardStepInput", saveWizardStepInputSchema, makeSaveStepInput(1)],
    ["approveWizardInput", approveWizardInputSchema, { sessionId: id(900), expectedRevision: 3 }],
  ];
  const forbiddenKeys = ["ownerId", "owner_id", "userId", "user_id", "auth", "authUserId", "createdBy"];
  const forbiddenValues: unknown[] = [id(123), "user-123", { sub: id(123) }];

  for (const [name, schema, fixture] of fixtures) {
    expectValid(schema, fixture, `${name} baseline fixture`);
    for (const key of forbiddenKeys) {
      for (const value of forbiddenValues) {
        expectInvalid(schema, { ...(fixture as Loose), [key]: value }, `${name} with ${key}`, key);
      }
    }
  }

  // The registry exposes the same top-level schemas used by DB/UI/agent boundaries.
  assert.ok(contractRegistry.businessProfile);
  assert.ok(contractRegistry.diagnostics);
  assert.ok(contractRegistry.recommendation);
  assert.ok(contractRegistry.recommendationSet);
  assert.ok(contractRegistry.strategyBrief);
  assert.ok(contractRegistry.roadmap);
  assert.ok(contractRegistry.wizardDraft);
  assert.ok(contractRegistry.reviewSnapshot);
  assert.ok(contractRegistry.approvedProject);
});

test("contract versions and payload sizes fail closed", () => {
  // Version literal is strict on every top-level artifact.
  expectInvalid(businessProfileSchema, { ...makeRestaurantProfile(), schemaVersion: 2 }, "profile v2", "schemaVersion");
  expectInvalid(diagnosticsSchema, { ...makeRestaurantDiagnostics(), schemaVersion: 2 }, "diagnostics v2", "schemaVersion");
  expectInvalid(roadmapSchema, { ...makeRestaurantRoadmap(), schemaVersion: 2 }, "roadmap v2", "schemaVersion");
  expectInvalid(strategyBriefSchema, { ...makeRestaurantStrategyBrief(), schemaVersion: 2 }, "brief v2", "schemaVersion");
  expectInvalid(wizardDraftSchema, { ...makeDraft(), schemaVersion: "1" }, "draft string version", "schemaVersion");
  expectInvalid(
    reviewSnapshotSchema,
    makeRestaurantReviewSnapshot({ schemaVersion: 2 }),
    "snapshot v2",
    "schemaVersion",
  );
  expectInvalid(approvedProjectSnapshotSchema, { ...makeApprovedProject(), schemaVersion: 2 }, "project v2", "schemaVersion");

  // Field/list size bounds.
  const longName = makeRestaurantProfile();
  longName.company.name = "N".repeat(201);
  expectInvalid(businessProfileSchema, longName, "company name too long", "company.name");

  const tooManyOfferings = makeRestaurantProfile();
  tooManyOfferings.offerings = Array.from({ length: 31 }, (_, i) => `Offering ${i + 1}`);
  expectInvalid(businessProfileSchema, tooManyOfferings, "too many offerings", "offerings");

  const tooMuchEvidence = makeRestaurantProfile();
  tooMuchEvidence.evidence = Array.from({ length: 21 }, (_, i) => ({
    field: "offerings",
    sourceUrl: `https://mapleember.example.com/${i}`,
    retrievedAt: FIXED_EVIDENCE,
    classification: "observed",
  }));
  expectInvalid(businessProfileSchema, tooMuchEvidence, "too many evidence items", "evidence");

  const longGoal = makeRestaurantDiagnostics();
  longGoal.goals = ["g".repeat(1001)];
  expectInvalid(diagnosticsSchema, longGoal, "goal too long", "goals");

  // Step payload size: four near-max recommendations exceed the 256 KiB cap.
  const hugeSet = makeHugeRecommendationSet(4);
  expectValid(recommendationSetSchema, hugeSet, "huge recommendation set is structurally valid");
  assert.ok(jsonByteLength(hugeSet) > MAX_STEP_JSON_BYTES, "fixture must exceed the step byte cap");
  expectInvalid(wizardAnswersSchema, { step3: hugeSet }, "oversized step 3 answer", "exceed");
  expectInvalid(
    wizardDraftSchema,
    makeDraft({
      currentStep: 3,
      revision: 4,
      answers: { step1: makeRestaurantProfile(), step2: makeRestaurantDiagnostics(), step3: hugeSet },
      suggestions: {},
    }),
    "oversized step 3 answer inside a draft",
    "exceed",
  );

  const hugeDraftRecommendations = hugeSet.recommendations.map(({ decision: _decision, ...draft }: Loose) => draft);
  const hugeSuggestion = {
    step3: {
      schemaVersion: 1,
      inputRevision: 0,
      generatedAt: FIXED_SUGGESTION,
      recommendations: hugeDraftRecommendations,
    },
  };
  expectInvalid(wizardSuggestionsSchema, hugeSuggestion, "oversized step 3 suggestions", "exceed");
  // The suggestion schema itself is structural only; the wizard-level payload
  // cap above is what bounds it before persistence.
  expectValid(recommendationSuggestionsSchema, hugeSuggestion.step3, "huge suggestion payload is structurally valid");

  // Snapshot size: eight near-max accepted recommendations exceed the 512 KiB cap.
  const hugeSnapshot = makeHugeSnapshot(8);
  assert.ok(jsonByteLength(hugeSnapshot) > MAX_SNAPSHOT_JSON_BYTES, "fixture must exceed the snapshot byte cap");
  expectInvalid(reviewSnapshotSchema, hugeSnapshot, "oversized review snapshot", "exceed");
  assert.equal(SCHEMA_VERSION, 1);
  assert.equal(CONTRACT_VERSION_LABEL, "amo-contracts-v1");
});
