/**
 * Recommendation, roadmap, strategy brief and review snapshot fixtures (steps 3-4).
 */
import { id, FIXED_CAPTURED, type Loose } from "./common.mts";
import { makeRestaurantProfile, makeRestaurantDiagnostics, makeRealEstateProfile, makeRealEstateDiagnostics } from "./profiles.mts";

export function makeProposedRecommendation(overrides: Loose = {}): Loose {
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

export function makeAcceptedRecommendation(overrides: Loose = {}): Loose {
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

export function makeRejectedRecommendation(overrides: Loose = {}): Loose {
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

export function makeRestaurantRoadmap(): Loose {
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

export function makeRealEstateRoadmap(): Loose {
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

export function makeRestaurantStrategyBrief(): Loose {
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

export function makeRealEstateStrategyBrief(): Loose {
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

export function makeRestaurantReviewSnapshot(overrides: Loose = {}): Loose {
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

export function makeRealEstateReviewSnapshot(overrides: Loose = {}): Loose {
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
