/**
 * AMO 2027 wizard — step 4 strategy brief, phased roadmap and review snapshot.
 *
 * Demo-mode "strategy agent": deterministic, personalised from the confirmed
 * profile, diagnostics and ACCEPTED recommendations only. Rejected services
 * never enter `selectedServiceIds`, roadmap phases/tasks, success criteria or
 * scope.included; they appear only as excluded scope. Output is validated
 * against `strategyBriefSchema`, and the frozen review snapshot against
 * `reviewSnapshotSchema` (accepted recommendations only, exact revision).
 */
import {
  reviewSnapshotSchema,
  strategyBriefSchema,
  type BusinessProfile,
  type Diagnostics,
  type Milestone,
  type ReadinessLevel,
  type Recommendation,
  type ReviewSnapshot,
  type Risk,
  type RoadmapPhase,
  type RoadmapTask,
  type StrategyBrief,
  type SuccessCriterion,
} from "@/lib/contracts";
import { getCatalogService, type ServiceCatalogEntry } from "./catalog";
import { AmoWizardError, issuesFromZod } from "./errors";
import { acceptedRecommendations } from "./recommendations";
import { clip, fixedUuid, uniqueStrings } from "./util";

/** Fixed demo dates for the phased roadmap (AMO 2027 planning horizon). */
export const ROADMAP_DATES = {
  phases: { 1: "2027-01-20", 2: "2027-02-12", 3: "2027-03-05" },
  tasks: { 1: "2027-01-15", 2: "2027-02-05", 3: "2027-02-26" },
} as const;

const PHASE_IDS = [fixedUuid(201), fixedUuid(202), fixedUuid(203)] as const;

interface AcceptedEntry {
  recommendation: Recommendation;
  entry: ServiceCatalogEntry;
  index: number;
}

function phaseTitle(position: 1 | 2 | 3): string {
  if (position === 1) return "Discovery and setup";
  if (position === 2) return "Pilot and launch";
  return "Review and optimise";
}

function readinessSummary(
  profile: BusinessProfile,
  diagnostics: Diagnostics,
  accepted: ReadonlyArray<AcceptedEntry>,
  rejected: ReadonlyArray<Recommendation>,
): {
  level: ReadinessLevel;
  rationale: string;
  risks: Risk[];
  prerequisites: string[];
  scope: { included: string[]; excluded: string[] };
} {
  const { readiness } = diagnostics;
  const company = profile.company.name ?? "The agency";
  const parts: string[] = [`${company} reports ${readiness.level} readiness`];
  if (readiness.budgetConfirmed !== undefined) {
    parts.push(readiness.budgetConfirmed ? "with a confirmed budget" : "with budget still to confirm");
  }
  if (readiness.teamCapacity) parts.push(`team capacity is ${readiness.teamCapacity}`);
  if (readiness.processClarity) parts.push(`process clarity is ${readiness.processClarity}`);
  const acceptedNames = accepted.map((item) => item.entry.name).join(", ");
  const rationale = clip(
    `${parts.join(", ")}. The plan starts with ${acceptedNames} and keeps each phase small so the agency can review progress every week before expanding.`,
    1000,
  );

  const risks: Risk[] = [];
  if (readiness.level !== "high") {
    risks.push({
      description: "Day-to-day agency work may slow the first setup phase.",
      severity: readiness.level === "low" ? "high" : "medium",
      mitigation: "Keep phase 1 to the accepted services and book a fixed weekly review.",
    });
  }
  if (diagnostics.constraints.length > 0) {
    risks.push({
      description: clip(`Existing constraint may limit scope: ${diagnostics.constraints[0]}`, 1000),
      severity: "medium",
      mitigation: "Confirm the constraint at kickoff and adjust scope before the pilot launches.",
    });
  }
  risks.push({
    description: "Agents may keep answering enquiries manually during the pilot.",
    severity: "low",
    mitigation: "Agree one handoff rule and review it at the end of week one.",
  });

  const prerequisites = uniqueStrings([
    "Agency owner approves the launch scope and success measures",
    ...accepted.map((item) => item.entry.prerequisite),
    "A named launch owner is available for the weekly review",
  ]).map((item) => clip(item, 200));

  const acceptedIds = new Set(accepted.map((item) => item.entry.serviceId));
  const constraintsText = diagnostics.constraints.join(" ").toLocaleLowerCase("en");
  const excluded = uniqueStrings([
    ...rejected.map((item) => {
      const name = getCatalogService(item.serviceId)?.name ?? item.serviceId;
      return clip(`${name} (not selected)`, 1000);
    }),
    ...(acceptedIds.has("crm-integration") && constraintsText.includes("crm")
      ? ["Replacing the existing CRM"]
      : []),
    ...(acceptedIds.has("ai-website-assistant") && constraintsText.includes("website")
      ? ["Replacing the existing website"]
      : []),
    "Billing or pricing changes",
  ]);

  return {
    level: readiness.level,
    rationale,
    risks,
    prerequisites,
    scope: {
      included: accepted.map((item) => clip(item.entry.scopeIncluded, 1000)),
      excluded,
    },
  };
}

function buildRoadmap(accepted: ReadonlyArray<AcceptedEntry>): {
  roadmap: StrategyBrief["roadmap"];
  nextAction: string;
} {
  // Deterministic unique ids (phases 201-203, milestones 301+, criteria 401+,
  // tasks 601+). Task ids are assigned while building so they are unique
  // across phases.
  let taskCounter = 601;
  const nextTask = (title: string, dueDate: string): RoadmapTask => ({
    id: fixedUuid(taskCounter++),
    position: 1,
    title: clip(title, 200),
    status: "todo",
    dueDate,
    completedAt: null,
  });
  const finalizePhase = (
    position: 1 | 2 | 3,
    titles: ReadonlyArray<string>,
  ): RoadmapPhase => {
    const tasks = titles.map((title) => nextTask(title, ROADMAP_DATES.tasks[position]));
    return {
      id: PHASE_IDS[position - 1],
      position,
      title: phaseTitle(position),
      targetDate: ROADMAP_DATES.phases[position],
      status: "planned",
      serviceIds: accepted.map((item) => item.entry.serviceId),
      tasks: tasks.map((task, index) => ({ ...task, position: index + 1 })),
    };
  };

  const phase1 = finalizePhase(1, [
    "Confirm the launch owner and weekly review cadence",
    "Agree success measures with the agency owner",
    ...accepted.flatMap((item) => item.entry.setupTasks),
  ]);
  const phase2 = finalizePhase(2, [
    "Run the launch checklist with the pilot team",
    ...accepted.flatMap((item) => item.entry.launchTasks),
    "Test escalation and handoff with the pilot team",
  ]);
  const phase3 = finalizePhase(3, [
    "Hold the first monthly review and update the plan",
    ...accepted.flatMap((item) => item.entry.reviewTasks),
  ]);

  const milestones: Milestone[] = [
    {
      id: fixedUuid(301),
      title: "Discovery complete and setup approved",
      description: "Enquiry sources, handoff rules and scripts are agreed with the launch owner.",
      targetDate: ROADMAP_DATES.phases[1],
      phaseId: PHASE_IDS[0],
    },
    {
      id: fixedUuid(302),
      title: "Pilot live and handed to agents",
      description: "The accepted services are live for the pilot group and agents know the handoff.",
      targetDate: ROADMAP_DATES.phases[2],
      phaseId: PHASE_IDS[1],
    },
    {
      id: fixedUuid(303),
      title: "First monthly review complete",
      description: "The agency reviews the success measures and decides what to expand.",
      targetDate: ROADMAP_DATES.phases[3],
      phaseId: PHASE_IDS[2],
    },
    ...accepted.map((item, index) => ({
      id: fixedUuid(311 + index),
      title: clip(item.entry.milestone.title, 200),
      description: clip(item.entry.milestone.description, 1000),
      targetDate: ROADMAP_DATES.phases[2],
      phaseId: PHASE_IDS[1],
    })),
  ];

  const successCriteria: SuccessCriterion[] = [
    ...accepted.map((item, index) => ({
      id: fixedUuid(421 + index),
      description: clip(item.entry.successCriterion.description, 1000),
      metric: clip(item.entry.successCriterion.metric, 200),
      target: clip(item.entry.successCriterion.target, 200),
      serviceId: item.entry.serviceId,
    })),
    {
      id: fixedUuid(401),
      description: "The launch owner signs off the first monthly review and agrees the next step",
    },
  ];

  return {
    roadmap: {
      schemaVersion: 1,
      phases: accepted.length === 0 ? [phase1] : [phase1, phase2, phase3],
      milestones,
      successCriteria,
    },
    nextAction: phase1.tasks[0]?.title ?? "Confirm the launch owner and weekly review cadence",
  };
}

export interface BuildStrategyInput {
  profile: BusinessProfile;
  diagnostics: Diagnostics;
  /** Decided recommendations from step 3 (accepted and/or rejected). */
  recommendations: ReadonlyArray<Recommendation>;
}

/**
 * Build the personalised strategy brief from saved step 1-3 answers.
 * Accepted services drive the roadmap; rejected services are excluded scope.
 */
export function buildStrategyBrief(input: BuildStrategyInput): StrategyBrief {
  const { profile, diagnostics } = input;
  const accepted = acceptedRecommendations(input.recommendations);
  if (accepted.length === 0) {
    throw new AmoWizardError(
      "INVALID_INPUT",
      "Accept at least one service before generating a strategy.",
    );
  }
  const rejected = input.recommendations.filter((item) => item.decision === "rejected");

  const acceptedEntries: AcceptedEntry[] = [];
  for (const recommendation of accepted) {
    const entry = getCatalogService(recommendation.serviceId);
    if (!entry) {
      throw new AmoWizardError(
        "INVALID_INPUT",
        `Service "${recommendation.serviceId}" is not in the demo catalog.`,
      );
    }
    acceptedEntries.push({ recommendation, entry, index: acceptedEntries.length });
  }

  const { roadmap, nextAction } = buildRoadmap(acceptedEntries);
  const readiness = readinessSummary(profile, diagnostics, acceptedEntries, rejected);

  const company = profile.company.name ?? "The agency";
  const objective = clip(
    profile.objectives[0] ?? diagnostics.goals[0] ?? "respond to enquiries faster",
    150,
  );
  const acceptedNames = acceptedEntries.map((item) => item.entry.name).join(", ");
  const executiveSummary = clip(
    `${company} is focused on "${objective}". The plan starts with ${acceptedNames}, with a ${readiness.level} readiness assessment and a phased roadmap reviewed after each phase. The first action is: ${nextAction}.`,
    1000,
  );

  const assumptions = uniqueStrings([
    ...acceptedEntries.flatMap((item) => item.entry.assumptions),
    "The agency owner reviews pilot progress weekly",
    "The pilot runs for four weeks before a wider rollout",
  ]).map((item) => clip(item, 1000));

  const candidate = {
    schemaVersion: 1 as const,
    executiveSummary,
    selectedServiceIds: acceptedEntries.map((item) => item.entry.serviceId),
    readiness,
    roadmap,
    nextAction,
    assumptions,
  };

  const parsed = strategyBriefSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new AmoWizardError(
      "INVALID_STATE",
      "The strategy brief could not be validated against the contract.",
      issuesFromZod(parsed.error),
    );
  }
  return parsed.data;
}

export interface BuildReviewSnapshotInput {
  revision: number;
  capturedAt: string;
  profile: BusinessProfile;
  diagnostics: Diagnostics;
  /** Decided recommendations from step 3. Only accepted ones enter the snapshot. */
  recommendations: ReadonlyArray<Recommendation>;
  strategyBrief: StrategyBrief;
}

/**
 * Freeze the reviewed revision into a review snapshot. Accepted
 * recommendations only; the snapshot must exactly match the saved answers
 * (the wizard draft contract re-checks this on every validation).
 */
export function buildReviewSnapshot(input: BuildReviewSnapshotInput): ReviewSnapshot {
  const accepted = acceptedRecommendations(input.recommendations);
  if (accepted.length === 0) {
    throw new AmoWizardError(
      "REVIEW_NOT_READY",
      "Accept at least one service before preparing the review.",
    );
  }
  if (input.profile.fieldConfirmation.companyName !== "confirmed") {
    throw new AmoWizardError(
      "REVIEW_NOT_READY",
      "Confirm the agency name in Business context before preparing the review.",
    );
  }
  const candidate = {
    schemaVersion: 1 as const,
    revision: input.revision,
    capturedAt: input.capturedAt,
    profile: input.profile,
    diagnostics: input.diagnostics,
    recommendations: accepted,
    strategyBrief: input.strategyBrief,
  };
  const parsed = reviewSnapshotSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new AmoWizardError(
      "INVALID_STATE",
      "The review snapshot does not match the saved answers. Re-save the strategy brief and try again.",
      issuesFromZod(parsed.error),
    );
  }
  return parsed.data;
}
