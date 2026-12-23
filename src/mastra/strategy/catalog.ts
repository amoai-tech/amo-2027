/**
 * AMO 2027 — the approved five-service AI strategy catalog.
 *
 * This module is DATA plus small catalog helpers only. Signal matching and
 * ranking live in `ranking.ts`; roadmap/brief construction lives in `plan.ts`
 * and `brief.ts`. Everything is pure and offline: no model, network or clock.
 *
 * Catalog-only rule: only these five services may ever be proposed, selected,
 * scoped or placed on a roadmap by the strategy agent.
 */
import type { CatalogService, CatalogSummaryEntry } from "./types";

export const CATALOG: readonly CatalogService[] = [
  {
    id: "whatsapp-lead-qualification",
    name: "WhatsApp lead qualification & follow-up",
    summary:
      "Qualify WhatsApp enquiries with a short script, route ready leads to an agent, and follow up so enquiries are not missed.",
    capabilities: ["Qualification questions", "Lead routing and handoff", "Follow-up reminders", "Response-time tracking"],
    phase: 1,
    impact: "high",
    effort: "medium",
    readiness: "medium",
    prerequisites: [
      "WhatsApp Business number access",
      "Named agent to own the shared inbox and response target",
    ],
    assumptions: [
      "The agency already uses WhatsApp Business or can enable it",
      "Agents can follow a shared qualification script",
    ],
    setupTasks: [
      "Map WhatsApp enquiry sources and handoff rules",
      "Draft qualification questions and the response target",
    ],
    launchTasks: [
      "Pilot WhatsApp qualification with two agents",
      "Enable follow-up reminders and escalation for unanswered enquiries",
    ],
    successCriteria: [
      {
        description: "Every WhatsApp enquiry is qualified or routed to an agent within one hour",
        metric: "Median first response time",
        target: "<= 60 minutes",
      },
      {
        description: "Agents confirm the qualification script works for buyers and sellers",
        metric: "Pilot agent sign-off",
        target: "2 agents",
      },
    ],
    signals: [
      {
        weight: 4,
        fields: ["goals", "painPoints"],
        keywords: ["whatsapp"],
        reason: "goals or pain points mention WhatsApp",
      },
      {
        weight: 3,
        fields: ["goals", "painPoints"],
        keywords: ["missed", "miss", "missing", "after hours", "after-hours", "unanswered", "losing", "lost"],
        reason: "enquiries are missed or arrive after hours",
      },
      {
        weight: 3,
        fields: ["goals", "painPoints"],
        keywords: ["lead", "leads", "enquir*", "inquir*", "qualif*"],
        reason: "the agency wants to qualify or respond to leads",
      },
      {
        weight: 2,
        fields: ["currentTools"],
        keywords: ["whatsapp"],
        reason: "WhatsApp is already in the current tool stack",
      },
      {
        weight: 1,
        fields: ["industry", "offerings", "segments", "objectives"],
        keywords: ["real estate", "realty", "propert*", "buyer*", "seller*", "viewing*"],
        reason: "the business is a real-estate agency",
      },
    ],
  },
  {
    id: "appointment-scheduling",
    name: "Appointment scheduling",
    summary:
      "Let qualified buyers and sellers book viewings or calls from a shared calendar with confirmations and reminders.",
    capabilities: ["Shared viewing calendar", "Booking confirmations", "Reminders", "Reschedule and no-show handling"],
    phase: 2,
    impact: "high",
    effort: "medium",
    readiness: "medium",
    prerequisites: [
      "Access to the agency's viewing calendar or booking process",
      "Agreed viewing slots and handoff rules",
    ],
    assumptions: [
      "Viewing availability can be represented as bookable slots",
      "Agents accept a shared booking calendar",
    ],
    setupTasks: ["Confirm viewing slots, handoff rules, and calendar access"],
    launchTasks: [
      "Launch viewing booking with confirmations and reminders",
      "Test rescheduling and no-show follow-up with the pilot agents",
    ],
    successCriteria: [
      {
        description: "Qualified buyers can book a viewing without manual back-and-forth",
        metric: "Viewings booked through the scheduling flow",
        target: ">= 50% of qualified viewings",
      },
      {
        description: "Viewing confirmations and reminders are sent before each appointment",
        metric: "Reminder delivery coverage",
        target: "100% of booked viewings",
      },
    ],
    signals: [
      {
        weight: 4,
        fields: ["goals", "objectives", "painPoints"],
        keywords: ["appointment*", "viewing*", "book*", "schedul*", "calendar", "showing*"],
        reason: "goals or pain points mention viewings or appointment booking",
      },
      {
        weight: 2,
        fields: ["goals", "objectives", "painPoints"],
        keywords: ["qualif*"],
        reason: "qualification should lead into booked viewings",
      },
      {
        weight: 1,
        fields: ["currentTools"],
        keywords: ["calendar", "paper", "phone", "spreadsheet*"],
        reason: "booking is currently manual",
      },
    ],
  },
  {
    id: "ai-website-assistant",
    name: "AI website assistant",
    summary:
      "Answer website visitor questions about listings and services, capture enquiry details, and route serious buyers or sellers to the right agent.",
    capabilities: ["Approved FAQ answers", "Listing and service questions", "Enquiry capture", "Agent handoff"],
    phase: 1,
    impact: "medium",
    effort: "medium",
    readiness: "high",
    prerequisites: ["Approved FAQ and service answers", "Agency website access"],
    assumptions: [
      "The agency website can embed a chat widget or hosted assistant",
      "Answers are limited to approved agency content",
    ],
    setupTasks: [
      "Collect approved FAQ, listing, and service answers",
      "Draft the website assistant conversation and handoff rules",
    ],
    launchTasks: ["Publish the website assistant and test lead handoff"],
    successCriteria: [
      {
        description: "Website visitors receive an answer or a handoff path without waiting for an agent",
        metric: "Website enquiries answered by the assistant",
        target: ">= 70% during the pilot",
      },
    ],
    signals: [
      {
        weight: 3,
        fields: ["goals", "painPoints", "objectives"],
        keywords: ["website*", "web", "online", "faq*", "after hours", "after-hours", "chat*"],
        reason: "website visitors need answers outside agent hours",
      },
      {
        weight: 2,
        fields: ["website"],
        keywords: [],
        reason: "the agency has a public website to support",
      },
      {
        weight: 1,
        fields: ["industry", "offerings", "segments", "objectives"],
        keywords: ["real estate", "realty", "propert*", "buyer*", "seller*", "viewing*"],
        reason: "property enquiries are a good fit for website answers",
      },
    ],
  },
  {
    id: "crm-integration",
    name: "CRM integration",
    summary:
      "Connect enquiries, qualification outcomes and follow-up tasks into the agency's existing CRM or lead list so nothing lives only in inboxes.",
    capabilities: ["Lead and enquiry sync", "Stage and ownership mapping", "Follow-up tasks", "Duplicate handling"],
    phase: 3,
    impact: "medium",
    effort: "high",
    readiness: "low",
    prerequisites: [
      "Read/write access to the existing CRM or lead list",
      "Agreed lead stages and ownership rules",
    ],
    assumptions: [
      "The agency keeps its existing CRM or lead list; this is an integration, not a replacement",
      "Lead stages can be mapped to the qualification flow",
    ],
    setupTasks: [
      "Map lead stages, fields, and ownership in the existing CRM or lead list",
      "Connect enquiry and qualification outcomes to the CRM",
    ],
    launchTasks: [
      "Sync new enquiries and follow-up tasks to the CRM",
      "Review data quality and duplicate handling with the agency",
    ],
    successCriteria: [
      {
        description: "Every qualified lead is recorded in the CRM with its source and next step",
        metric: "Qualified leads with CRM record and next step",
        target: "100%",
      },
    ],
    signals: [
      {
        weight: 3,
        fields: ["goals", "painPoints", "constraints", "currentTools"],
        keywords: ["crm", "spreadsheet*", "follow up", "follow-up*", "pipeline", "manual*", "track*", "handoff*", "hand-off*", "duplicate*", "record*", "email*"],
        reason: "leads and follow-ups are tracked manually or across disconnected tools",
      },
      {
        weight: 1,
        fields: ["currentTools"],
        keywords: ["crm", "email*", "mls", "spreadsheet*", "excel"],
        reason: "the current stack includes tools that hold lead data",
      },
      {
        weight: 1,
        fields: ["constraints"],
        keywords: ["crm"],
        reason: "the agency has an existing CRM constraint to respect",
      },
    ],
  },
  {
    id: "performance-dashboard",
    name: "Performance dashboard",
    summary:
      "Track enquiry volume, response times, qualification outcomes and booked viewings in one dashboard so the agency can see what is working.",
    capabilities: ["Enquiry volume", "Response time", "Qualification outcomes", "Booked viewings"],
    phase: 3,
    impact: "medium",
    effort: "medium",
    readiness: "medium",
    prerequisites: ["Agreed success metrics and reporting cadence", "Access to enquiry and response data"],
    assumptions: [
      "Success metrics are agreed before the dashboard is built",
      "Data can be exported or read from the selected tools",
    ],
    setupTasks: [
      "Agree success metrics, reporting cadence, and data sources",
      "Build the first dashboard from enquiry and response data",
    ],
    launchTasks: ["Review the dashboard with the agency owner and adjust the metrics"],
    successCriteria: [
      {
        description: "The agency reviews response time, qualification and booking metrics every month",
        metric: "Monthly dashboard review completed",
        target: "Every month",
      },
    ],
    signals: [
      {
        weight: 3,
        fields: ["goals", "objectives", "painPoints"],
        keywords: ["dashboard*", "report*", "measure*", "visibility", "kpi*", "response time", "within an hour", "respond to every", "conversion*"],
        reason: "goals or pain points call for measuring response time or results",
      },
      {
        weight: 2,
        fields: ["volume"],
        keywords: [],
        reason: "enquiry volume is known enough to track against targets",
      },
      {
        weight: 1,
        fields: ["unknowns"],
        keywords: ["volume", "conversion*", "response", "deals per", "lead", "leads"],
        reason: "the agency does not yet track volume or conversion",
      },
    ],
  },
] as const;

export const CATALOG_SERVICE_IDS = CATALOG.map((service) => service.id) as readonly string[];

/** Lookup by catalog service id; the key is always a catalog id, never model input. */
export const CATALOG_BY_ID: ReadonlyMap<string, CatalogService> = new Map(
  CATALOG.map((service) => [service.id, service]),
);

/**
 * Catalog entries in a tool/JSON-friendly shape (no signals or scoring detail).
 */
export function catalogSummary(): CatalogSummaryEntry[] {
  return CATALOG.map((service) => ({
    id: service.id,
    name: service.name,
    summary: service.summary,
    capabilities: [...service.capabilities],
    phase: service.phase,
    impact: service.impact,
    effort: service.effort,
    readiness: service.readiness,
    prerequisites: [...service.prerequisites],
  }));
}
