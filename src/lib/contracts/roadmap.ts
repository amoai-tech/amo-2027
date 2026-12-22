/**
 * AMO 2027 shared contracts — roadmap (phases, tasks, milestones, success criteria).
 *
 * Maps to the five-table core:
 * - `roadmap_phases`: id, position, title, target_date, status
 * - `project_tasks`: id, position, title, status, due_date, completed_at
 * Milestones and success criteria have no separate tables in the five-table
 * core; they are stored in the approved brief JSON snapshot and surfaced by
 * the dashboard.
 *
 * Ordering invariants (checked here and expected from DB `ORDER BY position`):
 * - 1–3 phases (start with one, expand to three), positions sequential 1..n.
 * - 0–12 tasks per phase, positions sequential 1..n.
 * - A task has `completedAt` if and only if its status is `done`.
 * - Milestones may reference an existing phase via `phaseId`.
 * - `serviceIds` on a phase optionally links the phase to catalog service ids
 *   so the review/approval contract can prove rejected recommendations never
 *   enter the approved roadmap. The DB may store this in the approved brief
 *   JSON or as an added `roadmap_phases.service_ids` column; it stays optional
 *   so phases read from a minimal five-table row still validate.
 *
 * No owner/auth fields: ownership is server-derived (see business-profile.ts).
 */
import { z } from "zod";
import {
  addContractIssue,
  isoDateSchema,
  isoDateTimeSchema,
  mediumTextSchema,
  schemaVersionSchema,
  serviceIdSchema,
  shortTextSchema,
  uuidSchema,
} from "./business-profile";

/** Roadmap phase status. Align DB `roadmap_phases.status` with these values. */
export const phaseStatusSchema = z.enum(["planned", "in_progress", "complete"]);
export type PhaseStatus = z.infer<typeof phaseStatusSchema>;

/** Task status matches DB `project_tasks.status` exactly. */
export const taskStatusSchema = z.enum(["todo", "doing", "done", "canceled"]);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

export const MAX_ROADMAP_PHASES = 3;
export const MAX_TASKS_PER_PHASE = 12;
export const MAX_MILESTONES = 12;
export const MAX_SUCCESS_CRITERIA = 20;

const taskObjectSchema = z
  .object({
    id: uuidSchema,
    position: z.number().int().min(1).max(MAX_TASKS_PER_PHASE),
    title: shortTextSchema,
    status: taskStatusSchema,
    dueDate: isoDateSchema.nullable().optional(),
    completedAt: isoDateTimeSchema.nullable().optional(),
  })
  .strict();

/** A roadmap/project task. `completedAt` is allowed only for `done` tasks. */
export const taskSchema = taskObjectSchema.superRefine((task, ctx) => {
  const isDone = task.status === "done";
  const hasCompletedAt = task.completedAt !== null && task.completedAt !== undefined;
  if (isDone && !hasCompletedAt) {
    addContractIssue(ctx, ["completedAt"], "A done task requires completedAt");
  }
  if (!isDone && hasCompletedAt) {
    addContractIssue(ctx, ["completedAt"], "completedAt is only allowed when status is done");
  }
});
export type RoadmapTask = z.infer<typeof taskSchema>;

const phaseObjectSchema = z
  .object({
    id: uuidSchema,
    position: z.number().int().min(1).max(MAX_ROADMAP_PHASES),
    title: shortTextSchema,
    targetDate: isoDateSchema.nullable().optional(),
    status: phaseStatusSchema,
    serviceIds: z.array(serviceIdSchema).max(10).optional(),
    tasks: z.array(taskSchema).max(MAX_TASKS_PER_PHASE),
  })
  .strict();

/** A roadmap phase with ordered tasks and optional linked catalog services. */
export const phaseSchema = phaseObjectSchema.superRefine((phase, ctx) => {
  phase.tasks.forEach((task, index) => {
    if (task.position !== index + 1) {
      addContractIssue(
        ctx,
        ["tasks", index, "position"],
        `Task positions must be sequential starting at 1 (expected ${index + 1})`,
      );
    }
  });
  const seen = new Set<string>();
  (phase.serviceIds ?? []).forEach((serviceId, index) => {
    if (seen.has(serviceId)) {
      addContractIssue(ctx, ["serviceIds", index], `Duplicate service id "${serviceId}" in phase`);
    }
    seen.add(serviceId);
  });
});
export type RoadmapPhase = z.infer<typeof phaseSchema>;

/** A milestone in the approved roadmap. `phaseId` must reference a phase. */
export const milestoneSchema = z
  .object({
    id: uuidSchema,
    title: shortTextSchema,
    description: mediumTextSchema.optional(),
    targetDate: isoDateSchema.nullable().optional(),
    phaseId: uuidSchema.optional(),
  })
  .strict();
export type Milestone = z.infer<typeof milestoneSchema>;

/** A measurable success criterion, optionally linked to a catalog service. */
export const successCriterionSchema = z
  .object({
    id: uuidSchema,
    description: mediumTextSchema,
    metric: shortTextSchema.optional(),
    target: shortTextSchema.optional(),
    serviceId: serviceIdSchema.optional(),
  })
  .strict();
export type SuccessCriterion = z.infer<typeof successCriterionSchema>;

const roadmapObjectSchema = z
  .object({
    schemaVersion: schemaVersionSchema,
    phases: z.array(phaseSchema).min(1).max(MAX_ROADMAP_PHASES),
    milestones: z.array(milestoneSchema).max(MAX_MILESTONES),
    successCriteria: z.array(successCriterionSchema).max(MAX_SUCCESS_CRITERIA),
  })
  .strict();

/** Ordered roadmap: 1–3 phases with tasks plus milestones and success criteria. */
export const roadmapSchema = roadmapObjectSchema.superRefine((roadmap, ctx) => {
  roadmap.phases.forEach((phase, index) => {
    if (phase.position !== index + 1) {
      addContractIssue(
        ctx,
        ["phases", index, "position"],
        `Phase positions must be sequential starting at 1 (expected ${index + 1})`,
      );
    }
  });

  // Ids are unique within each collection; task ids are unique across phases.
  const phaseIds = new Set<string>();
  roadmap.phases.forEach((phase, index) => {
    if (phaseIds.has(phase.id)) {
      addContractIssue(ctx, ["phases", index, "id"], `Duplicate phase id "${phase.id}"`);
    }
    phaseIds.add(phase.id);
  });

  const taskIds = new Set<string>();
  roadmap.phases.forEach((phase, phaseIndex) => {
    phase.tasks.forEach((task, taskIndex) => {
      if (taskIds.has(task.id)) {
        addContractIssue(ctx, ["phases", phaseIndex, "tasks", taskIndex, "id"], `Duplicate task id "${task.id}"`);
      }
      taskIds.add(task.id);
    });
  });

  const milestoneIds = new Set<string>();
  roadmap.milestones.forEach((milestone, index) => {
    if (milestoneIds.has(milestone.id)) {
      addContractIssue(ctx, ["milestones", index, "id"], `Duplicate milestone id "${milestone.id}"`);
    }
    milestoneIds.add(milestone.id);
    if (milestone.phaseId !== undefined && !phaseIds.has(milestone.phaseId)) {
      addContractIssue(ctx, ["milestones", index, "phaseId"], "Milestone phaseId must reference a roadmap phase");
    }
  });

  const criterionIds = new Set<string>();
  roadmap.successCriteria.forEach((criterion, index) => {
    if (criterionIds.has(criterion.id)) {
      addContractIssue(ctx, ["successCriteria", index, "id"], `Duplicate success criterion id "${criterion.id}"`);
    }
    criterionIds.add(criterion.id);
  });
});
export type Roadmap = z.infer<typeof roadmapSchema>;
