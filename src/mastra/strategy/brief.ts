/**
 * AMO 2027 — draft strategy brief assembly for the strategy agent.
 *
 * Wraps a validated roadmap in the step-4 brief contract: executive summary,
 * readiness/risks/prerequisites/scope, next action and assumptions. The result
 * is a DRAFT proposal — it carries no approval, decision or review state.
 * Approval stays with the wizard review/approval RPCs (AMO-41).
 */
import {
  SCHEMA_VERSION,
  businessProfileSchema,
  diagnosticsSchema,
  roadmapSchema,
  strategyBriefSchema,
  type BusinessProfile,
  type Diagnostics,
  type ReadinessAssessment,
  type RecommendationDraft,
  type Risk,
  type Roadmap,
  type StrategyBrief,
} from "@/lib/contracts";
import { CATALOG, CATALOG_BY_ID } from "./catalog";
import { StrategyPlanError } from "./errors";
import { rankServices, validateSelection } from "./ranking";
import { clip, joinNames, lowerFirst, unique } from "./utils";
import type { CatalogService } from "./types";

const APPROVAL_PREREQUISITE = "Agency owner confirms the selected services and approves the reviewed roadmap";
const APPROVAL_EXCLUSION = "Automatic approval or purchase of any service";

function executiveSummary(
  profile: BusinessProfile,
  diagnostics: Diagnostics,
  services: readonly CatalogService[],
  phaseCount: number,
): string {
  const company = profile.company.name ?? "the agency";
  const selectedNames = services.map((service) => service.name);
  const firstGoal = (diagnostics.goals[0] ?? "improve the customer journey").replace(/[.!?]+$/, "");
  return clip(
    `For ${company}, start with ${joinNames(selectedNames)} to ${lowerFirst(firstGoal)}. This ${phaseCount}-phase draft roadmap is ready for the customer to review and explicitly approve before work begins.`,
    1000,
  );
}

function readinessRationale(
  diagnostics: Diagnostics,
  serviceCount: number,
  prerequisiteCount: number,
): string {
  const readiness = diagnostics.readiness;
  return clip(
    `Saved diagnostics report ${readiness.level} readiness (data maturity ${readiness.dataMaturity ?? "not stated"}, team capacity ${readiness.teamCapacity ?? "not stated"}, process clarity ${readiness.processClarity ?? "not stated"}). ${serviceCount} selected service${serviceCount === 1 ? "" : "s"} ${serviceCount === 1 ? "depends" : "depend"} on ${prerequisiteCount} prerequisite${prerequisiteCount === 1 ? "" : "s"}; the customer must confirm scope and explicitly approve the reviewed roadmap before kickoff.`,
    1000,
  );
}

function prerequisitesFor(services: readonly CatalogService[]): string[] {
  return unique([APPROVAL_PREREQUISITE, ...services.flatMap((service) => service.prerequisites)])
    .map((prerequisite) => clip(prerequisite, 200))
    .slice(0, 10);
}

function risksFor(diagnostics: Diagnostics): Risk[] {
  const risks: Risk[] = [];
  if (diagnostics.readiness.level === "low") {
    risks.push({
      description: "Low readiness may slow adoption and review cycles",
      severity: "high",
      mitigation: "Keep phase 1 narrow, assign an owner, and review progress weekly.",
    });
  }
  for (const constraint of diagnostics.constraints.slice(0, 3)) {
    risks.push({
      description: clip(`Constraint to respect: ${constraint}`, 1000),
      severity: "medium",
      mitigation: "Confirm the constraint during roadmap review and adjust scope before kickoff.",
    });
  }
  for (const unknown of diagnostics.unknowns.slice(0, 3)) {
    risks.push({
      description: clip(`Open unknown: ${unknown}`, 1000),
      severity: "low",
      mitigation: "Resolve this during discovery before the affected work starts.",
    });
  }
  return risks.slice(0, 10);
}

function scopeFor(services: readonly CatalogService[], selected: readonly string[]): ReadinessAssessment["scope"] {
  const unselectedNames = CATALOG.filter((service) => !selected.includes(service.id)).map((service) => service.name);
  return {
    included: unique([...services.map((service) => service.name), "Pilot review and handoff"])
      .map((item) => clip(item, 1000))
      .slice(0, 10),
    excluded: unique([...unselectedNames, APPROVAL_EXCLUSION, "Work outside the selected catalog services"])
      .map((item) => clip(item, 1000))
      .slice(0, 10),
  };
}

function readinessFor(
  services: readonly CatalogService[],
  selected: readonly string[],
  diagnostics: Diagnostics,
): ReadinessAssessment {
  const prerequisites = prerequisitesFor(services);
  return {
    level: diagnostics.readiness.level,
    rationale: readinessRationale(diagnostics, services.length, prerequisites.length),
    risks: risksFor(diagnostics),
    prerequisites,
    scope: scopeFor(services, selected),
  };
}

function nextActionFor(roadmap: Roadmap): string {
  const firstTaskTitle = roadmap.phases[0]?.tasks[0]?.title ?? "confirm the roadmap with the agency owner";
  return clip(`Review and approve this roadmap, then ${lowerFirst(firstTaskTitle)}`, 200);
}

function assumptionsFor(
  services: readonly CatalogService[],
  selected: readonly string[],
  diagnostics: Diagnostics,
): string[] {
  const crmConstraint = diagnostics.constraints.some((constraint) => /crm/i.test(constraint));
  return unique([
    ...services.flatMap((service) => service.assumptions),
    "The customer explicitly selected these services; nothing is accepted or approved until the wizard review step.",
    ...(selected.includes("crm-integration") && crmConstraint
      ? ["The existing CRM is kept; this work integrates with it rather than replacing it."]
      : []),
  ])
    .map((assumption) => clip(assumption, 1000))
    .slice(0, 15);
}

export interface AssembleBriefInput {
  profile: BusinessProfile;
  diagnostics: Diagnostics;
  selectedServiceIds: readonly string[];
  roadmap: Roadmap;
  recommendations?: readonly RecommendationDraft[];
}

interface PreparedBrief {
  profile: BusinessProfile;
  diagnostics: Diagnostics;
  roadmap: Roadmap;
  services: CatalogService[];
  selected: string[];
}

function prepareBrief(input: AssembleBriefInput): PreparedBrief {
  const profile = businessProfileSchema.parse(input.profile);
  const diagnostics = diagnosticsSchema.parse(input.diagnostics);
  const roadmap = roadmapSchema.parse(input.roadmap);
  const recommendations = input.recommendations ?? rankServices(profile, diagnostics);
  const selected = validateSelection(input.selectedServiceIds, recommendations);
  const services = selected.map((id) => {
    const service = CATALOG_BY_ID.get(id);
    if (service === undefined) throw new StrategyPlanError("UNKNOWN_SERVICE", `Unknown service id "${id}".`);
    return service;
  });
  return { profile, diagnostics, roadmap, services, selected };
}

/** Assemble the draft step-4 brief around a validated roadmap. */
export function assembleStrategyBrief(input: AssembleBriefInput): StrategyBrief {
  const { profile, diagnostics, roadmap, services, selected } = prepareBrief(input);
  return strategyBriefSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    executiveSummary: executiveSummary(profile, diagnostics, services, roadmap.phases.length),
    selectedServiceIds: selected,
    readiness: readinessFor(services, selected, diagnostics),
    roadmap,
    nextAction: nextActionFor(roadmap),
    assumptions: assumptionsFor(services, selected, diagnostics),
  });
}
