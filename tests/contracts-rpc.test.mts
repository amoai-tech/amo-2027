/**
 * AMO-74 contract tests — RPC input and JSON round-trip tests.
 *
 * Offline and deterministic; run with `npm test` (tsx --test tests/*.test.mts).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  approveWizardInputSchema,
  approvedProjectSnapshotSchema,
  businessProfileSchema,
  prepareReviewInputSchema,
  saveWizardStepInputSchema,
  SCHEMA_VERSION,
  wizardDraftSchema,
} from "../src/lib/contracts/index.ts";
import { expectValid, expectInvalid, id, FIXED_EVIDENCE, FIXED_SUGGESTION, FIXED_APPROVED, type Loose } from "./fixtures/contracts/common.mts";
import { makeRestaurantProfile, makeRestaurantDiagnostics } from "./fixtures/contracts/profiles.mts";
import { makeAcceptedRecommendation } from "./fixtures/contracts/strategy.mts";
import { makeReviewDraft, makeSaveStepInput } from "./fixtures/contracts/wizard.mts";
import { makeApprovedProject } from "./fixtures/contracts/project.mts";

test("step save and approval inputs validate step-specific payloads", () => {
  for (const step of [1, 2, 3, 4] as const) {
    expectValid(saveWizardStepInputSchema, makeSaveStepInput(step), `step ${step} save input`);
    expectInvalid(saveWizardStepInputSchema, { ...makeSaveStepInput(step), step: 5 }, `step ${step} with step 5`, "step");
  }

  // Wrong answer shape for the declared step.
  expectInvalid(
    saveWizardStepInputSchema,
    { ...makeSaveStepInput(2), answers: makeRestaurantProfile() },
    "step 2 with profile answers",
    "answers",
  );
  expectInvalid(
    saveWizardStepInputSchema,
    { ...makeSaveStepInput(1), answers: makeRestaurantDiagnostics() },
    "step 1 with diagnostics answers",
    "answers",
  );

  // Step 3 suggestions cannot contain decided recommendations.
  const decidedSuggestion = makeSaveStepInput(3);
  decidedSuggestion.suggestions = {
    schemaVersion: 1,
    inputRevision: 2,
    generatedAt: FIXED_SUGGESTION,
    recommendations: [makeAcceptedRecommendation()],
  };
  expectInvalid(saveWizardStepInputSchema, decidedSuggestion, "decided recommendation in step 3 suggestion", "decision");

  // Revision bounds and unknown keys.
  expectInvalid(
    saveWizardStepInputSchema,
    { ...makeSaveStepInput(1), expectedRevision: -1 },
    "negative expected revision",
    "expectedRevision",
  );
  expectInvalid(
    saveWizardStepInputSchema,
    { ...makeSaveStepInput(1), ownerId: id(900) },
    "ownerId on save step",
    "ownerId",
  );

  // prepare_review and approve_wizard take only session id + expected revision.
  expectValid(prepareReviewInputSchema, { sessionId: id(900), expectedRevision: 3 }, "prepare review input");
  expectValid(approveWizardInputSchema, { sessionId: id(900), expectedRevision: 3 }, "approve input");
  expectInvalid(approveWizardInputSchema, { sessionId: "not-a-uuid", expectedRevision: 3 }, "bad session id", "sessionId");
  expectInvalid(
    approveWizardInputSchema,
    { sessionId: id(900), expectedRevision: 3, ownerId: id(1) },
    "ownerId on approve",
    "ownerId",
  );
  expectInvalid(
    prepareReviewInputSchema,
    { sessionId: id(900), expectedRevision: -1 },
    "negative review revision",
    "expectedRevision",
  );
});

test("valid contracts survive a JSON round-trip", () => {
  const reviewDraft = expectValid(wizardDraftSchema, makeReviewDraft(), "review draft before round-trip");
  const reviewDraftJson = JSON.parse(JSON.stringify(reviewDraft));
  const reviewDraftAfter = expectValid(wizardDraftSchema, reviewDraftJson, "review draft after round-trip");
  assert.deepEqual(reviewDraftAfter, reviewDraft);

  const approvedDraft = expectValid(
    wizardDraftSchema,
    makeReviewDraft({ status: "approved", approvedAt: FIXED_APPROVED, updatedAt: FIXED_APPROVED }),
    "approved draft before round-trip",
  );
  assert.deepEqual(
    expectValid(wizardDraftSchema, JSON.parse(JSON.stringify(approvedDraft)), "approved draft after round-trip"),
    approvedDraft,
  );

  const project = expectValid(approvedProjectSnapshotSchema, makeApprovedProject(), "project before round-trip");
  assert.deepEqual(
    expectValid(approvedProjectSnapshotSchema, JSON.parse(JSON.stringify(project)), "project after round-trip"),
    project,
  );

  const profile = expectValid(
    businessProfileSchema,
    JSON.parse(JSON.stringify(makeRestaurantProfile())),
    "profile after round-trip",
  );
  assert.equal(profile.schemaVersion, SCHEMA_VERSION);
  assert.deepEqual(profile.evidence[0].retrievedAt, FIXED_EVIDENCE);

  // Trimming is deterministic across a round-trip.
  const padded: Loose = { ...makeRestaurantProfile() };
  padded.company = { ...padded.company, name: "  Maple & Ember Kitchen  " };
  const firstParse = expectValid(businessProfileSchema, padded, "padded profile first parse");
  const secondParse = expectValid(
    businessProfileSchema,
    JSON.parse(JSON.stringify(firstParse)),
    "padded profile second parse",
  );
  assert.deepEqual(secondParse, firstParse);
  assert.equal(firstParse.company.name, "Maple & Ember Kitchen");
});
