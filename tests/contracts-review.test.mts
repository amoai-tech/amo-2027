/**
 * AMO-74 contract tests — Review snapshot and approval tests: frozen revision, rejected-recommendation exclusion and real-estate journey.
 *
 * Offline and deterministic; run with `npm test` (tsx --test tests/*.test.mts).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  approvedProjectSnapshotSchema,
  reviewSnapshotSchema,
  strategyBriefSchema,
  wizardDraftSchema,
} from "../src/lib/contracts/index.ts";
import { expectValid, expectInvalid, FIXED_APPROVED, type Loose } from "./fixtures/contracts/common.mts";
import { makeRestaurantProfile, makeSuggestedProfile, makeRestaurantDiagnostics } from "./fixtures/contracts/profiles.mts";
import { makeAcceptedRecommendation, makeRejectedRecommendation, makeRestaurantRoadmap, makeRestaurantStrategyBrief, makeRestaurantReviewSnapshot, makeRealEstateReviewSnapshot } from "./fixtures/contracts/strategy.mts";
import { makeDraft, makeReviewDraft, makeRealEstateReviewDraft } from "./fixtures/contracts/wizard.mts";
import { makeApprovedProject } from "./fixtures/contracts/project.mts";

test("review and approval require reviewedRevision and a frozen snapshot matching answers", () => {
  const review = expectValid(wizardDraftSchema, makeReviewDraft(), "valid review draft");
  assert.equal(review.reviewedRevision, 3);
  assert.equal(review.reviewSnapshot.revision, 3);
  assert.equal(review.reviewSnapshot.recommendations.length, 1);
  assert.equal(review.reviewSnapshot.recommendations[0].serviceId, "whatsapp-inquiry-triage");
  assert.equal(review.reviewSnapshot.recommendations[0].decision, "accepted");

  const approved = expectValid(
    wizardDraftSchema,
    makeReviewDraft({ status: "approved", approvedAt: FIXED_APPROVED, updatedAt: FIXED_APPROVED }),
    "valid approved draft",
  );
  assert.equal(approved.approvedAt, FIXED_APPROVED);

  // Draft/abandoned states never carry review or approval fields.
  expectInvalid(
    wizardDraftSchema,
    makeDraft({ reviewedRevision: 2, reviewSnapshot: makeRestaurantReviewSnapshot() }),
    "draft with review fields",
    "reviewedRevision",
  );
  expectInvalid(
    wizardDraftSchema,
    makeDraft({ approvedAt: FIXED_APPROVED }),
    "draft with approvedAt",
    "approvedAt",
  );
  const abandoned = makeDraft({
    status: "abandoned",
    currentStep: 1,
    revision: 1,
    answers: { step1: makeRestaurantProfile() },
    suggestions: {},
  });
  expectValid(wizardDraftSchema, abandoned, "abandoned draft");
  expectInvalid(wizardDraftSchema, { ...abandoned, approvedAt: FIXED_APPROVED }, "abandoned with approvedAt", "approvedAt");
  expectInvalid(
    wizardDraftSchema,
    { ...abandoned, reviewedRevision: 1, reviewSnapshot: makeRestaurantReviewSnapshot() },
    "abandoned with review fields",
    "reviewedRevision",
  );

  // Review/approval requirements.
  expectInvalid(wizardDraftSchema, makeReviewDraft({ reviewedRevision: null }), "review without reviewedRevision", "reviewedRevision");
  expectInvalid(wizardDraftSchema, makeReviewDraft({ reviewSnapshot: null }), "review without snapshot", "reviewSnapshot");
  expectInvalid(wizardDraftSchema, makeReviewDraft({ reviewedRevision: 2 }), "reviewedRevision mismatch", "reviewedRevision");
  expectInvalid(
    wizardDraftSchema,
    makeReviewDraft({ reviewSnapshot: makeRestaurantReviewSnapshot({ revision: 2 }) }),
    "snapshot revision mismatch",
    "reviewSnapshot.revision",
  );
  expectInvalid(wizardDraftSchema, makeReviewDraft({ status: "approved" }), "approved without approvedAt", "approvedAt");
  expectInvalid(wizardDraftSchema, makeReviewDraft({ approvedAt: FIXED_APPROVED }), "review with approvedAt", "approvedAt");

  const missingStep3: Loose = makeReviewDraft();
  delete missingStep3.answers.step3;
  expectInvalid(wizardDraftSchema, missingStep3, "review without step 3 answer", "step3");

  const reviewAtStep3 = makeReviewDraft({
    currentStep: 3,
    revision: 3,
    answers: {
      step1: makeRestaurantProfile(),
      step2: makeRestaurantDiagnostics(),
      step3: { schemaVersion: 1, recommendations: [makeAcceptedRecommendation()] },
    },
    suggestions: {},
  });
  expectInvalid(wizardDraftSchema, reviewAtStep3, "review while not on step 4", "currentStep");

  // The frozen snapshot must match the saved answers at the reviewed revision.
  const changedDiagnostics = makeRestaurantDiagnostics();
  changedDiagnostics.goals = ["A different goal"];
  expectInvalid(
    wizardDraftSchema,
    makeReviewDraft({ reviewSnapshot: makeRestaurantReviewSnapshot({ diagnostics: changedDiagnostics }) }),
    "snapshot diagnostics differ from answers",
    "reviewSnapshot.diagnostics",
  );

  const changedBrief = { ...makeRestaurantStrategyBrief(), nextAction: "A different next action" };
  expectInvalid(
    wizardDraftSchema,
    makeReviewDraft({ reviewSnapshot: makeRestaurantReviewSnapshot({ strategyBrief: changedBrief }) }),
    "snapshot strategy brief differs from answers",
    "reviewSnapshot.strategyBrief",
  );

  const unconfirmedSnapshot = makeRestaurantReviewSnapshot({ profile: makeSuggestedProfile() });
  expectInvalid(reviewSnapshotSchema, unconfirmedSnapshot, "snapshot with unconfirmed profile", "fieldConfirmation");
  expectInvalid(
    wizardDraftSchema,
    makeReviewDraft({ reviewSnapshot: unconfirmedSnapshot }),
    "draft whose snapshot has unconfirmed profile",
    "reviewSnapshot.profile",
  );

  // An accepted recommendation missing from the snapshot is stale.
  const extraAccepted = makeAcceptedRecommendation({
    serviceId: "reservation-automation",
    rationale: "Automate reservation confirmations once triage is live.",
    impact: "medium",
    effort: "high",
    readiness: "low",
    assumptions: ["Triage handoff is proven first"],
    evidence: [],
  });
  const staleAccepted = makeReviewDraft({
    answers: {
      step1: makeRestaurantProfile(),
      step2: makeRestaurantDiagnostics(),
      step3: { schemaVersion: 1, recommendations: [makeAcceptedRecommendation(), extraAccepted, makeRejectedRecommendation()] },
      step4: makeRestaurantStrategyBrief(),
    },
  });
  expectInvalid(wizardDraftSchema, staleAccepted, "snapshot omits a newly accepted recommendation", "reviewSnapshot.recommendations");
});

test("real-estate journey validates through review and exclusion of a rejected recommendation", () => {
  const snapshot = makeRealEstateReviewSnapshot();
  expectValid(reviewSnapshotSchema, snapshot, "real-estate review snapshot");
  const draft = expectValid(wizardDraftSchema, makeRealEstateReviewDraft(), "real-estate review draft");
  assert.equal(draft.reviewSnapshot.recommendations.length, 1);
  assert.equal(draft.reviewSnapshot.recommendations[0].serviceId, "lead-qualification");
  assert.equal(
    draft.answers.step3.recommendations.some((r: Loose) => r.serviceId === "loyalty-marketing-automation" && r.decision === "rejected"),
    true,
  );
  assert.equal(
    draft.reviewSnapshot.recommendations.some((r: Loose) => r.serviceId === "loyalty-marketing-automation"),
    false,
  );
  assert.equal(
    draft.reviewSnapshot.strategyBrief.roadmap.phases.some((phase: Loose) =>
      (phase.serviceIds ?? []).includes("loyalty-marketing-automation"),
    ),
    false,
  );
});

test("rejected recommendations cannot enter the review snapshot or approved project", () => {
  // Snapshot containing a rejected decision is invalid.
  expectInvalid(
    reviewSnapshotSchema,
    makeRestaurantReviewSnapshot({ recommendations: [makeAcceptedRecommendation(), makeRejectedRecommendation()] }),
    "snapshot with rejected recommendation",
    "decision",
  );

  // selectedServiceIds must equal accepted services (rejected cannot be selected).
  const selectedRejected = makeRestaurantReviewSnapshot();
  selectedRejected.strategyBrief.selectedServiceIds = ["whatsapp-inquiry-triage", "loyalty-marketing-automation"];
  expectInvalid(reviewSnapshotSchema, selectedRejected, "selectedServiceIds includes rejected service", "selectedServiceIds");

  const missingAccepted = makeRestaurantReviewSnapshot();
  missingAccepted.strategyBrief.selectedServiceIds = ["reservation-automation"];
  expectInvalid(reviewSnapshotSchema, missingAccepted, "selectedServiceIds omits accepted service", "selectedServiceIds");

  // A roadmap referencing a rejected service fails even before the snapshot check.
  const rejectedRoadmap = makeRestaurantRoadmap();
  rejectedRoadmap.phases[0].serviceIds = ["loyalty-marketing-automation"];
  expectInvalid(
    strategyBriefSchema,
    { ...makeRestaurantStrategyBrief(), roadmap: rejectedRoadmap },
    "roadmap phase references rejected service",
    "not in selectedServiceIds",
  );
  expectInvalid(
    reviewSnapshotSchema,
    makeRestaurantReviewSnapshot({ strategyBrief: { ...makeRestaurantStrategyBrief(), roadmap: rejectedRoadmap } }),
    "snapshot roadmap references rejected service",
    "not in selectedServiceIds",
  );

  // An accepted recommendation list with zero accepted is not reviewable.
  expectInvalid(
    reviewSnapshotSchema,
    makeRestaurantReviewSnapshot({ recommendations: [] }),
    "snapshot with no accepted recommendations",
    "recommendations",
  );

  // Approved project built from a bad snapshot fails; the valid project excludes rejected.
  const badProject = makeApprovedProject({
    approvedBrief: makeRestaurantReviewSnapshot({ recommendations: [makeAcceptedRecommendation(), makeRejectedRecommendation()] }),
  });
  expectInvalid(approvedProjectSnapshotSchema, badProject, "project brief with rejected recommendation", "decision");

  const extraServiceProject = makeApprovedProject();
  extraServiceProject.phases[0].serviceIds = ["whatsapp-inquiry-triage", "loyalty-marketing-automation"];
  expectInvalid(
    approvedProjectSnapshotSchema,
    extraServiceProject,
    "approved project phase adds a service outside the approved roadmap",
    "serviceIds",
  );

  const missingServiceProject = makeApprovedProject();
  delete missingServiceProject.phases[1].serviceIds;
  expectInvalid(
    approvedProjectSnapshotSchema,
    missingServiceProject,
    "approved project phase omits the approved roadmap serviceIds",
    "serviceIds",
  );

  const project = expectValid(approvedProjectSnapshotSchema, makeApprovedProject(), "valid approved project");
  assert.equal(project.approvedBrief.recommendations.every((r: Loose) => r.decision === "accepted"), true);
  assert.equal(project.approvedBrief.recommendations.length, 1);
});
