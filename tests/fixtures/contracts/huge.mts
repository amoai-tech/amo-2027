/**
 * Near-maximum payload builders used to test the 256 KiB / 512 KiB JSON size caps.
 */
import { FIXED_EVIDENCE, type Loose } from "./common.mts";
import { makeRestaurantReviewSnapshot, makeRestaurantRoadmap, makeRestaurantStrategyBrief } from "./strategy.mts";

export function makeHugeRecommendation(serviceId: string, index: number, decision = "accepted"): Loose {
  return {
    serviceId,
    rationale: "r".repeat(1000),
    impact: "high",
    effort: "high",
    readiness: "low",
    assumptions: Array.from({ length: 15 }, () => "a".repeat(1000)),
    evidence: Array.from({ length: 20 }, (_, i) => ({
      field: "offerings",
      sourceUrl: `https://mapleember.example.com/${"p".repeat(1900)}/${index}-${i}`,
      retrievedAt: FIXED_EVIDENCE,
      classification: "observed",
      quote: "q".repeat(1000),
    })),
    decision,
  };
}

export function makeHugeRecommendationSet(count: number): Loose {
  return {
    schemaVersion: 1,
    recommendations: Array.from({ length: count }, (_, i) => makeHugeRecommendation(`huge-service-${i + 1}`, i + 1)),
  };
}

export function makeHugeSnapshot(count: number): Loose {
  const serviceIds = Array.from({ length: count }, (_, i) => `huge-service-${i + 1}`);
  const roadmap = makeRestaurantRoadmap();
  roadmap.phases.forEach((phase: Loose) => {
    phase.serviceIds = [serviceIds[0]];
  });
  roadmap.successCriteria.forEach((criterion: Loose) => {
    if (criterion.serviceId !== undefined) criterion.serviceId = serviceIds[0];
  });
  const brief = { ...makeRestaurantStrategyBrief(), selectedServiceIds: serviceIds, roadmap };
  return makeRestaurantReviewSnapshot({
    recommendations: serviceIds.map((serviceId, i) => makeHugeRecommendation(serviceId, i + 1)),
    strategyBrief: brief,
  });
}
