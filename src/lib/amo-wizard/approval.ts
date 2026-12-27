/**
 * AMO 2027 wizard — approval artifacts (mock project commit).
 *
 * `buildApprovedProject` mirrors what `approve_wizard` inserts atomically:
 * one project row + ordered phases + tasks copied from the frozen review
 * snapshot. Structural fields (position, title, target/due date, serviceIds)
 * match the approved roadmap; only status/completion may move afterwards.
 *
 * `simulateDemoProgress` is MOCK-ONLY: it applies a deterministic "a few days
 * later" state (first task done, last task canceled) so the dashboard can
 * demonstrate the contract's progress rule (canceled tasks excluded from the
 * denominator). The real RPC returns actual task rows and must not use it.
 */
import {
  approvedProjectSnapshotSchema,
  type ApprovedProjectSnapshot,
  type ProjectPhase,
  type ReviewSnapshot,
  type RoadmapTask,
} from "@/lib/contracts";
import { getCatalogService } from "./catalog";
import { AmoWizardError, issuesFromZod } from "./errors";
import { clip } from "./util";

/** Default id factory: RFC 4122 v4, available in browsers and Node 22. */
export function newUuid(): string {
  return globalThis.crypto.randomUUID();
}

/** Human project name derived from the approved snapshot, e.g. `Harbourview Realty — lead qualification plan`. */
export function makeProjectName(snapshot: ReviewSnapshot): string {
  const company = snapshot.profile.company.name ?? "Agency";
  const accepted = snapshot.recommendations.filter((item) => item.decision === "accepted");
  const labels = accepted
    .map((item) => getCatalogService(item.serviceId)?.shortLabel)
    .filter((label): label is string => Boolean(label));
  let suffix: string;
  if (labels.length === 1) suffix = `${labels[0]} plan`;
  else if (labels.length === 2) suffix = `${labels[0]} and ${labels[1]} plan`;
  else suffix = "AI rollout plan";
  return clip(`${company} — ${suffix}`, 200);
}

export interface BuildApprovedProjectOptions {
  /** New project id (the DB would generate one). */
  id: string;
  /** Draft/session the project is created from (`source_session_id`). */
  sourceSessionId: string;
  /** Approval timestamp; also used as `completedAt` for demo progress. */
  approvedAt: string;
  /** Id factory for the re-issued phase/task ids. */
  newId?: () => string;
}

function cloneTask(task: RoadmapTask, id: string): RoadmapTask {
  return {
    id,
    position: task.position,
    title: task.title,
    status: task.status,
    dueDate: task.dueDate ?? null,
    completedAt: task.completedAt ?? null,
  };
}

/**
 * Build the approved project snapshot from a frozen review snapshot. Phases
 * and tasks get fresh ids (the DB re-issues them) while every structural field
 * keeps matching the approved roadmap, as `approvedProjectSnapshotSchema`
 * requires. `sourceRevision` is copied from the frozen snapshot's revision.
 */
export function buildApprovedProject(
  snapshot: ReviewSnapshot,
  options: BuildApprovedProjectOptions,
): ApprovedProjectSnapshot {
  const newId = options.newId ?? newUuid;
  const phases: ProjectPhase[] = snapshot.strategyBrief.roadmap.phases.map((phase) => ({
    id: newId(),
    position: phase.position,
    title: phase.title,
    targetDate: phase.targetDate ?? null,
    status: phase.status,
    ...(phase.serviceIds === undefined ? {} : { serviceIds: [...phase.serviceIds] }),
    tasks: phase.tasks.map((task) => cloneTask(task, newId())),
  }));

  const candidate = {
    schemaVersion: 1 as const,
    id: options.id,
    sourceSessionId: options.sourceSessionId,
    sourceRevision: snapshot.revision,
    name: makeProjectName(snapshot),
    status: "active" as const,
    approvedAt: options.approvedAt,
    approvedBrief: snapshot,
    phases,
  };

  const parsed = approvedProjectSnapshotSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new AmoWizardError(
      "INVALID_STATE",
      "The approved project could not be built from the review snapshot.",
      issuesFromZod(parsed.error),
    );
  }
  return parsed.data;
}

/**
 * MOCK-ONLY demo progression. Marks the first task done (with `completedAt`)
 * and the last task canceled (excluding it from progress), and moves the
 * first phase to `in_progress`. Structural fields are untouched, so the
 * project still validates. The real approval RPC returns real task rows.
 */
export function simulateDemoProgress(project: ApprovedProjectSnapshot): ApprovedProjectSnapshot {
  const phases: ProjectPhase[] = project.phases.map((phase) => ({
    ...phase,
    ...(phase.serviceIds === undefined ? {} : { serviceIds: [...phase.serviceIds] }),
    tasks: phase.tasks.map((task) => ({ ...task })),
  }));
  const refs: Array<{ phaseIndex: number; taskIndex: number }> = [];
  phases.forEach((phase, phaseIndex) => {
    phase.tasks.forEach((_task, taskIndex) => refs.push({ phaseIndex, taskIndex }));
  });
  if (refs.length === 0) return project;

  const first = refs[0];
  const firstTask = phases[first.phaseIndex].tasks[first.taskIndex];
  phases[first.phaseIndex].tasks[first.taskIndex] = {
    ...firstTask,
    status: "done",
    completedAt: project.approvedAt,
  };
  if (phases[first.phaseIndex].status === "planned") {
    phases[first.phaseIndex].status = "in_progress";
  }
  if (refs.length >= 2) {
    const last = refs[refs.length - 1];
    const lastTask = phases[last.phaseIndex].tasks[last.taskIndex];
    phases[last.phaseIndex].tasks[last.taskIndex] = {
      ...lastTask,
      status: "canceled",
      completedAt: null,
    };
  }

  const parsed = approvedProjectSnapshotSchema.safeParse({ ...project, phases });
  if (!parsed.success) {
    throw new AmoWizardError(
      "INVALID_STATE",
      "Demo progress could not be applied to the approved project.",
      issuesFromZod(parsed.error),
    );
  }
  return parsed.data;
}
