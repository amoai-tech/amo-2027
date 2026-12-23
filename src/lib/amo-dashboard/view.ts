/**
 * AMO 2027 dashboard — pure view model built from an approved project snapshot.
 *
 * `buildDashboardView` is the single place the dashboard derives display data
 * (progress, next action, services, phases/tasks, milestones, readiness) from
 * the committed contract. It is intentionally tolerant of unknown service ids
 * and missing optional fields so malformed or future server rows cannot crash
 * the page. Progress uses the shared `computeProjectProgress` rule: canceled
 * tasks are excluded from the denominator; zero tasks yields `percent: null`.
 */
import {
  computeProjectProgress,
  type ApprovedProjectSnapshot,
  type PhaseStatus,
  type ProjectProgress,
  type ProjectStatus,
  type ReadinessLevel,
  type TaskStatus,
} from "@/lib/contracts";
import { getServiceDisplay } from "@/lib/amo-wizard/catalog";
import { formatBudget, formatIsoDate, formatIsoDateTime } from "@/lib/amo-wizard/format";

export const PROJECT_STATUS_LABELS: ReadonlyMap<ProjectStatus, string> = new Map<ProjectStatus, string>([
  ["active", "Active"],
  ["paused", "Paused"],
  ["complete", "Complete"],
  ["archived", "Archived"],
]);

export const PHASE_STATUS_LABELS: ReadonlyMap<PhaseStatus, string> = new Map<PhaseStatus, string>([
  ["planned", "Planned"],
  ["in_progress", "In progress"],
  ["complete", "Complete"],
]);

export const TASK_STATUS_LABELS: ReadonlyMap<TaskStatus, string> = new Map<TaskStatus, string>([
  ["todo", "To do"],
  ["doing", "In progress"],
  ["done", "Done"],
  ["canceled", "Canceled"],
]);

export const READINESS_LEVEL_LABELS: ReadonlyMap<ReadinessLevel, string> = new Map<ReadinessLevel, string>([
  ["low", "Low"],
  ["medium", "Medium"],
  ["high", "High"],
]);

export interface DashboardServiceView {
  serviceId: string;
  name: string;
  summary: string;
}

export interface DashboardTaskView {
  id: string;
  position: number;
  title: string;
  status: TaskStatus;
  statusLabel: string;
  dueDate: string | null;
  dueLabel: string | null;
  isCanceled: boolean;
  isDone: boolean;
}

export interface DashboardPhaseView {
  id: string;
  position: number;
  title: string;
  status: PhaseStatus;
  statusLabel: string;
  targetDate: string | null;
  targetLabel: string | null;
  services: DashboardServiceView[];
  tasks: DashboardTaskView[];
  progress: ProjectProgress;
  /** e.g. `1 of 4 tasks done` (canceled tasks excluded from the total). */
  progressSummary: string;
}

export interface DashboardMilestoneView {
  id: string;
  title: string;
  description: string | null;
  targetDate: string | null;
  targetLabel: string | null;
  phaseTitle: string | null;
}

export interface DashboardCriterionView {
  id: string;
  description: string;
  metric: string | null;
  target: string | null;
  serviceName: string | null;
}

export interface DashboardRiskView {
  description: string;
  severity: "low" | "medium" | "high";
  severityLabel: string;
  mitigation: string | null;
}

export interface DashboardView {
  projectId: string;
  name: string;
  status: ProjectStatus;
  statusLabel: string;
  approvedAt: string;
  approvedLabel: string;
  sourceRevision: number;
  capturedAt: string;
  capturedLabel: string;
  agencyName: string;
  industry: string | null;
  executiveSummary: string;
  nextAction: string;
  budgetLabel: string;
  /** Overall task progress; `percent: null` means there are no countable tasks. */
  progress: ProjectProgress;
  progressPercentLabel: string;
  progressSummary: string;
  progressAriaLabel: string;
  hasTasks: boolean;
  phases: DashboardPhaseView[];
  selectedServices: DashboardServiceView[];
  milestones: DashboardMilestoneView[];
  successCriteria: DashboardCriterionView[];
  readiness: {
    level: ReadinessLevel;
    levelLabel: string;
    rationale: string;
    risks: DashboardRiskView[];
    prerequisites: string[];
    scopeIncluded: string[];
    scopeExcluded: string[];
  };
  assumptions: string[];
  scopeServiceCount: number;
  taskCounts: {
    total: number;
    completed: number;
    remaining: number;
    canceled: number;
  };
}

/** Summary line used by cards and the progress panel. */
export function progressSummaryFor(progress: ProjectProgress): string {
  if (progress.total === 0) return "No tasks yet";
  return `${progress.completed} of ${progress.total} tasks done`;
}

/** Short percent label; `percent: null` renders "No tasks yet". */
export function progressPercentLabelFor(progress: ProjectProgress): string {
  return progress.percent === null ? "No tasks yet" : `${progress.percent}% complete`;
}

function progressAriaLabelFor(progress: ProjectProgress): string {
  if (progress.total === 0) return "No tasks yet; progress cannot be calculated";
  const parts = [`${progress.percent ?? 0}% complete`, `${progress.completed} of ${progress.total} tasks done`];
  if (progress.canceled > 0) parts.push(`${progress.canceled} canceled excluded`);
  return parts.join(", ");
}

function phaseSummary(progress: ProjectProgress): string {
  if (progress.total === 0) return "No active tasks";
  return `${progress.completed} of ${progress.total} tasks done`;
}

type DashboardBrief = ApprovedProjectSnapshot["approvedBrief"]["strategyBrief"];

function buildPhaseView(phase: ApprovedProjectSnapshot["phases"][number]): DashboardPhaseView {
  const phaseProgress = computeProjectProgress([phase]);
  return {
    id: phase.id,
    position: phase.position,
    title: phase.title,
    status: phase.status,
    statusLabel: PHASE_STATUS_LABELS.get(phase.status) ?? phase.status,
    targetDate: phase.targetDate ?? null,
    targetLabel: formatIsoDate(phase.targetDate),
    services: (phase.serviceIds ?? []).map((serviceId) => getServiceDisplay(serviceId)),
    tasks: phase.tasks.map((task) => ({
      id: task.id,
      position: task.position,
      title: task.title,
      status: task.status,
      statusLabel: TASK_STATUS_LABELS.get(task.status) ?? task.status,
      dueDate: task.dueDate ?? null,
      dueLabel: formatIsoDate(task.dueDate),
      isCanceled: task.status === "canceled",
      isDone: task.status === "done",
    })),
    progress: phaseProgress,
    progressSummary: phaseSummary(phaseProgress),
  };
}

/**
 * Milestones live in the frozen brief and reference the approved roadmap's
 * phase ids; the project's phase rows are re-issued ids. Resolve by position
 * so the label is correct for both roadmap and committed-project ids.
 */
function buildPhaseTitleIndex(project: ApprovedProjectSnapshot): Map<string, string> {
  const index = new Map<string, string>();
  const roadmapPhases = project.approvedBrief.strategyBrief.roadmap.phases;
  for (const phase of roadmapPhases) index.set(phase.id, phase.title);
  project.phases.forEach((phase, position) => {
    index.set(phase.id, phase.title);
    const roadmapPhase = roadmapPhases.at(position);
    if (roadmapPhase) index.set(roadmapPhase.id, phase.title);
  });
  return index;
}

function buildMilestoneViews(
  brief: DashboardBrief,
  phaseTitleById: ReadonlyMap<string, string>,
): DashboardMilestoneView[] {
  return brief.roadmap.milestones.map((milestone) => ({
    id: milestone.id,
    title: milestone.title,
    description: milestone.description ?? null,
    targetDate: milestone.targetDate ?? null,
    targetLabel: formatIsoDate(milestone.targetDate),
    phaseTitle: milestone.phaseId ? (phaseTitleById.get(milestone.phaseId) ?? null) : null,
  }));
}

function buildCriterionViews(brief: DashboardBrief): DashboardCriterionView[] {
  return brief.roadmap.successCriteria.map((criterion) => ({
    id: criterion.id,
    description: criterion.description,
    metric: criterion.metric ?? null,
    target: criterion.target ?? null,
    serviceName: criterion.serviceId ? getServiceDisplay(criterion.serviceId).name : null,
  }));
}

function buildReadinessView(brief: DashboardBrief): DashboardView["readiness"] {
  const { readiness } = brief;
  return {
    level: readiness.level,
    levelLabel: READINESS_LEVEL_LABELS.get(readiness.level) ?? readiness.level,
    rationale: readiness.rationale,
    risks: readiness.risks.map((risk) => ({
      description: risk.description,
      severity: risk.severity,
      severityLabel: risk.severity.charAt(0).toUpperCase() + risk.severity.slice(1),
      mitigation: risk.mitigation ?? null,
    })),
    prerequisites: readiness.prerequisites,
    scopeIncluded: readiness.scope.included,
    scopeExcluded: readiness.scope.excluded,
  };
}

/**
 * Build the complete dashboard view model from an approved project snapshot.
 * Never throws for unknown service ids or optional data; see module comment.
 */
export function buildDashboardView(project: ApprovedProjectSnapshot): DashboardView {
  const snapshot = project.approvedBrief;
  const { strategyBrief, diagnostics, profile } = snapshot;
  const progress = computeProjectProgress(project.phases);
  return {
    projectId: project.id,
    name: project.name,
    status: project.status,
    statusLabel: PROJECT_STATUS_LABELS.get(project.status) ?? project.status,
    approvedAt: project.approvedAt,
    approvedLabel: formatIsoDateTime(project.approvedAt) ?? "—",
    sourceRevision: project.sourceRevision,
    capturedAt: snapshot.capturedAt,
    capturedLabel: formatIsoDateTime(snapshot.capturedAt) ?? "—",
    agencyName: profile.company.name ?? "Your agency",
    industry: profile.industry ?? null,
    executiveSummary: strategyBrief.executiveSummary,
    nextAction: strategyBrief.nextAction,
    budgetLabel: formatBudget(diagnostics.budget),
    progress,
    progressPercentLabel: progressPercentLabelFor(progress),
    progressSummary: progressSummaryFor(progress),
    progressAriaLabel: progressAriaLabelFor(progress),
    hasTasks: progress.total > 0,
    phases: project.phases.map((phase) => buildPhaseView(phase)),
    selectedServices: strategyBrief.selectedServiceIds.map((serviceId) => getServiceDisplay(serviceId)),
    milestones: buildMilestoneViews(strategyBrief, buildPhaseTitleIndex(project)),
    successCriteria: buildCriterionViews(strategyBrief),
    readiness: buildReadinessView(strategyBrief),
    assumptions: strategyBrief.assumptions,
    scopeServiceCount: new Set(strategyBrief.selectedServiceIds).size,
    taskCounts: {
      total: progress.total,
      completed: progress.completed,
      remaining: progress.remaining,
      canceled: progress.canceled,
    },
  };
}

/** Convenience for tests/UI: next action straight from a snapshot. */
export function nextActionFor(project: ApprovedProjectSnapshot): string {
  return project.approvedBrief.strategyBrief.nextAction;
}
