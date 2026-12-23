/**
 * AMO 2027 shared contracts — approved project snapshot and progress.
 *
 * Mirrors the five-table `projects`, `roadmap_phases` and `project_tasks`
 * records created atomically by `approve_wizard`. The `approvedBrief` is the
 * frozen review snapshot (`sourceRevision === approvedBrief.revision`); the
 * approved plan is immutable, while phase/task status may progress later.
 * Structural fields (phase/task order, titles, target/due dates) must keep
 * matching the approved roadmap; status/completion may change.
 *
 * `computeProjectProgress` implements the dashboard counting rules: canceled
 * tasks are excluded from the denominator, and zero tasks yields `percent:
 * null` ("No tasks yet") rather than 0% or NaN.
 *
 * No owner/auth fields: ownership is server-derived (see business-profile.ts).
 */
import { z } from "zod";
import {
  addContractIssue,
  isoDateTimeSchema,
  jsonByteLength,
  MAX_SNAPSHOT_JSON_BYTES,
  nonNegativeIntSchema,
  schemaVersionSchema,
  shortTextSchema,
  uuidSchema,
} from "./business-profile";
import { phaseSchema, type RoadmapPhase, type TaskStatus } from "./roadmap";
import { reviewSnapshotSchema, revisionSchema } from "./wizard";

/** Project status matches DB `projects.status`. */
export const projectStatusSchema = z.enum(["active", "paused", "complete", "archived"]);
export type ProjectStatus = z.infer<typeof projectStatusSchema>;

/**
 * Computed task progress. `total` counts non-canceled tasks; `percent` is
 * rounded 0–100 and `null` when there are no countable tasks.
 */
export const projectProgressSchema = z
  .object({
    total: nonNegativeIntSchema,
    completed: nonNegativeIntSchema,
    remaining: nonNegativeIntSchema,
    canceled: nonNegativeIntSchema,
    percent: z.number().int().min(0).max(100).nullable(),
  })
  .strict()
  .superRefine((progress, ctx) => {
    if (progress.total !== progress.completed + progress.remaining) {
      addContractIssue(ctx, ["total"], "total must equal completed + remaining (canceled tasks are excluded)");
    }
    const expectedPercent =
      progress.total === 0 ? null : Math.round((progress.completed / progress.total) * 100);
    if (progress.percent !== expectedPercent) {
      addContractIssue(ctx, ["percent"], "percent must equal round(completed / total * 100), or null when total is 0");
    }
  });
export type ProjectProgress = z.infer<typeof projectProgressSchema>;

type ProgressTask = { status: TaskStatus };
type ProgressPhase = { tasks: ReadonlyArray<ProgressTask> };

/**
 * Compute dashboard progress from ordered phases/tasks. Canceled tasks are
 * excluded from the denominator; zero countable tasks returns `percent: null`.
 */
export function computeProjectProgress(phases: ReadonlyArray<ProgressPhase>): ProjectProgress {
  let completed = 0;
  let remaining = 0;
  let canceled = 0;
  for (const phase of phases) {
    for (const task of phase.tasks) {
      if (task.status === "done") completed += 1;
      else if (task.status === "canceled") canceled += 1;
      else remaining += 1;
    }
  }
  const total = completed + remaining;
  return {
    total,
    completed,
    remaining,
    canceled,
    percent: total === 0 ? null : Math.round((completed / total) * 100),
  };
}

const approvedProjectObjectSchema = z
  .object({
    schemaVersion: schemaVersionSchema,
    id: uuidSchema,
    sourceSessionId: uuidSchema,
    sourceRevision: revisionSchema,
    name: shortTextSchema,
    status: projectStatusSchema,
    approvedAt: isoDateTimeSchema,
    approvedBrief: reviewSnapshotSchema,
    phases: z.array(phaseSchema).min(1).max(3),
  })
  .strict();

function sameDate(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? null) === (b ?? null);
}

/**
 * Approved project snapshot: the immutable approved brief plus the committed
 * phases/tasks. Phases and tasks mirror the approved roadmap structure; their
 * ids may be re-issued by the database, and status/completion fields may move
 * as work progresses.
 */
export const approvedProjectSnapshotSchema = approvedProjectObjectSchema.superRefine((project, ctx) => {
  const brief = project.approvedBrief;
  if (project.sourceRevision !== brief.revision) {
    addContractIssue(ctx, ["sourceRevision"], "sourceRevision must equal approvedBrief.revision (the reviewed revision)");
  }

  const roadmapPhases = brief.strategyBrief.roadmap.phases;
  if (project.phases.length !== roadmapPhases.length) {
    addContractIssue(ctx, ["phases"], "Approved phases must match the approved roadmap phase count");
  } else {
    project.phases.forEach((phase, phaseIndex) => {
      const approved = roadmapPhases[phaseIndex];
      if (phase.position !== approved.position) {
        addContractIssue(ctx, ["phases", phaseIndex, "position"], "Approved phase position must match the approved roadmap");
      }
      if (phase.title !== approved.title) {
        addContractIssue(ctx, ["phases", phaseIndex, "title"], "Approved phase title must match the approved roadmap");
      }
      if (!sameDate(phase.targetDate, approved.targetDate)) {
        addContractIssue(ctx, ["phases", phaseIndex, "targetDate"], "Approved phase targetDate must match the approved roadmap");
      }
      const phaseServiceIds = phase.serviceIds ?? [];
      const approvedServiceIds = approved.serviceIds ?? [];
      if (
        phaseServiceIds.length !== approvedServiceIds.length ||
        phaseServiceIds.some((serviceId, index) => serviceId !== approvedServiceIds[index])
      ) {
        addContractIssue(
          ctx,
          ["phases", phaseIndex, "serviceIds"],
          "Approved phase serviceIds must match the approved roadmap",
        );
      }
      if (phase.tasks.length !== approved.tasks.length) {
        addContractIssue(ctx, ["phases", phaseIndex, "tasks"], "Approved phase task count must match the approved roadmap");
        return;
      }
      phase.tasks.forEach((task, taskIndex) => {
        const expected = approved.tasks[taskIndex];
        if (task.position !== expected.position) {
          addContractIssue(
            ctx,
            ["phases", phaseIndex, "tasks", taskIndex, "position"],
            "Approved task position must match the approved roadmap",
          );
        }
        if (task.title !== expected.title) {
          addContractIssue(
            ctx,
            ["phases", phaseIndex, "tasks", taskIndex, "title"],
            "Approved task title must match the approved roadmap",
          );
        }
        if (!sameDate(task.dueDate, expected.dueDate)) {
          addContractIssue(
            ctx,
            ["phases", phaseIndex, "tasks", taskIndex, "dueDate"],
            "Approved task dueDate must match the approved roadmap",
          );
        }
      });
    });
  }

  if (jsonByteLength(project) > MAX_SNAPSHOT_JSON_BYTES) {
    addContractIssue(ctx, [], `Approved project snapshot exceeds ${MAX_SNAPSHOT_JSON_BYTES} bytes`);
  }
});
export type ApprovedProjectSnapshot = z.infer<typeof approvedProjectSnapshotSchema>;

/** Structural phase/task type shared with the roadmap (for UI/DB helpers). */
export type ProjectPhase = RoadmapPhase;
