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

type ReadinessOutcome = {
  level: ReadinessLevel;
  rationale: string;
  risks: Risk[];
  prerequisites: string[];
  scope: { included: string[]; excluded: string[] };
};

function readinessRationale(
  profile: BusinessProfile,
  diagnostics: Diagnostics,
  accepted: ReadonlyArray<AcceptedEntry>,
): string {
  const { readiness } = diagnostics;
  const company = profile.company.name ?? "The agency";
  const parts: string[] = [`${company} reports ${readiness.level} readiness`];
  if (readiness.budgetConfirmed !== undefined) {
    parts.push(readiness.budgetConfirmed ? "with a confirmed budget" : "with budget still to confirm");
  }
  if (readiness.teamCapacity) parts.push(`team capacity is ${readiness.teamCapacity}`);
  if (readiness.processClarity) parts.push(`process clarity is ${readiness.processClarity}`);
  const acceptedNames = accepted.map((item) => item.entry.name).join(", ");
  return clip(
    `${parts.join(", ")}. The plan starts with ${acceptedNames} and keeps each phase small so the agency can review progress every week before expanding.`,
    1000,
  );
}

function readinessRisks(diagnostics: Diagnostics): Risk[] {
  const { readiness } = diagnostics;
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
  return risks;
}

function readinessPrerequisites(accepted: ReadonlyArray<AcceptedEntry>): string[] {
  return uniqueStrings([
    "Agency owner approves the launch scope and success measures",
    ...accepted.map((item) => item.entry.prerequisite),
    "A named launch owner is available for the weekly review",
  ]).map((item) => clip(item, 200));
}

function readinessExcluded(
  accepted: ReadonlyArray<AcceptedEntry>,
  rejected: ReadonlyArray<Recommendation>,
  diagnostics: Diagnostics,
): string[] {
  const acceptedIds = new Set(accepted.map((item) => item.entry.serviceId));
  const constraintsText = diagnostics.constraints.join(" ").toLocaleLowerCase("en");
  return uniqueStrings([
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
}

function readinessSummary(
  profile: BusinessProfile,
  diagnostics: Diagnostics,
  accepted: ReadonlyArray<AcceptedEntry>,
  rejected: ReadonlyArray<Recommendation>,
): ReadinessOutcome {
  return {
    level: diagnostics.readiness.level,
    rationale: readinessRationale(profile, diagnostics, accepted),
    risks: readinessRisks(diagnostics),
    prerequisites: readinessPrerequisites(accepted),
    scope: {
      included: accepted.map((item) => clip(item.entry.scopeIncluded, 1000)),
      excluded: readinessExcluded(accepted, rejected, diagnostics),
    },
  };
}

type NextTaskId = () => string;

function phaseIdFor(position: 1 | 2 | 3): string {
  switch (position) {
    case 1:
      return PHASE_IDS[0];
    case 2:
      return PHASE_IDS[1];
    case 3:
      return PHASE_IDS[2];
  }
}

function phaseTargetDate(position: 1 | 2 | 3): string {
  switch (position) {
    case 1:
      return ROADMAP_DATES.phases[1];
    case 2:
      return ROADMAP_DATES.phases[2];
    case 3:
      return ROADMAP_DATES.phases[3];
  }
}

function taskDueDate(position: 1 | 2 | 3): string {
  switch (position) {
    case 1:
      return ROADMAP_DATES.tasks[1];
    case 2:
      return ROADMAP_DATES.tasks[2];
    case 3:
      return ROADMAP_DATES.tasks[3];
  }
}

function finalizePhase(
  position: 1 | 2 | 3,
  titles: ReadonlyArray<string>,
  accepted: ReadonlyArray<AcceptedEntry>,
  nextTaskId: NextTaskId,
): RoadmapPhase {
  const tasks: RoadmapTask[] = titles.map((title, index) => ({
    id: nextTaskId(),
    position: index + 1,
    title: clip(title, 200),
    status: "todo",
    dueDate: taskDueDate(position),
    completedAt: null,
  }));
  return {
    id: phaseIdFor(position),
    position,
    title: phaseTitle(position),
    targetDate: phaseTargetDate(position),
    status: "planned",
    serviceIds: accepted.map((item) => item.entry.serviceId),
    tasks,
  };
}

function buildMilestones(accepted: ReadonlyArray<AcceptedEntry>): Milestone[] {
  return [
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
}

function buildSuccessCriteria(accepted: ReadonlyArray<AcceptedEntry>): SuccessCriterion[] {
  return [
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
}

function buildRoadmap(accepted: ReadonlyArray<AcceptedEntry>): {
  roadmap: StrategyBrief["roadmap"];
  nextAction: string;
} {
  // Deterministic unique ids (phases 201-203, milestones 301+, criteria 401+,
  // tasks 601+). Task ids are assigned while building so they are unique
  // across phases.
  let taskCounter = 601;
  const nextTaskId: NextTaskId = () => fixedUuid(taskCounter++);
  const phase1 = finalizePhase(
    1,
    [
      "Confirm the launch owner and weekly review cadence",
      "Agree success measures with the agency owner",
      ...accepted.flatMap((item) => item.entry.setupTasks),
    ],
    accepted,
    nextTaskId,
  );
  const phase2 = finalizePhase(
    2,
    [
      "Run the launch checklist with the pilot team",
      ...accepted.flatMap((item) => item.entry.launchTasks),
      "Test escalation and handoff with the pilot team",
    ],
    accepted,
    nextTaskId,
  );
  const phase3 = finalizePhase(
    3,
    [
      "Hold the first monthly review and update the plan",
      ...accepted.flatMap((item) => item.entry.reviewTasks),
    ],
    accepted,
    nextTaskId,
  );

  return {
    roadmap: {
      schemaVersion: 1,
      phases: accepted.length === 0 ? [phase1] : [phase1, phase2, phase3],
      milestones: buildMilestones(accepted),
      successCriteria: buildSuccessCriteria(accepted),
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
function resolveAcceptedEntries(accepted: ReadonlyArray<Recommendation>): AcceptedEntry[] {
  const entries: AcceptedEntry[] = [];
  for (const recommendation of accepted) {
    const entry = getCatalogService(recommendation.serviceId);
    if (!entry) {
      throw new AmoWizardError(
        "INVALID_INPUT",
        `Service "${recommendation.serviceId}" is not in the demo catalog.`,
      );
    }
    entries.push({ recommendation, entry, index: entries.length });
  }
  return entries;
}

function buildExecutiveSummary(
  profile: BusinessProfile,
  diagnostics: Diagnostics,
  accepted: ReadonlyArray<AcceptedEntry>,
  readinessLevel: ReadinessLevel,
  nextAction: string,
): string {
  const company = profile.company.name ?? "The agency";
  const objective = clip(
    profile.objectives[0] ?? diagnostics.goals[0] ?? "respond to enquiries faster",
    150,
  );
  const acceptedNames = accepted.map((item) => item.entry.name).join(", ");
  return clip(
    `${company} is focused on "${objective}". The plan starts with ${acceptedNames}, with a ${readinessLevel} readiness assessment and a phased roadmap reviewed after each phase. The first action is: ${nextAction}.`,
    1000,
  );
}

function buildAssumptions(accepted: ReadonlyArray<AcceptedEntry>): string[] {
  return uniqueStrings([
    ...accepted.flatMap((item) => item.entry.assumptions),
    "The agency owner reviews pilot progress weekly",
    "The pilot runs for four weeks before a wider rollout",
  ]).map((item) => clip(item, 1000));
}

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
  const acceptedEntries = resolveAcceptedEntries(accepted);
  const { roadmap, nextAction } = buildRoadmap(acceptedEntries);
  const readiness = readinessSummary(profile, diagnostics, acceptedEntries, rejected);

  const candidate = {
    schemaVersion: 1 as const,
    executiveSummary: buildExecutiveSummary(
      profile,
      diagnostics,
      acceptedEntries,
      readiness.level,
      nextAction,
    ),
    selectedServiceIds: acceptedEntries.map((item) => item.entry.serviceId),
    readiness,
    roadmap,
    nextAction,
    assumptions: buildAssumptions(acceptedEntries),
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
