/**
 * Wizard draft, review/approval and step-save input fixtures.
 */
import { id, FIXED_CREATED, FIXED_SUGGESTION, FIXED_CAPTURED, type Loose } from "./common.mts";
import { makeRestaurantProfile, makeSuggestedProfile, makeRestaurantDiagnostics, makeRealEstateProfile, makeRealEstateDiagnostics } from "./profiles.mts";
import { makeAcceptedRecommendation, makeRejectedRecommendation, makeProposedRecommendation, makeRestaurantStrategyBrief, makeRealEstateStrategyBrief, makeRestaurantReviewSnapshot, makeRealEstateReviewSnapshot } from "./strategy.mts";

export function makeDraft(overrides: Loose = {}): Loose {
  return {
    schemaVersion: 1,
    id: id(900),
    currentStep: 2,
    status: "draft",
    revision: 2,
    answers: { step1: makeRestaurantProfile(), step2: makeRestaurantDiagnostics() },
    suggestions: {
      step2: {
        schemaVersion: 1,
        inputRevision: 1,
        generatedAt: FIXED_SUGGESTION,
        diagnostics: makeRestaurantDiagnostics(),
      },
    },
    reviewedRevision: null,
    reviewSnapshot: null,
    approvedAt: null,
    createdAt: FIXED_CREATED,
    updatedAt: FIXED_SUGGESTION,
    ...overrides,
  };
}

export function makeReviewDraft(overrides: Loose = {}): Loose {
  return {
    schemaVersion: 1,
    id: id(900),
    currentStep: 4,
    status: "review",
    revision: 3,
    answers: {
      step1: makeRestaurantProfile(),
      step2: makeRestaurantDiagnostics(),
      step3: { schemaVersion: 1, recommendations: [makeAcceptedRecommendation(), makeRejectedRecommendation()] },
      step4: makeRestaurantStrategyBrief(),
    },
    suggestions: {
      step3: {
        schemaVersion: 1,
        inputRevision: 2,
        generatedAt: FIXED_SUGGESTION,
        recommendations: [makeProposedRecommendation()],
      },
    },
    reviewedRevision: 3,
    reviewSnapshot: makeRestaurantReviewSnapshot(),
    approvedAt: null,
    createdAt: FIXED_CREATED,
    updatedAt: FIXED_CAPTURED,
    ...overrides,
  };
}

export function makeRealEstateReviewDraft(overrides: Loose = {}): Loose {
  return {
    schemaVersion: 1,
    id: id(901),
    currentStep: 4,
    status: "review",
    revision: 4,
    answers: {
      step1: makeRealEstateProfile(),
      step2: makeRealEstateDiagnostics(),
      step3: {
        schemaVersion: 1,
        recommendations: [
          makeAcceptedRecommendation({
            serviceId: "lead-qualification",
            rationale: "Qualify WhatsApp leads before booking viewings so agents spend time with ready buyers.",
            assumptions: ["Agents can follow a shared qualification script"],
            evidence: [],
          }),
          makeRejectedRecommendation(),
        ],
      },
      step4: makeRealEstateStrategyBrief(),
    },
    suggestions: {
      step3: {
        schemaVersion: 1,
        inputRevision: 3,
        generatedAt: FIXED_SUGGESTION,
        recommendations: [
          makeProposedRecommendation({
            serviceId: "viewing-scheduling",
            rationale: "Offer viewing slots after qualification is in place.",
            impact: "medium",
            effort: "medium",
            readiness: "medium",
            assumptions: ["Agent calendars can be shared"],
          }),
        ],
      },
    },
    reviewedRevision: 4,
    reviewSnapshot: makeRealEstateReviewSnapshot(),
    approvedAt: null,
    createdAt: FIXED_CREATED,
    updatedAt: FIXED_CAPTURED,
    ...overrides,
  };
}

export function makeSaveStepInput(step: 1 | 2 | 3 | 4): Loose {
  const base = { sessionId: id(900), expectedRevision: 2 };
  switch (step) {
    case 1:
      return {
        step: 1,
        ...base,
        answers: makeRestaurantProfile(),
        suggestions: {
          schemaVersion: 1,
          inputRevision: 2,
          generatedAt: FIXED_SUGGESTION,
          profile: makeSuggestedProfile(),
        },
      };
    case 2:
      return {
        step: 2,
        ...base,
        answers: makeRestaurantDiagnostics(),
        suggestions: {
          schemaVersion: 1,
          inputRevision: 2,
          generatedAt: FIXED_SUGGESTION,
          diagnostics: makeRestaurantDiagnostics(),
        },
      };
    case 3:
      return {
        step: 3,
        ...base,
        answers: { schemaVersion: 1, recommendations: [makeAcceptedRecommendation(), makeRejectedRecommendation()] },
        suggestions: {
          schemaVersion: 1,
          inputRevision: 2,
          generatedAt: FIXED_SUGGESTION,
          recommendations: [makeProposedRecommendation()],
        },
      };
    case 4:
      return {
        step: 4,
        ...base,
        answers: makeRestaurantStrategyBrief(),
        suggestions: {
          schemaVersion: 1,
          inputRevision: 2,
          generatedAt: FIXED_SUGGESTION,
          strategyBrief: makeRestaurantStrategyBrief(),
        },
      };
  }
}
