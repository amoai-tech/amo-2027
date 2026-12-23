/**
 * AMO 2027 — deterministic AI strategy catalog and plan generation.
 *
 * Everything in this module is pure and offline: no model call, no network and
 * no clock read. Given the saved business profile, diagnostics and a customer
 * selection it always produces the same ranking, roadmap structure and brief
 * (ids are derived from a stable content seed, dates from `generatedAt`).
 *
 * The model's job is to gather accurate inputs and explain these outputs, not
 * to invent services, prices, evidence or acceptance decisions. Outputs are
 * validated against `src/lib/contracts` before they leave the module.
 *
 * Catalog-only rules:
 * - Services come from the five-entry AMO catalog below; nothing else can be
 *   recommended or appear in a brief/roadmap.
 * - Recommendations are undecided `RecommendationDraft` proposals (the schema
 *   has no `decision` field). The customer selects services explicitly; the
 *   tool layer only accepts a selection that is a subset of the current
 *   proposals, and approval still happens in the wizard RPCs.
 * - `evidence` is intentionally empty: AMO-50 research owns traceable evidence,
 *   and this agent never fabricates source URLs, quotes or observations.
 */
import { createHash } from "node:crypto";
import {
  SCHEMA_VERSION,
  businessProfileSchema,
  diagnosticsSchema,
  roadmapSchema,
  recommendationDraftListSchema,
  strategyBriefSchema,
  type BusinessProfile,
  type Diagnostics,
  type EffortLevel,
  type ImpactLevel,
  type Milestone,
  type ReadinessLevel,
  type RecommendationDraft,
  type Risk,
  type Roadmap,
  type RoadmapPhase,
  type RoadmapTask,
  type StrategyBrief,
  type SuccessCriterion,
} from "@/lib/contracts";
import { StrategyPlanError } from "./errors";

export type ServicePhase = 1 | 2 | 3;

type SignalField =
  | "goals"
  | "painPoints"
  | "constraints"
  | "currentTools"
  | "unknowns"
  | "volume"
  | "industry"
  | "offerings"
  | "segments"
  | "objectives"
  | "website";

interface ServiceSignal {
  weight: number;
  fields: readonly SignalField[];
  /**
   * Lowercase stems matched against the selected fields. An empty list means a
   * presence check: a public website exists, or a counted volume is known.
   */
  keywords: readonly string[];
  /** Human-readable reason shown in the recommendation rationale. */
  reason: string;
}

export interface CatalogService {
  id: string;
  name: string;
  summary: string;
  capabilities: readonly string[];
  phase: ServicePhase;
  impact: ImpactLevel;
  effort: EffortLevel;
  /** Baseline readiness for the service; capped by the diagnostics readiness. */
  readiness: ReadinessLevel;
  prerequisites: readonly string[];
  assumptions: readonly string[];
  setupTasks: readonly string[];
  launchTasks: readonly string[];
  successCriteria: readonly { description: string; metric: string; target: string }[];
  signals: readonly ServiceSignal[];
}

/**
 * The approved AMO service catalog. Only these five services may ever be
 * proposed, selected, scoped or placed on a roadmap by the strategy agent.
 */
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
        keywords: ["missed", "miss", "after hours", "after-hours", "unanswered", "losing", "lost"],
        reason: "enquiries are missed or arrive after hours",
      },
      {
        weight: 3,
        fields: ["goals", "painPoints"],
        keywords: ["lead", "enquir", "inquir", "qualif"],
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
        keywords: ["real estate", "realty", "property", "buyer", "seller", "viewing"],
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
        keywords: ["appointment", "viewing", "book", "schedul", "calendar", "showing"],
        reason: "goals or pain points mention viewings or appointment booking",
      },
      {
        weight: 2,
        fields: ["goals", "objectives", "painPoints"],
        keywords: ["qualif"],
        reason: "qualification should lead into booked viewings",
      },
      {
        weight: 1,
        fields: ["currentTools"],
        keywords: ["calendar", "paper", "phone", "spreadsheet"],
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
        keywords: ["website", "web", "online", "faq", "after hours", "after-hours", "chat"],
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
        keywords: ["real estate", "realty", "property", "buyer", "seller", "viewing"],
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
        keywords: ["crm", "spreadsheet", "follow up", "follow-up", "pipeline", "manual", "track", "handoff", "hand-off", "duplicate", "records", "email"],
        reason: "leads and follow-ups are tracked manually or across disconnected tools",
      },
      {
        weight: 1,
        fields: ["currentTools"],
        keywords: ["crm", "email", "mls", "spreadsheet", "excel"],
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
        keywords: ["dashboard", "report", "measure", "visibility", "kpi", "response time", "within an hour", "respond to every", "conversion"],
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
        keywords: ["volume", "conversion", "response", "deals per", "leads"],
        reason: "the agency does not yet track volume or conversion",
      },
    ],
  },
] as const;

export const CATALOG_SERVICE_IDS = CATALOG.map((service) => service.id) as readonly string[];
const CATALOG_BY_ID = new Map(CATALOG.map((service) => [service.id, service]));

/** Minimum signal weight before a service can be proposed at all. */
export const MIN_RECOMMENDATION_SCORE = 3;

/** Stable, RFC-9562-v4-shaped UUID derived from content (no randomness). */
export function stableUuid(seed: string): string {
  const hash = createHash("sha256").update(seed).digest("hex");
  const variant = ((Number.parseInt(hash.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, "0");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-${variant}${hash.slice(18, 20)}-${hash.slice(20, 32)}`;
}

function clip(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : trimmed.slice(0, max).trimEnd();
}

function lowerFirst(text: string): string {
  return text.length === 0 ? text : text.charAt(0).toLowerCase() + text.slice(1);
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "the selected services";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function signalText(field: SignalField, profile: BusinessProfile, diagnostics: Diagnostics): string {
  switch (field) {
    case "goals":
      return diagnostics.goals.join(" ");
    case "painPoints":
      return diagnostics.painPoints.join(" ");
    case "constraints":
      return diagnostics.constraints.join(" ");
    case "currentTools":
      return diagnostics.currentTools.join(" ");
    case "unknowns":
      return diagnostics.unknowns.join(" ");
    case "volume":
      return diagnostics.volume
        ? [
            diagnostics.volume.description,
            diagnostics.volume.monthlyEnquiries !== undefined
              ? `${diagnostics.volume.monthlyEnquiries} monthly enquiries`
              : "",
            diagnostics.volume.monthlyTransactions !== undefined
              ? `${diagnostics.volume.monthlyTransactions} monthly transactions`
              : "",
          ]
            .filter((part) => part.length > 0)
            .join(" ")
        : "";
    case "industry":
      return profile.industry ?? "";
    case "offerings":
      return profile.offerings.join(" ");
    case "segments":
      return profile.segments.join(" ");
    case "objectives":
      return profile.objectives.join(" ");
    case "website":
      return profile.company.website ?? "";
  }
}

function signalMatches(signal: ServiceSignal, profile: BusinessProfile, diagnostics: Diagnostics): boolean {
  if (signal.keywords.length === 0) {
    if (signal.fields.includes("website")) return (profile.company.website ?? "").trim().length > 0;
    if (signal.fields.includes("volume")) {
      return (
        diagnostics.volume !== null &&
        (diagnostics.volume.monthlyEnquiries !== undefined || diagnostics.volume.monthlyTransactions !== undefined)
      );
    }
    return false;
  }
  const text = signal.fields
    .map((field) => signalText(field, profile, diagnostics))
    .join(" ")
    .toLowerCase();
  return signal.keywords.some((keyword) => text.includes(keyword));
}

const READINESS_ORDER: Record<ReadinessLevel, number> = { low: 0, medium: 1, high: 2 };

/** Cap a service's baseline readiness by the agency's overall readiness. */
function cappedReadiness(serviceReadiness: ReadinessLevel, agencyReadiness: ReadinessLevel): ReadinessLevel {
  return READINESS_ORDER[serviceReadiness] <= READINESS_ORDER[agencyReadiness]
    ? serviceReadiness
    : agencyReadiness;
}

/**
 * Rank catalog services for the saved profile + diagnostics.
 *
 * Deterministic: signals are fixed weights, ties break by catalog order.
 * Returns undecided `RecommendationDraft` proposals in rank order, validated by
 * `recommendationDraftListSchema`. Services below the threshold are omitted
 * rather than padded, so a sparse business never gets invented recommendations.
 */
export function rankServices(profile: BusinessProfile, diagnostics: Diagnostics): RecommendationDraft[] {
  const ranked = CATALOG.map((service, index) => {
    const matched = service.signals.filter((signal) => signalMatches(signal, profile, diagnostics));
    const score = matched.reduce((sum, signal) => sum + signal.weight, 0);
    return { service, index, score, matched };
  })
    .filter((entry) => entry.score >= MIN_RECOMMENDATION_SCORE)
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const drafts = ranked.map(({ service, matched }) => {
    const company = profile.company.name ?? "the agency";
    const rationale = clip(
      `Recommended for ${company}: ${matched.map((signal) => signal.reason).join("; ")}. ${service.summary}`,
      1000,
    );
    return {
      serviceId: service.id,
      rationale,
      impact: service.impact,
      effort: service.effort,
      readiness: cappedReadiness(service.readiness, diagnostics.readiness.level),
      // No prices, capabilities or evidence beyond the catalog; research owns evidence.
      assumptions: service.assumptions.slice(0, 15).map((assumption) => clip(assumption, 1000)),
      evidence: [],
    };
  });

  return recommendationDraftListSchema.parse(drafts);
}

/**
 * Validate a customer's explicit selection against the current proposals.
 * Returns the selection in catalog order. Throws a `StrategyPlanError` that the
 * tool layer converts to a safe error and the workflow fails closed on.
 */
export function validateSelection(
  selectedServiceIds: readonly string[],
  recommendations: readonly RecommendationDraft[],
): string[] {
  const selected = [...selectedServiceIds];
  if (selected.length === 0) {
    throw new StrategyPlanError("INVALID_SELECTION", "Select at least one proposed service before generating a brief.");
  }
  if (selected.length > 10) {
    throw new StrategyPlanError("INVALID_SELECTION", "Select at most ten services.");
  }
  if (new Set(selected).size !== selected.length) {
    throw new StrategyPlanError("INVALID_SELECTION", "Selected services must be unique.");
  }
  const unknown = selected.filter((id) => !CATALOG_BY_ID.has(id));
  if (unknown.length > 0) {
    throw new StrategyPlanError(
      "UNKNOWN_SERVICE",
      `Unknown service id ${unknown.map((id) => `"${id}"`).join(", ")}. Choose from the AMO catalog.`,
    );
  }
  const proposed = new Set(recommendations.map((recommendation) => recommendation.serviceId));
  const notProposed = selected.filter((id) => !proposed.has(id));
  if (notProposed.length > 0) {
    throw new StrategyPlanError(
      "SERVICE_NOT_RECOMMENDED",
      `Service id ${notProposed.map((id) => `"${id}"`).join(", ")} is not in the current recommendations. Ask the customer to choose from the proposed services.`,
    );
  }
  return CATALOG.filter((service) => selected.includes(service.id)).map((service) => service.id);
}

const PHASE_TITLES: Record<ServicePhase, string> = {
  1: "Discovery and foundation",
  2: "Pilot and launch",
  3: "Integrate and measure",
};

const PHASE_MILESTONES: Record<ServicePhase, string> = {
  1: "Foundation ready",
  2: "Pilot live with the agency team",
  3: "Integrated and measured",
};

const PHASE_TARGET_OFFSET: Record<ServicePhase, number> = { 1: 21, 2: 49, 3: 84 };
const PHASE_TASK_START: Record<ServicePhase, number> = { 1: 7, 2: 28, 3: 56 };
const PHASE_TASK_STEP: Record<ServicePhase, number> = { 1: 3, 2: 3, 3: 5 };

function isoDate(baseIso: string, days: number): string {
  const base = new Date(baseIso);
  if (Number.isNaN(base.getTime())) {
    throw new StrategyPlanError("INTERNAL", "The strategy plan needs a valid generation timestamp.");
  }
  const date = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export interface BuildRoadmapInput {
  profile: BusinessProfile;
  diagnostics: Diagnostics;
  selectedServiceIds: readonly string[];
  generatedAt: string;
  /** Optional content seed for stable ids; derived from inputs when omitted. */
  seed?: string;
  /** Reuse already-computed proposals so validation matches the recommendation step. */
  recommendations?: readonly RecommendationDraft[];
}

/**
 * Build the phased roadmap for the customer-selected services.
 *
 * 2 phases for one or two selected services, 3 phases when three or more
 * services are selected or a phase-3 service (CRM integration / performance
 * dashboard) is included. Only selected services appear in `serviceIds`, tasks
 * and success criteria; every selected service is scheduled somewhere.
 */
export function buildRoadmap(input: BuildRoadmapInput): Roadmap {
  const { profile, diagnostics, generatedAt } = input;
  // Validate contracts on entry as well as on exit; the workflow passes parsed data.
  const parsedProfile = businessProfileSchema.parse(profile);
  const parsedDiagnostics = diagnosticsSchema.parse(diagnostics);
  const recommendations = input.recommendations ?? rankServices(parsedProfile, parsedDiagnostics);
  const selected = validateSelection(input.selectedServiceIds, recommendations);
  const services = selected.map((id) => {
    const service = CATALOG_BY_ID.get(id);
    if (!service) throw new StrategyPlanError("UNKNOWN_SERVICE", `Unknown service id "${id}".`);
    return service;
  });
  const seed =
    input.seed ??
    `${parsedProfile.company.name ?? "agency"}|${selected.join(",")}|${generatedAt}`;

  const hasPhase3 = services.some((service) => service.phase === 3);
  const phaseCount: 2 | 3 = hasPhase3 || services.length >= 3 ? 3 : 2;
  const phaseNumbers: ServicePhase[] = phaseCount === 3 ? [1, 2, 3] : [1, 2];

  const phaseServiceIds: Record<ServicePhase, string[]> = {
    1: services.filter((service) => service.phase === 1).map((service) => service.id),
    2: services.filter((service) => service.phase <= 2).map((service) => service.id),
    3: services.filter((service) => service.phase === 3).map((service) => service.id),
  };

  const hasEarlyPhaseService = services.some((service) => service.phase <= 2);
  const taskTitles: Record<ServicePhase, string[]> = {
    1: [
      "Confirm goals, owners and response targets with the agency team",
      ...services.filter((service) => service.phase === 1).flatMap((service) => service.setupTasks),
    ],
    2: [
      ...services.filter((service) => service.phase === 1).flatMap((service) => service.launchTasks),
      ...services
        .filter((service) => service.phase === 2)
        .flatMap((service) => [...service.setupTasks, ...service.launchTasks]),
      ...(hasEarlyPhaseService ? [] : ["Prepare data access and owners for the next phase"]),
      "Review pilot results with the agency owner and confirm next steps",
    ],
    3: [
      ...services
        .filter((service) => service.phase === 3)
        .flatMap((service) => [...service.setupTasks, ...service.launchTasks]),
      ...(hasPhase3 ? [] : ["Review results against the success criteria and plan the next quarter"]),
      "Confirm the next quarter's priorities with the agency owner",
    ],
  };

  const phases: RoadmapPhase[] = phaseNumbers.map((phaseNumber) => {
    const titles = taskTitles[phaseNumber].slice(0, 12);
    const targetDate = isoDate(generatedAt, PHASE_TARGET_OFFSET[phaseNumber]);
    const tasks: RoadmapTask[] = titles.map((title, index) => ({
      id: stableUuid(`${seed}:task:${phaseNumber}:${index}:${title}`),
      position: index + 1,
      title: clip(title, 200),
      status: "todo",
      dueDate: isoDate(
        generatedAt,
        Math.min(
          PHASE_TARGET_OFFSET[phaseNumber],
          PHASE_TASK_START[phaseNumber] + index * PHASE_TASK_STEP[phaseNumber],
        ),
      ),
      completedAt: null,
    }));
    const serviceIds = phaseServiceIds[phaseNumber];
    return {
      id: stableUuid(`${seed}:phase:${phaseNumber}:${PHASE_TITLES[phaseNumber]}`),
      position: phaseNumber,
      title: PHASE_TITLES[phaseNumber],
      targetDate,
      status: "planned" as const,
      ...(serviceIds.length > 0 ? { serviceIds } : {}),
      tasks,
    };
  });

  const milestones: Milestone[] = phases.map((phase) => ({
    id: stableUuid(`${seed}:milestone:${phase.position}`),
    title: PHASE_MILESTONES[phase.position as ServicePhase],
    description: clip(`${PHASE_TITLES[phase.position as ServicePhase]} for ${parsedProfile.company.name ?? "the agency"}.`, 1000),
    targetDate: phase.targetDate ?? null,
    phaseId: phase.id,
  }));

  const successCriteria: SuccessCriterion[] = [
    {
      id: stableUuid(`${seed}:criterion:overall`),
      description: "The agency owner reviews and explicitly approves the strategy before implementation begins",
      metric: "Owner approval",
      target: "Approved in the wizard review step",
    },
    ...services.flatMap((service) =>
      service.successCriteria.map((criterion, index) => ({
        id: stableUuid(`${seed}:criterion:${service.id}:${index}`),
        description: criterion.description,
        metric: criterion.metric,
        target: criterion.target,
        serviceId: service.id,
      })),
    ),
  ].slice(0, 20);

  return roadmapSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    phases,
    milestones,
    successCriteria,
  });
}

export interface AssembleBriefInput {
  profile: BusinessProfile;
  diagnostics: Diagnostics;
  selectedServiceIds: readonly string[];
  roadmap: Roadmap;
  recommendations?: readonly RecommendationDraft[];
}

/**
 * Assemble the step-4 strategy brief around a validated roadmap. The result is
 * a draft proposal: it carries no approval, decision or review state.
 */
export function assembleStrategyBrief(input: AssembleBriefInput): StrategyBrief {
  const parsedProfile = businessProfileSchema.parse(input.profile);
  const parsedDiagnostics = diagnosticsSchema.parse(input.diagnostics);
  const roadmap = roadmapSchema.parse(input.roadmap);
  const recommendations = input.recommendations ?? rankServices(parsedProfile, parsedDiagnostics);
  const selected = validateSelection(input.selectedServiceIds, recommendations);
  const services = selected.map((id) => {
    const service = CATALOG_BY_ID.get(id);
    if (!service) throw new StrategyPlanError("UNKNOWN_SERVICE", `Unknown service id "${id}".`);
    return service;
  });

  const company = parsedProfile.company.name ?? "the agency";
  const selectedNames = services.map((service) => service.name);
  const firstGoal = (parsedDiagnostics.goals[0] ?? "improve the customer journey").replace(/[.!?]+$/, "");
  const executiveSummary = clip(
    `For ${company}, start with ${joinNames(selectedNames)} to ${lowerFirst(firstGoal)}. This ${roadmap.phases.length}-phase draft roadmap is ready for the customer to review and explicitly approve before work begins.`,
    1000,
  );

  const approvalPrerequisite = "Agency owner confirms the selected services and approves the reviewed roadmap";
  const prerequisites = unique([approvalPrerequisite, ...services.flatMap((service) => service.prerequisites)])
    .map((prerequisite) => clip(prerequisite, 200))
    .slice(0, 10);

  const readiness = parsedDiagnostics.readiness;
  const rationale = clip(
    `Saved diagnostics report ${readiness.level} readiness (data maturity ${readiness.dataMaturity ?? "not stated"}, team capacity ${readiness.teamCapacity ?? "not stated"}, process clarity ${readiness.processClarity ?? "not stated"}). ${services.length} selected service${services.length === 1 ? "" : "s"} depend on ${prerequisites.length} prerequisite${prerequisites.length === 1 ? "" : "s"}; the customer must confirm scope and explicitly approve the reviewed roadmap before kickoff.`,
    1000,
  );

  const risks: Risk[] = [];
  if (readiness.level === "low") {
    risks.push({
      description: "Low readiness may slow adoption and review cycles",
      severity: "high",
      mitigation: "Keep phase 1 narrow, assign an owner, and review progress weekly.",
    });
  }
  for (const constraint of parsedDiagnostics.constraints.slice(0, 3)) {
    risks.push({
      description: clip(`Constraint to respect: ${constraint}`, 1000),
      severity: "medium",
      mitigation: "Confirm the constraint during roadmap review and adjust scope before kickoff.",
    });
  }
  for (const unknown of parsedDiagnostics.unknowns.slice(0, 3)) {
    risks.push({
      description: clip(`Open unknown: ${unknown}`, 1000),
      severity: "low",
      mitigation: "Resolve this during discovery before the affected work starts.",
    });
  }

  const unselectedNames = CATALOG.filter((service) => !selected.includes(service.id)).map(
    (service) => service.name,
  );
  const scope = {
    included: unique([...selectedNames, "Pilot review and handoff"])
      .map((item) => clip(item, 1000))
      .slice(0, 10),
    excluded: unique([
      ...unselectedNames,
      "Automatic approval or purchase of any service",
      "Work outside the selected catalog services",
    ])
      .map((item) => clip(item, 1000))
      .slice(0, 10),
  };

  const firstTaskTitle = roadmap.phases[0]?.tasks[0]?.title ?? "confirm the roadmap with the agency owner";
  const nextAction = clip(`Review and approve this roadmap, then ${lowerFirst(firstTaskTitle)}`, 200);

  const crmConstraint = parsedDiagnostics.constraints.some((constraint) => /crm/i.test(constraint));
  const assumptions = unique([
    ...services.flatMap((service) => service.assumptions),
    "The customer explicitly selected these services; nothing is accepted or approved until the wizard review step.",
    ...(selected.includes("crm-integration") && crmConstraint
      ? ["The existing CRM is kept; this work integrates with it rather than replacing it."]
      : []),
  ])
    .map((assumption) => clip(assumption, 1000))
    .slice(0, 15);

  return strategyBriefSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    executiveSummary,
    selectedServiceIds: selected,
    readiness: {
      level: readiness.level,
      rationale,
      risks: risks.slice(0, 10),
      prerequisites,
      scope,
    },
    roadmap,
    nextAction,
    assumptions,
  });
}

export interface GenerateStrategyPlanInput {
  profile: BusinessProfile;
  diagnostics: Diagnostics;
  selectedServiceIds: readonly string[];
  generatedAt: string;
  seed?: string;
}

export interface StrategyPlan {
  recommendations: RecommendationDraft[];
  roadmap: Roadmap;
  strategyBrief: StrategyBrief;
}

/** One-shot deterministic plan used by tests and the plan workflow. */
export function generateStrategyPlan(input: GenerateStrategyPlanInput): StrategyPlan {
  const profile = businessProfileSchema.parse(input.profile);
  const diagnostics = diagnosticsSchema.parse(input.diagnostics);
  const recommendations = rankServices(profile, diagnostics);
  const roadmap = buildRoadmap({
    profile,
    diagnostics,
    selectedServiceIds: input.selectedServiceIds,
    generatedAt: input.generatedAt,
    ...(input.seed !== undefined ? { seed: input.seed } : {}),
    recommendations,
  });
  const strategyBrief = assembleStrategyBrief({
    profile,
    diagnostics,
    selectedServiceIds: input.selectedServiceIds,
    roadmap,
    recommendations,
  });
  return { recommendations, roadmap, strategyBrief };
}

/** Catalog entries in a tool/JSON-friendly shape (no signals or scoring detail). */
export function catalogSummary(): Array<{
  id: string;
  name: string;
  summary: string;
  capabilities: string[];
  phase: ServicePhase;
  impact: ImpactLevel;
  effort: EffortLevel;
  readiness: ReadinessLevel;
  prerequisites: string[];
}> {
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
