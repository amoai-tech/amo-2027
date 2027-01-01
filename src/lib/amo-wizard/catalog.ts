/**
 * AMO 2027 wizard — demo service catalog for a residential real-estate agency.
 *
 * The four services named by the MVP brief are represented here with the
 * content the mock strategy generator needs: a plain-language rationale,
 * impact/effort/readiness scores, assumptions, roadmap task templates and a
 * measurable success criterion. Service ids are lowercase kebab-case so they
 * satisfy the shared `serviceIdSchema`; `lead-qualification` and
 * `viewing-scheduling` reuse the ids already used by the real-estate contract
 * fixtures in `tests/fixtures/contracts/`.
 *
 * This file is deliberately data-only and deterministic. When the real
 * strategy agent / catalog lands, replace `SERVICE_CATALOG` (or swap
 * `buildRecommendationProposals` for the agent suggestions channel) without
 * touching the state machine or the UI.
 */
import type { EffortLevel, ImpactLevel, ReadinessLevel } from "@/lib/contracts";
import { CATALOG as STRATEGY_CATALOG } from "@/mastra/strategy/catalog";

export const SERVICE_IDS = {
  websiteAssistant: "ai-website-assistant",
  leadQualification: "lead-qualification",
  crmIntegration: "crm-integration",
  viewingScheduling: "viewing-scheduling",
} as const;

export type CatalogServiceId = (typeof SERVICE_IDS)[keyof typeof SERVICE_IDS];

export interface ServiceCatalogEntry {
  serviceId: CatalogServiceId;
  /** Customer-facing name shown on cards, briefs and the dashboard. */
  name: string;
  /** Short noun phrase used in the generated project name. */
  shortLabel: string;
  /** One-sentence description of the service. */
  summary: string;
  /** The practical outcome the agency is buying. */
  outcome: string;
  impact: ImpactLevel;
  effort: EffortLevel;
  readiness: ReadinessLevel;
  assumptions: string[];
  /** Prerequisite shown in the readiness section of the brief. */
  prerequisite: string;
  /** Scope line included in the brief when the service is accepted. */
  scopeIncluded: string;
  /** Roadmap setup tasks (phase 1). */
  setupTasks: string[];
  /** Roadmap launch/pilot tasks (phase 2). */
  launchTasks: string[];
  /** Roadmap review tasks (phase 3). */
  reviewTasks: string[];
  successCriterion: {
    description: string;
    metric: string;
    target: string;
  };
  milestone: {
    title: string;
    description: string;
  };
  /** Lowercase keywords used to rank the proposal order from diagnostics. */
  matchKeywords: string[];
}

export const SERVICE_CATALOG: ReadonlyArray<ServiceCatalogEntry> = [
  {
    serviceId: SERVICE_IDS.leadQualification,
    name: "WhatsApp lead qualification & follow-up",
    shortLabel: "lead qualification",
    summary:
      "Qualify WhatsApp enquiries with a short, consistent question flow, then route ready buyers to an agent with a follow-up nudge.",
    outcome: "Faster first replies and fewer unqualified viewings",
    impact: "high",
    effort: "medium",
    readiness: "high",
    assumptions: [
      "Agents can follow one shared qualification script",
      "The agency keeps its current WhatsApp Business number",
    ],
    prerequisite: "Agents agree the qualification questions and handoff rules",
    scopeIncluded: "WhatsApp lead qualification and follow-up flow",
    setupTasks: [
      "Map WhatsApp enquiry sources and handoff rules",
      "Agree qualification questions with the agent team",
    ],
    launchTasks: [
      "Connect WhatsApp Business to the qualification flow",
      "Pilot qualification with two agents",
    ],
    reviewTasks: ["Review pilot conversations and refine the qualification script"],
    successCriterion: {
      description: "Every WhatsApp enquiry is qualified or routed to an agent within one business hour",
      metric: "Median first response time",
      target: "<= 60 minutes",
    },
    milestone: {
      title: "Qualification live for all WhatsApp enquiries",
      description: "Every WhatsApp enquiry is qualified or routed within the one-hour target.",
    },
    matchKeywords: ["whatsapp", "enquir", "lead", "qualif", "follow-up", "follow up", "missed", "response"],
  },
  {
    serviceId: SERVICE_IDS.viewingScheduling,
    name: "Appointment & viewing scheduling",
    shortLabel: "viewing scheduling",
    summary:
      "Let qualified buyers book a viewing slot from agent availability, with confirmations and reminders handled for the team.",
    outcome: "Fewer email threads to book a viewing",
    impact: "medium",
    effort: "medium",
    readiness: "medium",
    assumptions: ["Agent calendars can be shared with the scheduling flow"],
    prerequisite: "Agents agree viewing slots and confirmation rules",
    scopeIncluded: "Viewing scheduling, confirmations and reminders",
    setupTasks: ["Confirm agent availability and viewing rules"],
    launchTasks: [
      "Enable viewing-slot booking after qualification",
      "Test confirmations and reminders with buyers",
    ],
    reviewTasks: ["Review no-show rate and adjust reminders"],
    successCriterion: {
      description: "Qualified buyers can book a viewing without email back-and-forth",
      metric: "Viewings booked online",
      target: ">= 70% of viewings",
    },
    milestone: {
      title: "Online viewing booking live for qualified buyers",
      description: "Qualified buyers choose a viewing slot without an email thread.",
    },
    matchKeywords: ["viewing", "appointment", "schedul", "calendar", "booking", "no-show", "email"],
  },
  {
    serviceId: SERVICE_IDS.websiteAssistant,
    name: "AI website assistant",
    shortLabel: "website assistant",
    summary:
      "Answer common listing and process questions on the agency website, then hand interested visitors to WhatsApp or a booking link.",
    outcome: "Routine questions answered around the clock",
    impact: "medium",
    effort: "medium",
    readiness: "medium",
    assumptions: [
      "The agency can approve answers for its top listing and process questions",
    ],
    prerequisite: "Agency approves the answer content for top questions",
    scopeIncluded: "Website assistant for listing and process questions",
    setupTasks: ["Confirm approved answers for top listing and process questions"],
    launchTasks: [
      "Publish the website assistant and route enquiries to WhatsApp",
      "Test listing questions and agent escalation",
    ],
    reviewTasks: ["Review unanswered questions and update the answer content"],
    successCriterion: {
      description: "Routine listing questions are answered on the website without an agent reply",
      metric: "Questions resolved by the assistant",
      target: ">= 60% of routine questions",
    },
    milestone: {
      title: "Website assistant published",
      description: "Routine listing and process questions are answered on the agency site.",
    },
    matchKeywords: ["website", "listing", "question", "faq", "chat", "online", "form"],
  },
  {
    serviceId: SERVICE_IDS.crmIntegration,
    name: "CRM integration",
    shortLabel: "CRM integration",
    summary:
      "Connect qualified leads, viewings and follow-ups to the agency's CRM so every enquiry is recorded without re-keying.",
    outcome: "One record for every lead and viewing",
    impact: "high",
    effort: "high",
    readiness: "low",
    assumptions: [
      "The current CRM exposes an API or import path",
      "Agents keep using the same CRM as their source of truth",
    ],
    prerequisite: "CRM access and field mapping are confirmed",
    scopeIncluded: "CRM sync for qualified leads, viewings and follow-ups",
    setupTasks: ["Map CRM fields for leads and viewings"],
    launchTasks: [
      "Connect qualified leads and viewings to the CRM",
      "Verify lead and viewing records sync correctly",
    ],
    reviewTasks: ["Review data quality and agent follow-up usage in the CRM"],
    successCriterion: {
      description: "Every qualified lead appears in the CRM within five minutes",
      metric: "Lead sync delay",
      target: "<= 5 minutes",
    },
    milestone: {
      title: "Qualified leads syncing to the CRM",
      description: "Every qualified lead and viewing is recorded in the CRM.",
    },
    matchKeywords: ["crm", "record", "re-key", "rekey", "pipeline", "database", "follow-up", "follow up"],
  },
];

const CATALOG_BY_ID = new Map<string, ServiceCatalogEntry>(
  SERVICE_CATALOG.map((entry) => [entry.serviceId, entry]),
);
const STRATEGY_CATALOG_BY_ID = new Map(
  STRATEGY_CATALOG.map((entry) => [entry.id, entry]),
);

export function getCatalogService(serviceId: string): ServiceCatalogEntry | undefined {
  return CATALOG_BY_ID.get(serviceId);
}

/** Render an arbitrary kebab-case service id as a readable label. */
export function humanizeServiceId(serviceId: string): string {
  const words = serviceId.replace(/[-_]+/g, " ").trim();
  if (words === "") return serviceId;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Display metadata for any service id. Unknown ids (for example rows written
 * by a future server catalog) degrade to a humanized label instead of failing
 * the dashboard.
 */
export function getServiceDisplay(serviceId: string): {
  serviceId: string;
  name: string;
  summary: string;
} {
  const strategyEntry = STRATEGY_CATALOG_BY_ID.get(serviceId);
  if (strategyEntry) {
    return { serviceId, name: strategyEntry.name, summary: strategyEntry.summary };
  }
  const entry = getCatalogService(serviceId);
  if (entry) return { serviceId: entry.serviceId, name: entry.name, summary: entry.summary };
  return { serviceId, name: humanizeServiceId(serviceId), summary: "" };
}
