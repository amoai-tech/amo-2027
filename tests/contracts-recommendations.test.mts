/**
 * AMO-74 contract tests — Recommendation (step 3) and strategy brief (step 4) contract tests.
 *
 * Offline and deterministic; run with `npm test` (tsx --test tests/*.test.mts).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  recommendationDraftSchema,
  recommendationSchema,
  recommendationSetSchema,
  strategyBriefSchema,
} from "../src/lib/contracts/index.ts";
import { expectValid, expectInvalid, id, type Loose } from "./fixtures/contracts/common.mts";
import { makeProposedRecommendation, makeAcceptedRecommendation, makeRejectedRecommendation, makeRestaurantRoadmap, makeRestaurantStrategyBrief, makeRealEstateStrategyBrief } from "./fixtures/contracts/strategy.mts";

test("recommendations validate impact, effort, readiness, assumptions, evidence and decisions", () => {
  const accepted = expectValid(recommendationSchema, makeAcceptedRecommendation(), "accepted recommendation");
  assert.equal(accepted.decision, "accepted");
  const rejected = expectValid(recommendationSchema, makeRejectedRecommendation(), "rejected recommendation");
  assert.equal(rejected.decision, "rejected");

  const proposal = expectValid(recommendationDraftSchema, makeProposedRecommendation(), "undecided proposal");
  assert.equal("decision" in proposal, false);
  expectInvalid(
    recommendationDraftSchema,
    { ...makeProposedRecommendation(), decision: "accepted" },
    "proposal cannot carry a decision",
    "decision",
  );

  expectValid(
    recommendationSetSchema,
    { schemaVersion: 1, recommendations: [makeAcceptedRecommendation(), makeRejectedRecommendation()] },
    "recommendation set with accepted and rejected",
  );
  expectValid(recommendationSetSchema, { schemaVersion: 1, recommendations: [] }, "empty recommendation set");

  expectInvalid(
    recommendationSetSchema,
    { schemaVersion: 1, recommendations: [makeAcceptedRecommendation(), makeAcceptedRecommendation()] },
    "duplicate service ids",
    "serviceId",
  );

  expectInvalid(recommendationSchema, { ...makeAcceptedRecommendation(), impact: "certain" }, "invalid impact", "impact");
  expectInvalid(recommendationSchema, { ...makeAcceptedRecommendation(), effort: "huge" }, "invalid effort", "effort");
  expectInvalid(recommendationSchema, { ...makeAcceptedRecommendation(), readiness: "maybe" }, "invalid readiness", "readiness");
  expectInvalid(recommendationSchema, { ...makeAcceptedRecommendation(), decision: "pending" }, "invalid decision", "decision");
  expectInvalid(recommendationSchema, { ...makeAcceptedRecommendation(), serviceId: "WhatsApp Triage" }, "bad serviceId", "serviceId");

  const missingAssumptions: Loose = { ...makeAcceptedRecommendation() };
  delete missingAssumptions.assumptions;
  expectInvalid(recommendationSchema, missingAssumptions, "missing assumptions", "assumptions");

  const missingEvidence: Loose = { ...makeAcceptedRecommendation() };
  delete missingEvidence.evidence;
  expectInvalid(recommendationSchema, missingEvidence, "missing evidence", "evidence");

  const badAlternative = {
    ...makeAcceptedRecommendation(),
    alternatives: [{ serviceId: "whatsapp-inquiry-triage", reason: "Repeats the recommendation" }],
  };
  expectInvalid(recommendationSchema, badAlternative, "alternative repeats main service", "alternatives");

  const duplicateAlternative = {
    ...makeAcceptedRecommendation(),
    alternatives: [
      { serviceId: "reservation-automation", reason: "First alternative" },
      { serviceId: "reservation-automation", reason: "Second alternative" },
    ],
  };
  expectInvalid(recommendationSchema, duplicateAlternative, "duplicate alternatives", "alternatives");

  expectInvalid(recommendationSchema, { ...makeAcceptedRecommendation(), ownerId: id(3) }, "ownerId on recommendation", "ownerId");
  expectInvalid(
    recommendationSetSchema,
    { schemaVersion: 2, recommendations: [] },
    "recommendation set version",
    "schemaVersion",
  );
});

test("strategy brief validates selected services, readiness, roadmap links and assumptions", () => {
  const brief = expectValid(strategyBriefSchema, makeRestaurantStrategyBrief(), "restaurant brief");
  assert.equal(brief.selectedServiceIds[0], "whatsapp-inquiry-triage");
  expectValid(strategyBriefSchema, makeRealEstateStrategyBrief(), "real-estate brief");

  const missingReadiness: Loose = { ...makeRestaurantStrategyBrief() };
  delete missingReadiness.readiness;
  expectInvalid(strategyBriefSchema, missingReadiness, "missing readiness assessment", "readiness");

  const missingNextAction: Loose = { ...makeRestaurantStrategyBrief() };
  delete missingNextAction.nextAction;
  expectInvalid(strategyBriefSchema, missingNextAction, "missing nextAction", "nextAction");

  const noSelected = { ...makeRestaurantStrategyBrief(), selectedServiceIds: [] };
  expectInvalid(strategyBriefSchema, noSelected, "no selected services", "selectedServiceIds");

  const duplicateSelected = {
    ...makeRestaurantStrategyBrief(),
    selectedServiceIds: ["whatsapp-inquiry-triage", "whatsapp-inquiry-triage"],
  };
  expectInvalid(strategyBriefSchema, duplicateSelected, "duplicate selected services", "selectedServiceIds");

  const roadmapUsesUnselected = makeRestaurantRoadmap();
  roadmapUsesUnselected.phases[0].serviceIds = ["loyalty-marketing-automation"];
  expectInvalid(
    strategyBriefSchema,
    { ...makeRestaurantStrategyBrief(), roadmap: roadmapUsesUnselected },
    "phase references a service outside selectedServiceIds",
    "not in selectedServiceIds",
  );

  const criterionUsesUnselected = makeRestaurantRoadmap();
  criterionUsesUnselected.successCriteria[0].serviceId = "loyalty-marketing-automation";
  expectInvalid(
    strategyBriefSchema,
    { ...makeRestaurantStrategyBrief(), roadmap: criterionUsesUnselected },
    "success criterion references a service outside selectedServiceIds",
    "not in selectedServiceIds",
  );

  expectInvalid(strategyBriefSchema, { ...makeRestaurantStrategyBrief(), ownerId: id(5) }, "ownerId on brief", "ownerId");
  expectInvalid(strategyBriefSchema, { ...makeRestaurantStrategyBrief(), schemaVersion: 2 }, "brief version", "schemaVersion");
});
