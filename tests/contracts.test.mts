/**
 * AMO-74 contract tests — offline, deterministic, no network.
 *
 * Run with the plan's native test command (once the `test` script from PR #4 /
 * Fix 5 is on the branch, or directly):
 *   npx tsx --test tests/contracts.test.mts
 *
 * Covers valid restaurant/real-estate fixtures, missing fields, negative and
 * inverted budgets, invalid step transitions, unknown keys (including forged
 * owner/auth fields), size/version bounds, JSON round-trip, suggestion/answer
 * separation, review snapshot freezing, rejected-recommendation exclusion and
 * approved project snapshot/progress semantics.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ZodTypeAny } from "zod";
import {
  approveWizardInputSchema,
  approvedProjectSnapshotSchema,
  businessProfileSchema,
  computeProjectProgress,
  confirmedBusinessProfileSchema,
  CONTRACT_VERSION_LABEL,
  contractRegistry,
  diagnosticsSchema,
  jsonByteLength,
  MAX_SNAPSHOT_JSON_BYTES,
  MAX_STEP_JSON_BYTES,
  prepareReviewInputSchema,
  profileSuggestionsSchema,
  projectProgressSchema,
  recommendationDraftSchema,
  recommendationSchema,
  recommendationSetSchema,
  recommendationSuggestionsSchema,
  reviewSnapshotSchema,
  roadmapSchema,
  saveWizardStepInputSchema,
  SCHEMA_VERSION,
  strategyBriefSchema,
  suggestedBusinessProfileSchema,
  wizardAnswersSchema,
  wizardDraftSchema,
  wizardSuggestionsSchema,
} from "../src/lib/contracts/index.ts";

// ---------------------------------------------------------------------------
// Helpers and deterministic fixtures
// ---------------------------------------------------------------------------

function issueText(result: { success: true; data: unknown } | { success: false; error: { issues: Array<{ path: Array<string | number>; message: string }> } }): string {
  if (result.success) return "";
  return result.error.issues
    .map((issue) => `${issue.path.join(".") || "<root>"}:${issue.message}`)
    .join(" | ");
}

function expectValid(schema: ZodTypeAny, value: unknown, label: string): any {
  const result = schema.safeParse(value);
  if (!result.success) {
    assert.fail(`${label}: expected valid, got ${issueText(result)}`);
  }
  return result.data;
}

function expectInvalid(schema: ZodTypeAny, value: unknown, label: string, fragment?: string): void {
  const result = schema.safeParse(value);
  assert.equal(result.success, false, `${label}: expected invalid but parsed successfully`);
  if (result.success) return;
  if (fragment !== undefined) {
    const text = issueText(result);
    assert.ok(text.includes(fragment), `${label}: expected issue containing "${fragment}", got: ${text}`);
  }
}

/** Valid v4 UUIDs with deterministic suffixes. */
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const FIXED_CREATED = "2026-12-22T14:45:00.000Z";
const FIXED_EVIDENCE = "2026-12-22T14:50:00.000Z";
const FIXED_SUGGESTION = "2026-12-22T14:58:00.000Z";
const FIXED_CAPTURED = "2026-12-22T15:05:00.000Z";
const FIXED_APPROVED = "2026-12-22T15:10:00.000Z";
const FIXED_REVIEWED_AT = "2026-12-22T15:08:00.000Z";

type Loose = Record<string, any>;

function makeRestaurantProfile(): Loose {
  return {
    schemaVersion: 1,
    company: {
      name: "Maple & Ember Kitchen",
      website: "https://mapleember.example.com",
      description: "Neighbourhood restaurant in Halifax serving seasonal Canadian food.",
    },
    industry: "Full-service restaurant",
    offerings: ["Dine-in", "Weekend brunch", "Catering"],
    segments: ["Local diners", "Small event hosts"],
    geography: ["Halifax, Nova Scotia"],
    objectives: ["Reduce missed reservation calls", "Answer routine menu questions faster"],
    unknowns: ["Current monthly enquiry volume", "Front-of-house team size"],
    evidence: [
      {
        field: "offerings",
        sourceUrl: "https://mapleember.example.com/menu",
        retrievedAt: FIXED_EVIDENCE,
        classification: "observed",
        quote: "Dine-in, brunch and catering menus",
      },
      {
        field: "segments",
        sourceUrl: "https://mapleember.example.com/catering",
        retrievedAt: "2026-12-22T14:51:00.000Z",
        classification: "inferred",
        quote: "Catering for small events",
      },
    ],
    fieldConfirmation: {
      companyName: "confirmed",
      industry: "confirmed",
      offerings: "confirmed",
      segments: "confirmed",
      geography: "confirmed",
      objectives: "confirmed",
    },
  };
}

function makeSuggestedProfile(): Loose {
  return {
    schemaVersion: 1,
    company: {
      name: "Maple & Ember Kitchen",
      website: "https://mapleember.example.com",
      description: "Neighbourhood restaurant in Halifax serving seasonal Canadian food.",
    },
    industry: null,
    offerings: ["Dine-in", "Weekend brunch", "Catering"],
    segments: [],
    geography: ["Halifax, Nova Scotia"],
    objectives: [],
    unknowns: ["Cuisine detail", "Customer segments"],
    evidence: [
      {
        field: "offerings",
        sourceUrl: "https://mapleember.example.com/menu",
        retrievedAt: FIXED_EVIDENCE,
        classification: "observed",
        quote: "Dine-in, brunch and catering menus",
      },
    ],
    fieldConfirmation: {
      companyName: "suggested",
      industry: "unknown",
      offerings: "suggested",
      segments: "unknown",
      geography: "suggested",
      objectives: "unknown",
    },
  };
}

function makeRealEstateProfile(): Loose {
  return {
    schemaVersion: 1,
    company: {
      name: "Harbourview Realty",
      website: "https://harbourview.example.com",
      description: "Independent residential real-estate agency.",
    },
    industry: "Residential real estate agency",
    offerings: ["Home sales", "Buyer representation", "Property management"],
    segments: ["First-time buyers", "Relocation clients"],
    geography: ["Dartmouth, Nova Scotia", "Halifax, Nova Scotia"],
    objectives: ["Respond to every WhatsApp enquiry within an hour", "Qualify leads before booking viewings"],
    unknowns: ["Average deals per agent per month"],
    evidence: [
      {
        field: "offerings",
        sourceUrl: "https://harbourview.example.com/services",
        retrievedAt: "2026-12-22T14:40:00.000Z",
        classification: "observed",
      },
    ],
    fieldConfirmation: {
      companyName: "confirmed",
      industry: "confirmed",
      offerings: "confirmed",
      segments: "confirmed",
      geography: "confirmed",
      objectives: "confirmed",
    },
  };
}

function makeRestaurantDiagnostics(): Loose {
  return {
    schemaVersion: 1,
    goals: ["Stop missing reservation enquiries", "Free up front-of-house staff time"],
    painPoints: ["Calls go unanswered during peak service", "Repeat menu questions by phone"],
    currentTools: ["Phone line", "Paper reservation book", "Instagram"],
    volume: { description: "Approximately 120 reservation enquiries per month", monthlyEnquiries: 120 },
    budget: { currency: "CAD", minMinor: 150000, maxMinor: 400000, notes: "CAD $1,500-$4,000 for the first phase" },
    constraints: ["No new point-of-sale system this quarter"],
    readiness: {
      level: "medium",
      dataMaturity: "low",
      teamCapacity: "medium",
      processClarity: "medium",
      budgetConfirmed: true,
      notes: "Owner can review drafts weekly.",
    },
    unknowns: ["Peak staff headcount"],
  };
}

function makeRealEstateDiagnostics(): Loose {
  return {
    schemaVersion: 1,
    goals: ["Stop losing WhatsApp enquiries", "Qualify buyers before booking viewings"],
    painPoints: ["Enquiries arrive after hours and are missed", "Agents qualify leads manually"],
    currentTools: ["MLS listing portal", "WhatsApp Business", "Email"],
    volume: { description: "About 80 WhatsApp enquiries per month", monthlyEnquiries: 80, monthlyTransactions: 6 },
    budget: { currency: "CAD", minMinor: 500000, maxMinor: 1200000 },
    constraints: ["No CRM replacement this year"],
    readiness: { level: "high", dataMaturity: "medium", teamCapacity: "high", processClarity: "medium", budgetConfirmed: true },
    unknowns: ["Weekend coverage"],
  };
}

function makeProposedRecommendation(overrides: Loose = {}): Loose {
  return {
    serviceId: "reservation-automation",
    rationale: "Automate reservation confirmations and reminders once triage is live.",
    impact: "high",
    effort: "high",
    readiness: "low",
    assumptions: ["Peak service schedule is documented first"],
    evidence: [],
    ...overrides,
  };
}

function makeAcceptedRecommendation(overrides: Loose = {}): Loose {
  return makeProposedRecommendation({
    serviceId: "whatsapp-inquiry-triage",
    rationale: "Most missed enquiries arrive during peak service; triage routes them to a shared inbox with a response target.",
    impact: "high",
    effort: "medium",
    readiness: "medium",
    assumptions: ["The restaurant already uses a WhatsApp Business number"],
    evidence: [
      {
        field: "painPoints",
        sourceUrl: "https://mapleember.example.com/contact",
        retrievedAt: "2026-12-22T14:52:00.000Z",
        classification: "observed",
        quote: "Call us during opening hours",
      },
    ],
    decision: "accepted",
    ...overrides,
  });
}

function makeRejectedRecommendation(overrides: Loose = {}): Loose {
  return makeProposedRecommendation({
    serviceId: "loyalty-marketing-automation",
    rationale: "Loyalty campaigns could grow repeat visits, but there is no clean customer list yet.",
    impact: "medium",
    effort: "high",
    readiness: "low",
    assumptions: ["A customer list can be exported"],
    evidence: [],
    decision: "rejected",
    ...overrides,
  });
}

function makeRestaurantRoadmap(): Loose {
  return {
    schemaVersion: 1,
    phases: [
      {
        id: id(101),
        position: 1,
        title: "Discovery and handoff setup",
        targetDate: "2027-01-15",
        status: "planned",
        serviceIds: ["whatsapp-inquiry-triage"],
        tasks: [
          {
            id: id(111),
            position: 1,
            title: "Confirm business hours and handoff owner",
            status: "todo",
            dueDate: "2026-12-24",
            completedAt: null,
          },
          {
            id: id(112),
            position: 2,
            title: "Connect WhatsApp Business number",
            status: "todo",
            dueDate: "2026-12-27",
            completedAt: null,
          },
        ],
      },
      {
        id: id(102),
        position: 2,
        title: "Launch triage and review",
        targetDate: "2027-02-05",
        status: "planned",
        serviceIds: ["whatsapp-inquiry-triage"],
        tasks: [
          {
            id: id(121),
            position: 1,
            title: "Review FAQ and routing draft",
            status: "done",
            dueDate: "2026-12-22",
            completedAt: "2026-12-22T14:59:00.000Z",
          },
          {
            id: id(122),
            position: 2,
            title: "Go live with triage and test escalation",
            status: "todo",
            dueDate: "2027-01-20",
            completedAt: null,
          },
        ],
      },
    ],
    milestones: [
      {
        id: id(131),
        title: "Triage live for peak service",
        description: "Shared inbox answers every enquiry within the agreed response target.",
        targetDate: "2027-01-20",
        phaseId: id(102),
      },
      { id: id(132), title: "First monthly review complete", targetDate: "2027-02-05", phaseId: id(102) },
    ],
    successCriteria: [
      {
        id: id(141),
        description: "Every missed call during peak service receives a triage reply within 15 minutes",
        metric: "Median first response time",
        target: "<= 15 minutes",
        serviceId: "whatsapp-inquiry-triage",
      },
      { id: id(142), description: "Front-of-house lead confirms the weekly review cadence" },
    ],
  };
}

function makeRealEstateRoadmap(): Loose {
  return {
    schemaVersion: 1,
    phases: [
      {
        id: id(201),
        position: 1,
        title: "Discovery and lead-routing setup",
        targetDate: "2027-01-20",
        status: "planned",
        serviceIds: ["lead-qualification"],
        tasks: [
          {
            id: id(211),
            position: 1,
            title: "Map enquiry sources and handoff rules",
            status: "todo",
            dueDate: "2027-01-05",
            completedAt: null,
          },
          {
            id: id(212),
            position: 2,
            title: "Draft qualification questions",
            status: "todo",
            dueDate: "2027-01-12",
            completedAt: null,
          },
        ],
      },
      {
        id: id(202),
        position: 2,
        title: "Pilot and review",
        targetDate: "2027-02-12",
        status: "planned",
        serviceIds: ["lead-qualification"],
        tasks: [
          {
            id: id(221),
            position: 1,
            title: "Pilot WhatsApp qualification with two agents",
            status: "todo",
            dueDate: "2027-02-01",
            completedAt: null,
          },
        ],
      },
    ],
    milestones: [{ id: id(231), title: "Qualification live for all WhatsApp enquiries", targetDate: "2027-02-12", phaseId: id(202) }],
    successCriteria: [
      {
        id: id(241),
        description: "Every WhatsApp enquiry is qualified or routed within one hour",
        metric: "Qualified response time",
        target: "<= 60 minutes",
        serviceId: "lead-qualification",
      },
    ],
  };
}

function makeRestaurantStrategyBrief(): Loose {
  return {
    schemaVersion: 1,
    executiveSummary: "Start with WhatsApp inquiry triage, then add reservation automation after the handoff is proven.",
    selectedServiceIds: ["whatsapp-inquiry-triage"],
    readiness: {
      level: "medium",
      rationale: "The owner can review drafts weekly and the front-of-house lead owns the handoff, but peak-season capacity is tight.",
      risks: [
        {
          description: "Peak service delays the initial review",
          severity: "medium",
          mitigation: "Schedule setup before the weekend rush.",
        },
      ],
      prerequisites: ["WhatsApp Business number access", "Owner confirms handoff owner"],
      scope: {
        included: ["WhatsApp inquiry triage", "FAQ routing draft", "Escalation test"],
        excluded: ["Loyalty marketing automation", "Point-of-sale changes"],
      },
    },
    roadmap: makeRestaurantRoadmap(),
    nextAction: "Confirm business hours and handoff owner",
    assumptions: ["Owner can spend two hours per week reviewing drafts"],
  };
}

function makeRealEstateStrategyBrief(): Loose {
  return {
    schemaVersion: 1,
    executiveSummary: "Qualify WhatsApp leads before viewings so agents spend time with ready buyers.",
    selectedServiceIds: ["lead-qualification"],
    readiness: {
      level: "high",
      rationale: "Agents already use WhatsApp Business and the broker can approve scripts this month.",
      risks: [{ description: "Agents may keep answering manually during the pilot", severity: "low" }],
      prerequisites: ["Broker approves qualification scripts", "Two agents join the pilot"],
      scope: {
        included: ["Lead qualification flow", "Handoff rules", "Pilot review"],
        excluded: ["CRM replacement", "Loyalty marketing", "Follow-up sequences"],
      },
    },
    roadmap: makeRealEstateRoadmap(),
    nextAction: "Map enquiry sources and handoff rules",
    assumptions: ["Broker reviews the pilot weekly"],
  };
}

function makeRestaurantReviewSnapshot(overrides: Loose = {}): Loose {
  return {
    schemaVersion: 1,
    revision: 3,
    capturedAt: FIXED_CAPTURED,
    profile: makeRestaurantProfile(),
    diagnostics: makeRestaurantDiagnostics(),
    recommendations: [makeAcceptedRecommendation()],
    strategyBrief: makeRestaurantStrategyBrief(),
    ...overrides,
  };
}

function makeRealEstateReviewSnapshot(overrides: Loose = {}): Loose {
  return {
    schemaVersion: 1,
    revision: 4,
    capturedAt: FIXED_CAPTURED,
    profile: makeRealEstateProfile(),
    diagnostics: makeRealEstateDiagnostics(),
    recommendations: [
      makeAcceptedRecommendation({
        serviceId: "lead-qualification",
        rationale: "Qualify WhatsApp leads before booking viewings so agents spend time with ready buyers.",
        assumptions: ["Agents can follow a shared qualification script"],
        evidence: [],
      }),
    ],
    strategyBrief: makeRealEstateStrategyBrief(),
    ...overrides,
  };
}

function makeDraft(overrides: Loose = {}): Loose {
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

function makeReviewDraft(overrides: Loose = {}): Loose {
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

function makeRealEstateReviewDraft(overrides: Loose = {}): Loose {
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

function makeProjectPhases(): Loose[] {
  return [
    {
      id: id(1001),
      position: 1,
      title: "Discovery and handoff setup",
      targetDate: "2027-01-15",
      status: "in_progress",
      tasks: [
        {
          id: id(1011),
          position: 1,
          title: "Confirm business hours and handoff owner",
          status: "done",
          dueDate: "2026-12-24",
          completedAt: "2026-12-23T16:00:00.000Z",
        },
        {
          id: id(1012),
          position: 2,
          title: "Connect WhatsApp Business number",
          status: "todo",
          dueDate: "2026-12-27",
          completedAt: null,
        },
      ],
    },
    {
      id: id(1002),
      position: 2,
      title: "Launch triage and review",
      targetDate: "2027-02-05",
      status: "planned",
      tasks: [
        {
          id: id(1021),
          position: 1,
          title: "Review FAQ and routing draft",
          status: "done",
          dueDate: "2026-12-22",
          completedAt: "2026-12-22T14:59:00.000Z",
        },
        {
          id: id(1022),
          position: 2,
          title: "Go live with triage and test escalation",
          status: "todo",
          dueDate: "2027-01-20",
          completedAt: null,
        },
      ],
    },
  ];
}

function makeApprovedProject(overrides: Loose = {}): Loose {
  return {
    schemaVersion: 1,
    id: id(950),
    sourceSessionId: id(900),
    sourceRevision: 3,
    name: "Maple & Ember Kitchen - WhatsApp triage plan",
    status: "active",
    approvedAt: FIXED_APPROVED,
    approvedBrief: makeRestaurantReviewSnapshot(),
    phases: makeProjectPhases(),
    ...overrides,
  };
}

function makeHugeRecommendation(serviceId: string, index: number, decision = "accepted"): Loose {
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

function makeHugeRecommendationSet(count: number): Loose {
  return {
    schemaVersion: 1,
    recommendations: Array.from({ length: count }, (_, i) => makeHugeRecommendation(`huge-service-${i + 1}`, i + 1)),
  };
}

function makeHugeSnapshot(count: number): Loose {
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

function makeSaveStepInput(step: 1 | 2 | 3 | 4): Loose {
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

// ---------------------------------------------------------------------------
// Business profile (step 1)
// ---------------------------------------------------------------------------

test("business profiles validate for restaurant and real-estate scenarios", () => {
  const restaurant = expectValid(businessProfileSchema, makeRestaurantProfile(), "restaurant profile");
  assert.equal(restaurant.company.name, "Maple & Ember Kitchen");
  assert.equal(restaurant.fieldConfirmation.companyName, "confirmed");
  assert.equal(restaurant.evidence[0].field, "offerings");
  expectValid(confirmedBusinessProfileSchema, makeRestaurantProfile(), "restaurant confirmed profile");

  const realEstate = expectValid(businessProfileSchema, makeRealEstateProfile(), "real-estate profile");
  assert.equal(realEstate.industry, "Residential real estate agency");
  expectValid(confirmedBusinessProfileSchema, makeRealEstateProfile(), "real-estate confirmed profile");

  const suggested = expectValid(suggestedBusinessProfileSchema, makeSuggestedProfile(), "suggested profile");
  assert.equal(suggested.fieldConfirmation.offerings, "suggested");
  assert.equal(suggested.industry, null);
  // The same suggestion may be saved as a draft answer while unconfirmed.
  expectValid(businessProfileSchema, makeSuggestedProfile(), "suggested profile in draft");
});

test("business profile rejects missing fields and unknown keys", () => {
  const missingIndustry: Loose = { ...makeRestaurantProfile() };
  delete missingIndustry.industry;
  expectInvalid(businessProfileSchema, missingIndustry, "missing industry", "industry");

  const missingCompany: Loose = { ...makeRestaurantProfile() };
  delete missingCompany.company;
  expectInvalid(businessProfileSchema, missingCompany, "missing company", "company");

  const missingConfirmation: Loose = { ...makeRestaurantProfile() };
  delete missingConfirmation.fieldConfirmation;
  expectInvalid(businessProfileSchema, missingConfirmation, "missing fieldConfirmation", "fieldConfirmation");

  expectInvalid(businessProfileSchema, { ...makeRestaurantProfile(), ownerId: id(1) }, "ownerId on profile", "ownerId");
  expectInvalid(businessProfileSchema, { ...makeRestaurantProfile(), owner_id: id(1) }, "owner_id on profile", "owner_id");
  expectInvalid(businessProfileSchema, { ...makeRestaurantProfile(), userId: id(1) }, "userId on profile", "userId");

  const unknownNested = makeRestaurantProfile();
  unknownNested.company.headcount = 42;
  expectInvalid(businessProfileSchema, unknownNested, "unknown nested company key", "headcount");

  const badVersion = { ...makeRestaurantProfile(), schemaVersion: 2 };
  expectInvalid(businessProfileSchema, badVersion, "unsupported profile version", "schemaVersion");
});

test("business profile enforces per-field confirmation, unknowns and per-field evidence", () => {
  const confirmedEmptyOfferings = makeRestaurantProfile();
  confirmedEmptyOfferings.offerings = [];
  expectInvalid(businessProfileSchema, confirmedEmptyOfferings, "confirmed empty offerings", "offerings");

  const unknownWithValue = makeRestaurantProfile();
  unknownWithValue.fieldConfirmation.geography = "unknown";
  expectInvalid(businessProfileSchema, unknownWithValue, "unknown geography with value", "geography");

  const unknownWithoutValue = makeRestaurantProfile();
  unknownWithoutValue.fieldConfirmation.geography = "unknown";
  unknownWithoutValue.geography = [];
  const unknownParsed = expectValid(businessProfileSchema, unknownWithoutValue, "unknown geography with empty list");
  assert.equal(unknownParsed.fieldConfirmation.geography, "unknown");

  const unknownIndustryWithValue = makeRestaurantProfile();
  unknownIndustryWithValue.fieldConfirmation.industry = "unknown";
  expectInvalid(businessProfileSchema, unknownIndustryWithValue, "unknown industry with value", "industry");

  const unknownIndustry = makeRestaurantProfile();
  unknownIndustry.fieldConfirmation.industry = "unknown";
  unknownIndustry.industry = null;
  expectValid(businessProfileSchema, unknownIndustry, "unknown industry null");

  const evidenceMissingField = makeRestaurantProfile();
  evidenceMissingField.evidence = [
    { sourceUrl: "https://mapleember.example.com/menu", retrievedAt: FIXED_EVIDENCE, classification: "observed" },
  ];
  expectInvalid(businessProfileSchema, evidenceMissingField, "profile evidence without field", "field");

  const evidenceBadField = makeRestaurantProfile();
  evidenceBadField.evidence = [
    { field: "headcount", sourceUrl: "https://mapleember.example.com/about", retrievedAt: FIXED_EVIDENCE, classification: "observed" },
  ];
  expectInvalid(businessProfileSchema, evidenceBadField, "profile evidence bad field", "headcount");

  const badClassification = makeRestaurantProfile();
  badClassification.evidence[0].classification = "guessed";
  expectInvalid(businessProfileSchema, badClassification, "invalid evidence classification", "classification");

  // Draft answers may keep suggested fields; approval cannot.
  const unconfirmed = makeRestaurantProfile();
  unconfirmed.fieldConfirmation.offerings = "suggested";
  expectValid(businessProfileSchema, unconfirmed, "draft keeps suggested field");
  expectInvalid(confirmedBusinessProfileSchema, unconfirmed, "confirmed rejects suggested field", "suggested");
  expectInvalid(suggestedBusinessProfileSchema, makeRestaurantProfile(), "suggestion rejects confirmed fields", "confirmed");

  const unknownCompany = makeRestaurantProfile();
  unknownCompany.fieldConfirmation.companyName = "unknown";
  unknownCompany.company.name = null;
  expectValid(businessProfileSchema, unknownCompany, "unknown company name draft");
  expectInvalid(confirmedBusinessProfileSchema, unknownCompany, "confirmed requires company name", "companyName");
});

test("public evidence and website URLs reject private, credentialed and non-http destinations", () => {
  const badUrls = [
    "http://localhost:3000/menu",
    "https://127.0.0.1/menu",
    "https://10.0.0.5/menu",
    "https://192.168.1.10/menu",
    "https://172.16.0.1/menu",
    "https://169.254.169.254/latest/meta-data",
    "https://100.64.0.1/menu",
    "https://user:pass@mapleember.example.com/menu",
    "ftp://mapleember.example.com/menu",
    "javascript:alert(1)",
    "https://intranet/menu",
    "http://[::1]/menu",
    "http://[::ffff:127.0.0.1]/menu",
  ];
  for (const badUrl of badUrls) {
    const profile = makeRestaurantProfile();
    profile.evidence = [{ field: "offerings", sourceUrl: badUrl, retrievedAt: FIXED_EVIDENCE, classification: "observed" }];
    expectInvalid(businessProfileSchema, profile, `bad evidence url ${badUrl}`, "sourceUrl");

    const badWebsite = makeRestaurantProfile();
    badWebsite.company.website = badUrl;
    expectInvalid(businessProfileSchema, badWebsite, `bad website url ${badUrl}`, "website");
  }

  const noWebsite = makeRestaurantProfile();
  noWebsite.company.website = null;
  expectValid(businessProfileSchema, noWebsite, "null website allowed");

  const offsetTimestamp = makeRestaurantProfile();
  offsetTimestamp.evidence[0].retrievedAt = "2026-12-22T09:50:00-05:00";
  expectValid(businessProfileSchema, offsetTimestamp, "offset timestamp evidence");
});

// ---------------------------------------------------------------------------
// Diagnostics (step 2)
// ---------------------------------------------------------------------------

test("diagnostics validate goals, pain, tools, budget/currency, readiness and unknowns", () => {
  expectValid(diagnosticsSchema, makeRestaurantDiagnostics(), "restaurant diagnostics");
  expectValid(diagnosticsSchema, makeRealEstateDiagnostics(), "real-estate diagnostics");

  const emptyGoals = { ...makeRestaurantDiagnostics(), goals: [] };
  expectInvalid(diagnosticsSchema, emptyGoals, "empty goals", "goals");

  const emptyPain = { ...makeRestaurantDiagnostics(), painPoints: [] };
  expectInvalid(diagnosticsSchema, emptyPain, "empty painPoints", "painPoints");

  const missingReadiness: Loose = { ...makeRestaurantDiagnostics() };
  delete missingReadiness.readiness;
  expectInvalid(diagnosticsSchema, missingReadiness, "missing readiness", "readiness");

  const badReadiness = { ...makeRestaurantDiagnostics(), readiness: { level: "extreme" } };
  expectInvalid(diagnosticsSchema, badReadiness, "invalid readiness level", "level");

  const missingBudget: Loose = { ...makeRestaurantDiagnostics() };
  delete missingBudget.budget;
  expectInvalid(diagnosticsSchema, missingBudget, "missing budget", "budget");

  const negativeBudget = {
    ...makeRestaurantDiagnostics(),
    budget: { currency: "CAD", minMinor: -100, maxMinor: 100000 },
  };
  expectInvalid(diagnosticsSchema, negativeBudget, "negative budget", "minMinor");

  const invertedBudget = {
    ...makeRestaurantDiagnostics(),
    budget: { currency: "CAD", minMinor: 200000, maxMinor: 100000 },
  };
  expectInvalid(diagnosticsSchema, invertedBudget, "inverted budget", "maxMinor");

  const badCurrency = {
    ...makeRestaurantDiagnostics(),
    budget: { currency: "cad", minMinor: 0, maxMinor: 100000 },
  };
  expectInvalid(diagnosticsSchema, badCurrency, "lowercase currency", "currency");

  const fractionalBudget = {
    ...makeRestaurantDiagnostics(),
    budget: { currency: "CAD", minMinor: 100.5, maxMinor: 200 },
  };
  expectInvalid(diagnosticsSchema, fractionalBudget, "fractional minor units", "minMinor");

  const missingVolume: Loose = { ...makeRestaurantDiagnostics() };
  delete missingVolume.volume;
  expectInvalid(diagnosticsSchema, missingVolume, "missing volume", "volume");

  const unknownBudget = {
    ...makeRestaurantDiagnostics(),
    budget: { currency: "USD", minMinor: null, maxMinor: null },
  };
  expectValid(diagnosticsSchema, unknownBudget, "unknown budget (both null)");

  const openEndedBudget = {
    ...makeRestaurantDiagnostics(),
    budget: { currency: "USD", minMinor: 50000, maxMinor: null },
  };
  expectValid(diagnosticsSchema, openEndedBudget, "open-ended budget");

  const nullVolume = { ...makeRestaurantDiagnostics(), volume: null };
  expectValid(diagnosticsSchema, nullVolume, "unknown volume (null)");

  const negativeVolume = {
    ...makeRestaurantDiagnostics(),
    volume: { description: "Bad count", monthlyEnquiries: -1 },
  };
  expectInvalid(diagnosticsSchema, negativeVolume, "negative volume", "monthlyEnquiries");

  const longGoal = { ...makeRestaurantDiagnostics(), goals: ["g".repeat(1001)] };
  expectInvalid(diagnosticsSchema, longGoal, "goal too long", "goals");

  expectInvalid(diagnosticsSchema, { ...makeRestaurantDiagnostics(), ownerId: id(2) }, "ownerId on diagnostics", "ownerId");
  expectInvalid(diagnosticsSchema, { ...makeRestaurantDiagnostics(), owner_id: id(2) }, "owner_id on diagnostics", "owner_id");
  expectInvalid(diagnosticsSchema, { ...makeRestaurantDiagnostics(), schemaVersion: 2 }, "diagnostics version", "schemaVersion");
});

// ---------------------------------------------------------------------------
// Recommendations (step 3)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Roadmap
// ---------------------------------------------------------------------------

test("roadmap validates ordered phases, tasks, milestones and success criteria", () => {
  expectValid(roadmapSchema, makeRestaurantRoadmap(), "restaurant roadmap");
  expectValid(roadmapSchema, makeRealEstateRoadmap(), "real-estate roadmap");

  const swappedPhases = makeRestaurantRoadmap();
  swappedPhases.phases.reverse();
  expectInvalid(roadmapSchema, swappedPhases, "phase positions out of order", "position");

  const duplicatePhasePosition = makeRestaurantRoadmap();
  duplicatePhasePosition.phases[1].position = 1;
  expectInvalid(roadmapSchema, duplicatePhasePosition, "duplicate phase position", "position");

  const taskGap = makeRestaurantRoadmap();
  taskGap.phases[0].tasks[1].position = 3;
  expectInvalid(roadmapSchema, taskGap, "task position gap", "position");

  const doneWithoutCompletedAt = makeRestaurantRoadmap();
  doneWithoutCompletedAt.phases[1].tasks[0].completedAt = null;
  expectInvalid(roadmapSchema, doneWithoutCompletedAt, "done task without completedAt", "completedAt");

  const todoWithCompletedAt = makeRestaurantRoadmap();
  todoWithCompletedAt.phases[0].tasks[0].completedAt = FIXED_EVIDENCE;
  expectInvalid(roadmapSchema, todoWithCompletedAt, "todo task with completedAt", "completedAt");

  const danglingMilestone = makeRestaurantRoadmap();
  danglingMilestone.milestones[0].phaseId = id(999);
  expectInvalid(roadmapSchema, danglingMilestone, "milestone references missing phase", "phaseId");

  const duplicateMilestone = makeRestaurantRoadmap();
  duplicateMilestone.milestones[1].id = duplicateMilestone.milestones[0].id;
  expectInvalid(roadmapSchema, duplicateMilestone, "duplicate milestone id", "id");

  const duplicateTaskId = makeRestaurantRoadmap();
  duplicateTaskId.phases[1].tasks[0].id = duplicateTaskId.phases[0].tasks[0].id;
  expectInvalid(roadmapSchema, duplicateTaskId, "duplicate task id across phases", "id");

  const tooManyPhases = makeRestaurantRoadmap();
  tooManyPhases.phases = [1, 2, 3, 4].map((n) => ({
    id: id(300 + n),
    position: n,
    title: `Phase ${n}`,
    status: "planned",
    tasks: [],
  }));
  tooManyPhases.milestones = [];
  tooManyPhases.successCriteria = [];
  expectInvalid(roadmapSchema, tooManyPhases, "more than three phases", "phases");

  const tooManyTasks = makeRestaurantRoadmap();
  tooManyTasks.phases[0].tasks = Array.from({ length: 13 }, (_, i) => ({
    id: id(400 + i),
    position: i + 1,
    title: `Task ${i + 1}`,
    status: "todo",
  }));
  expectInvalid(roadmapSchema, tooManyTasks, "more than twelve tasks in a phase", "tasks");

  const emptyPhases = { ...makeRestaurantRoadmap(), phases: [], milestones: [], successCriteria: [] };
  expectInvalid(roadmapSchema, emptyPhases, "roadmap requires at least one phase", "phases");

  const badPhaseStatus = makeRestaurantRoadmap();
  badPhaseStatus.phases[0].status = "done";
  expectInvalid(roadmapSchema, badPhaseStatus, "invalid phase status", "status");

  const badTaskStatus = makeRestaurantRoadmap();
  badTaskStatus.phases[0].tasks[0].status = "completed";
  expectInvalid(roadmapSchema, badTaskStatus, "invalid task status", "status");

  const duplicateService = makeRestaurantRoadmap();
  duplicateService.phases[0].serviceIds = ["whatsapp-inquiry-triage", "whatsapp-inquiry-triage"];
  expectInvalid(roadmapSchema, duplicateService, "duplicate phase service id", "serviceIds");

  expectInvalid(roadmapSchema, { ...makeRestaurantRoadmap(), ownerId: id(4) }, "ownerId on roadmap", "ownerId");
  expectInvalid(roadmapSchema, { ...makeRestaurantRoadmap(), schemaVersion: 2 }, "roadmap version", "schemaVersion");
});

// ---------------------------------------------------------------------------
// Strategy brief (step 4)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Wizard draft, suggestions and review semantics
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Rejected recommendations and approval snapshot
// ---------------------------------------------------------------------------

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

  const project = expectValid(approvedProjectSnapshotSchema, makeApprovedProject(), "valid approved project");
  assert.equal(project.approvedBrief.recommendations.every((r: Loose) => r.decision === "accepted"), true);
  assert.equal(project.approvedBrief.recommendations.length, 1);
});

// ---------------------------------------------------------------------------
// Approved project snapshot and progress
// ---------------------------------------------------------------------------

test("approved project snapshot validates structure, source revision and status", () => {
  const project = expectValid(approvedProjectSnapshotSchema, makeApprovedProject(), "approved project");
  assert.equal(project.sourceRevision, 3);
  assert.equal(project.approvedBrief.revision, 3);
  assert.equal(project.phases.length, 2);
  assert.equal(project.phases[0].tasks.length, 2);

  expectValid(approvedProjectSnapshotSchema, makeApprovedProject({ status: "paused" }), "paused project");
  expectValid(approvedProjectSnapshotSchema, makeApprovedProject({ status: "complete" }), "complete project");

  expectInvalid(approvedProjectSnapshotSchema, makeApprovedProject({ sourceRevision: 2 }), "sourceRevision mismatch", "sourceRevision");
  expectInvalid(
    approvedProjectSnapshotSchema,
    makeApprovedProject({ approvedBrief: makeRestaurantReviewSnapshot({ revision: 2 }) }),
    "brief revision mismatch",
    "sourceRevision",
  );

  const renamedPhase = makeApprovedProject();
  renamedPhase.phases[0].title = "A different phase title";
  expectInvalid(approvedProjectSnapshotSchema, renamedPhase, "phase title differs from brief", "title");

  const retargetedPhase = makeApprovedProject();
  retargetedPhase.phases[0].targetDate = "2027-03-01";
  expectInvalid(approvedProjectSnapshotSchema, retargetedPhase, "phase targetDate differs from brief", "targetDate");

  const renamedTask = makeApprovedProject();
  renamedTask.phases[1].tasks[0].title = "A different task";
  expectInvalid(approvedProjectSnapshotSchema, renamedTask, "task title differs from brief", "title");

  const missingTask = makeApprovedProject();
  missingTask.phases[0].tasks = missingTask.phases[0].tasks.slice(0, 1);
  expectInvalid(approvedProjectSnapshotSchema, missingTask, "task count differs from brief", "tasks");

  const missingPhase = makeApprovedProject();
  missingPhase.phases = missingPhase.phases.slice(0, 1);
  expectInvalid(approvedProjectSnapshotSchema, missingPhase, "phase count differs from brief", "phases");

  // Status and completion may progress after approval without changing structure.
  const progressed = makeApprovedProject();
  progressed.phases[0].status = "complete";
  progressed.phases[0].tasks[1] = {
    ...progressed.phases[0].tasks[1],
    status: "done",
    completedAt: "2026-12-23T17:00:00.000Z",
  };
  const parsedProgressed = expectValid(approvedProjectSnapshotSchema, progressed, "progressed project still valid");
  assert.equal(parsedProgressed.phases[0].status, "complete");

  expectInvalid(approvedProjectSnapshotSchema, { ...makeApprovedProject(), ownerId: id(77) }, "ownerId on project", "ownerId");
  expectInvalid(approvedProjectSnapshotSchema, { ...makeApprovedProject(), owner_id: id(77) }, "owner_id on project", "owner_id");
  expectInvalid(approvedProjectSnapshotSchema, { ...makeApprovedProject(), userId: id(77) }, "userId on project", "userId");
  expectInvalid(approvedProjectSnapshotSchema, { ...makeApprovedProject(), auth: { sub: id(77) } }, "auth on project", "auth");
  expectInvalid(approvedProjectSnapshotSchema, { ...makeApprovedProject(), schemaVersion: 2 }, "project version", "schemaVersion");
});

test("progress counts exclude canceled tasks and handle zero denominators", () => {
  const progress = computeProjectProgress([
    {
      tasks: [{ status: "done" }, { status: "todo" }, { status: "doing" }, { status: "canceled" }],
    },
  ]);
  assert.deepEqual(progress, { total: 3, completed: 1, remaining: 2, canceled: 1, percent: 33 });
  expectValid(projectProgressSchema, progress, "mixed progress");

  const empty = computeProjectProgress([{ tasks: [] }]);
  assert.deepEqual(empty, { total: 0, completed: 0, remaining: 0, canceled: 0, percent: null });
  expectValid(projectProgressSchema, empty, "empty progress");

  const allCanceled = computeProjectProgress([{ tasks: [{ status: "canceled" }, { status: "canceled" }] }]);
  assert.equal(allCanceled.total, 0);
  assert.equal(allCanceled.percent, null);
  expectValid(projectProgressSchema, allCanceled, "all-canceled progress");

  expectInvalid(
    projectProgressSchema,
    { total: 3, completed: 1, remaining: 1, canceled: 0, percent: 33 },
    "total != completed + remaining",
    "total",
  );
  expectInvalid(
    projectProgressSchema,
    { total: 2, completed: 1, remaining: 1, canceled: 0, percent: 10 },
    "percent mismatch",
    "percent",
  );
  expectInvalid(
    projectProgressSchema,
    { total: 0, completed: 0, remaining: 0, canceled: 0, percent: 0 },
    "zero denominator must be null",
    "percent",
  );

  // Computed progress from the approved project fixture: 2 done / 4 countable tasks.
  const project = expectValid(approvedProjectSnapshotSchema, makeApprovedProject(), "project for progress");
  const projectProgress = computeProjectProgress(project.phases);
  assert.deepEqual(projectProgress, { total: 4, completed: 2, remaining: 2, canceled: 0, percent: 50 });
  expectValid(projectProgressSchema, projectProgress, "project progress");
});

// ---------------------------------------------------------------------------
// Client contracts never declare or accept owner/auth fields
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Version and size bounds
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// RPC input contracts
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// JSON round-trip
// ---------------------------------------------------------------------------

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
