/**
 * AMO 2027 — deterministic phased roadmap construction for the strategy agent.
 *
 * A native Mastra workflow calls `buildRoadmap`; the agent never writes the
 * roadmap itself. No model, network or clock access: dates come from the
 * supplied `generatedAt` and ids from a stable content seed.
 *
 * Shape rules: 2 phases for one or two early services, 3 phases when three or
 * more services are selected or a phase-3 service is included; only selected
 * services appear in `serviceIds`, tasks and success criteria; every selected
 * service is scheduled somewhere.
 */
import {
  SCHEMA_VERSION,
  businessProfileSchema,
  diagnosticsSchema,
  roadmapSchema,
  type BusinessProfile,
  type Diagnostics,
  type Milestone,
  type RecommendationDraft,
  type Roadmap,
  type RoadmapPhase,
  type RoadmapTask,
  type StrategyBrief,
  type SuccessCriterion,
} from "@/lib/contracts";
import { CATALOG_BY_ID } from "./catalog";
import { StrategyPlanError } from "./errors";
import { rankServices, validateSelection } from "./ranking";
import { assembleStrategyBrief } from "./brief";
import { clip, stableUuid } from "./utils";
import type { CatalogService, ServicePhase } from "./types";

interface PhaseConfig {
  title: string;
  milestone: string;
  targetOffset: number;
  taskStart: number;
  taskStep: number;
}

const PHASE_CONFIG = new Map<ServicePhase, PhaseConfig>([
  [1, { title: "Discovery and foundation", milestone: "Foundation ready", targetOffset: 21, taskStart: 7, taskStep: 3 }],
  [2, { title: "Pilot and launch", milestone: "Pilot live with the agency team", targetOffset: 49, taskStart: 28, taskStep: 3 }],
  [3, { title: "Integrate and measure", milestone: "Integrated and measured", targetOffset: 84, taskStart: 56, taskStep: 5 }],
]);

function phaseConfig(phase: ServicePhase): PhaseConfig {
  const config = PHASE_CONFIG.get(phase);
  if (config === undefined) throw new StrategyPlanError("INTERNAL", `Unsupported roadmap phase ${phase}.`);
  return config;
}

function isoDate(baseIso: string, days: number): string {
  const base = new Date(baseIso);
  if (Number.isNaN(base.getTime())) {
    throw new StrategyPlanError("INTERNAL", "The strategy plan needs a valid generation timestamp.");
  }
  const date = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function phaseCountFor(services: readonly CatalogService[]): 2 | 3 {
  return services.some((service) => service.phase === 3) || services.length >= 3 ? 3 : 2;
}

function phaseNumbers(count: 2 | 3): ServicePhase[] {
  return count === 3 ? [1, 2, 3] : [1, 2];
}

function servicesForPhase(services: readonly CatalogService[], phase: ServicePhase): CatalogService[] {
  if (phase === 1) return services.filter((service) => service.phase === 1);
  if (phase === 2) return services.filter((service) => service.phase <= 2);
  return services.filter((service) => service.phase === 3);
}

function taskTitlesForPhase(phase: ServicePhase, services: readonly CatalogService[]): string[] {
  if (phase === 1) {
    return [
      "Confirm goals, owners and response targets with the agency team",
      ...services.filter((service) => service.phase === 1).flatMap((service) => service.setupTasks),
    ];
  }
  if (phase === 2) {
    const hasEarlyPhaseService = services.some((service) => service.phase <= 2);
    return [
      ...services.filter((service) => service.phase === 1).flatMap((service) => service.launchTasks),
      ...services
        .filter((service) => service.phase === 2)
        .flatMap((service) => [...service.setupTasks, ...service.launchTasks]),
      ...(hasEarlyPhaseService ? [] : ["Prepare data access and owners for the next phase"]),
      "Review pilot results with the agency owner and confirm next steps",
    ];
  }
  const hasPhase3 = services.some((service) => service.phase === 3);
  return [
    ...services
      .filter((service) => service.phase === 3)
      .flatMap((service) => [...service.setupTasks, ...service.launchTasks]),
    ...(hasPhase3 ? [] : ["Review results against the success criteria and plan the next quarter"]),
    "Confirm the next quarter's priorities with the agency owner",
  ];
}

function buildTasks(
  phase: ServicePhase,
  titles: readonly string[],
  generatedAt: string,
  seed: string,
): RoadmapTask[] {
  const config = phaseConfig(phase);
  return titles.slice(0, 12).map((title, index) => ({
    id: stableUuid(`${seed}:task:${phase}:${index}:${title}`),
    position: index + 1,
    title: clip(title, 200),
    status: "todo" as const,
    dueDate: isoDate(generatedAt, Math.min(config.targetOffset, config.taskStart + index * config.taskStep)),
    completedAt: null,
  }));
}

function buildPhase(
  phase: ServicePhase,
  services: readonly CatalogService[],
  generatedAt: string,
  seed: string,
): RoadmapPhase {
  const config = phaseConfig(phase);
  const serviceIds = servicesForPhase(services, phase).map((service) => service.id);
  return {
    id: stableUuid(`${seed}:phase:${phase}:${config.title}`),
    position: phase,
    title: config.title,
    targetDate: isoDate(generatedAt, config.targetOffset),
    status: "planned",
    ...(serviceIds.length > 0 ? { serviceIds } : {}),
    tasks: buildTasks(phase, taskTitlesForPhase(phase, services), generatedAt, seed),
  };
}

function buildMilestones(phases: readonly RoadmapPhase[], company: string, seed: string): Milestone[] {
  return phases.map((phase) => {
    const config = phaseConfig(phase.position as ServicePhase);
    return {
      id: stableUuid(`${seed}:milestone:${phase.position}`),
      title: config.milestone,
      description: clip(`${config.title} for ${company}.`, 1000),
      targetDate: phase.targetDate ?? null,
      phaseId: phase.id,
    };
  });
}

function buildSuccessCriteria(services: readonly CatalogService[], seed: string): SuccessCriterion[] {
  const overall: SuccessCriterion = {
    id: stableUuid(`${seed}:criterion:overall`),
    description: "The agency owner reviews and explicitly approves the strategy before implementation begins",
    metric: "Owner approval",
    target: "Approved in the wizard review step",
  };
  const perService = services.flatMap((service) =>
    service.successCriteria.map((criterion, index) => ({
      id: stableUuid(`${seed}:criterion:${service.id}:${index}`),
      description: criterion.description,
      metric: criterion.metric,
      target: criterion.target,
      serviceId: service.id,
    })),
  );
  return [overall, ...perService].slice(0, 20);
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

interface PreparedRoadmap {
  profile: BusinessProfile;
  services: CatalogService[];
  seed: string;
}

function prepareRoadmap(input: BuildRoadmapInput): PreparedRoadmap {
  const profile = businessProfileSchema.parse(input.profile);
  const diagnostics = diagnosticsSchema.parse(input.diagnostics);
  const recommendations = input.recommendations ?? rankServices(profile, diagnostics);
  const selected = validateSelection(input.selectedServiceIds, recommendations);
  const services = selected.map((id) => {
    const service = CATALOG_BY_ID.get(id);
    if (service === undefined) throw new StrategyPlanError("UNKNOWN_SERVICE", `Unknown service id "${id}".`);
    return service;
  });
  const seed = input.seed ?? `${profile.company.name ?? "agency"}|${selected.join(",")}|${input.generatedAt}`;
  return { profile, services, seed };
}

/** Build the validated phased roadmap for the customer-selected services. */
export function buildRoadmap(input: BuildRoadmapInput): Roadmap {
  const { profile, services, seed } = prepareRoadmap(input);
  const phases = phaseNumbers(phaseCountFor(services)).map((phase) =>
    buildPhase(phase, services, input.generatedAt, seed),
  );
  return roadmapSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    phases,
    milestones: buildMilestones(phases, profile.company.name ?? "the agency", seed),
    successCriteria: buildSuccessCriteria(services, seed),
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

/** One-shot deterministic plan used by tests; the workflow composes the same steps. */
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
