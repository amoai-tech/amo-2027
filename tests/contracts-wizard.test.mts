/**
 * AMO-74 contract tests — Wizard draft contract tests: answers vs suggestions separation, step transitions and revision binding.
 *
 * Offline and deterministic; run with `npm test` (tsx --test tests/*.test.mts).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  profileSuggestionsSchema,
  recommendationSuggestionsSchema,
  wizardDraftSchema,
} from "../src/lib/contracts/index.ts";
import { expectValid, expectInvalid, id, FIXED_CREATED, FIXED_SUGGESTION, type Loose } from "./fixtures/contracts/common.mts";
import { makeRestaurantProfile, makeSuggestedProfile, makeRestaurantDiagnostics } from "./fixtures/contracts/profiles.mts";
import { makeProposedRecommendation, makeAcceptedRecommendation, makeRestaurantStrategyBrief } from "./fixtures/contracts/strategy.mts";
import { makeDraft, makeReviewDraft, makeSaveStepInput } from "./fixtures/contracts/wizard.mts";

test("wizard draft keeps suggestions separate from accepted answers", () => {
  const draft = expectValid(wizardDraftSchema, makeDraft(), "draft with answers and suggestions");
  assert.equal(draft.answers.step2.goals.length, 2);
  assert.equal(draft.suggestions.step2.inputRevision, 1);
  assert.equal(draft.suggestions.step2.diagnostics.goals[0], draft.answers.step2.goals[0]);
  assert.equal(draft.reviewedRevision, null);
  assert.equal(draft.reviewSnapshot, null);

  // A fresh draft has no answers; a step-1 suggestion alone does not create answers.
  const fresh = makeDraft({
    currentStep: 1,
    revision: 0,
    answers: {},
    suggestions: {
      step1: {
        schemaVersion: 1,
        inputRevision: 0,
        generatedAt: FIXED_CREATED,
        profile: makeSuggestedProfile(),
      },
    },
    createdAt: FIXED_CREATED,
    updatedAt: FIXED_CREATED,
  });
  const parsedFresh = expectValid(wizardDraftSchema, fresh, "fresh draft with step 1 suggestion");
  assert.deepEqual(parsedFresh.answers, {});
  assert.equal(parsedFresh.suggestions.step1.profile.fieldConfirmation.offerings, "suggested");

  // Suggestions may exist for the current step before its answer is saved.
  const suggestionOnlyStep3 = makeDraft({
    currentStep: 3,
    revision: 4,
    answers: { step1: makeRestaurantProfile(), step2: makeRestaurantDiagnostics() },
    suggestions: {
      step3: {
        schemaVersion: 1,
        inputRevision: 3,
        generatedAt: FIXED_SUGGESTION,
        recommendations: [makeProposedRecommendation()],
      },
    },
  });
  expectValid(wizardDraftSchema, suggestionOnlyStep3, "step 3 suggestion without an answer");

  // Pending suggestions in step 3 never become accepted answers or snapshot entries.
  const review = makeReviewDraft();
  expectValid(wizardDraftSchema, review, "review draft with a pending suggestion");
  assert.equal(
    review.answers.step3.recommendations.some((r: Loose) => r.serviceId === "reservation-automation"),
    false,
  );
  assert.equal(
    review.reviewSnapshot.recommendations.some((r: Loose) => r.serviceId === "reservation-automation"),
    false,
  );

  // AI cannot mark a suggested field confirmed; the client confirms into answers.
  const suggested = expectValid(profileSuggestionsSchema, makeSaveStepInput(1).suggestions, "profile suggestion");
  assert.equal(suggested.profile.fieldConfirmation.companyName, "suggested");
  expectInvalid(
    profileSuggestionsSchema,
    { ...makeSaveStepInput(1).suggestions, profile: makeRestaurantProfile() },
    "profile suggestion with confirmed fields",
    "confirmed",
  );

  // Suggestions have their own version and payload bounds.
  const oldSuggestionVersion = {
    ...makeSaveStepInput(3).suggestions,
    schemaVersion: 2,
  };
  expectInvalid(recommendationSuggestionsSchema, oldSuggestionVersion, "suggestion version mismatch", "schemaVersion");
});

test("wizard draft rejects invalid step transitions and stale or future suggestions", () => {
  // Answer for a step beyond currentStep.
  const futureAnswer = makeDraft({
    currentStep: 1,
    revision: 2,
    answers: { step1: makeRestaurantProfile(), step2: makeRestaurantDiagnostics() },
    suggestions: {},
  });
  expectInvalid(wizardDraftSchema, futureAnswer, "answers beyond currentStep", "step2");

  // Advancing to step 2 without step 1 answers.
  const skippedStep = makeDraft({ currentStep: 2, revision: 2, answers: {}, suggestions: {} });
  expectInvalid(wizardDraftSchema, skippedStep, "advanced to step 2 without step 1", "step1");

  // Step 4 answers without step 2 (non-contiguous prefix).
  const gapAtStep4 = makeDraft({
    currentStep: 4,
    revision: 3,
    answers: {
      step1: makeRestaurantProfile(),
      step3: { schemaVersion: 1, recommendations: [makeAcceptedRecommendation()] },
      step4: makeRestaurantStrategyBrief(),
    },
    suggestions: {},
  });
  expectInvalid(wizardDraftSchema, gapAtStep4, "answers skip step 2", "step2");

  // Suggestion for a future step.
  const futureSuggestion = makeDraft({
    currentStep: 1,
    revision: 1,
    answers: {},
    suggestions: {
      step2: {
        schemaVersion: 1,
        inputRevision: 0,
        generatedAt: FIXED_SUGGESTION,
        diagnostics: makeRestaurantDiagnostics(),
      },
    },
  });
  expectInvalid(wizardDraftSchema, futureSuggestion, "suggestion beyond currentStep", "suggestions.step2");

  // Suggestion generated from a revision newer than the draft's revision.
  const futureInputRevision = makeDraft({
    currentStep: 2,
    revision: 1,
    answers: { step1: makeRestaurantProfile(), step2: makeRestaurantDiagnostics() },
    suggestions: {
      step2: {
        schemaVersion: 1,
        inputRevision: 5,
        generatedAt: FIXED_SUGGESTION,
        diagnostics: makeRestaurantDiagnostics(),
      },
    },
  });
  expectInvalid(wizardDraftSchema, futureInputRevision, "suggestion inputRevision newer than draft", "inputRevision");

  // A step-2 suggestion from an older revision is allowed (caller discards stale ones).
  const staleSuggestion = makeDraft({
    currentStep: 2,
    revision: 2,
    answers: { step1: makeRestaurantProfile(), step2: makeRestaurantDiagnostics() },
    suggestions: {
      step2: {
        schemaVersion: 1,
        inputRevision: 0,
        generatedAt: FIXED_SUGGESTION,
        diagnostics: makeRestaurantDiagnostics(),
      },
    },
  });
  expectValid(wizardDraftSchema, staleSuggestion, "stale suggestion is structurally allowed");

  // Step/revision/status boundaries.
  expectInvalid(wizardDraftSchema, makeDraft({ currentStep: 0 }), "step 0", "currentStep");
  expectInvalid(wizardDraftSchema, makeDraft({ currentStep: 5 }), "step 5", "currentStep");
  expectInvalid(wizardDraftSchema, makeDraft({ revision: -1 }), "negative revision", "revision");
  expectInvalid(wizardDraftSchema, makeDraft({ revision: 1.5 }), "fractional revision", "revision");
  expectInvalid(wizardDraftSchema, makeDraft({ status: "paused" }), "invalid status", "status");
  expectInvalid(wizardDraftSchema, makeDraft({ ownerId: id(6) }), "ownerId on draft", "ownerId");
  expectInvalid(wizardDraftSchema, makeDraft({ owner_id: id(6) }), "owner_id on draft", "owner_id");
  expectInvalid(wizardDraftSchema, makeDraft({ schemaVersion: 2 }), "draft version", "schemaVersion");
});
