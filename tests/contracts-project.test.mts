/**
 * AMO-74 contract tests — Approved project snapshot and dashboard progress tests.
 *
 * Offline and deterministic; run with `npm test` (tsx --test tests/*.test.mts).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  approvedProjectSnapshotSchema,
  computeProjectProgress,
  projectProgressSchema,
} from "../src/lib/contracts/index.ts";
import { expectValid, expectInvalid, id } from "./fixtures/contracts/common.mts";
import { makeRestaurantReviewSnapshot } from "./fixtures/contracts/strategy.mts";
import { makeApprovedProject } from "./fixtures/contracts/project.mts";

test("approved project snapshot validates structure, source revision and status", () => {
  const project = expectValid(approvedProjectSnapshotSchema, makeApprovedProject(), "approved project");
  assert.equal(project.sourceRevision, 3);
  assert.equal(project.approvedBrief.revision, 3);
  assert.equal(project.phases.length, 2);
  assert.equal(project.phases[0].tasks.length, 2);

  expectValid(approvedProjectSnapshotSchema, makeApprovedProject({ status: "paused" }), "paused project");
  expectValid(approvedProjectSnapshotSchema, makeApprovedProject({ status: "complete" }), "complete project");

  expectInvalid(approvedProjectSnapshotSchema, makeApprovedProject({ sourceRevision: 2 }), "sourceRevision mismatch", "sourceRevision");
  expectInvalid(
    approvedProjectSnapshotSchema,
    makeApprovedProject({ approvedBrief: makeRestaurantReviewSnapshot({ revision: 2 }) }),
    "brief revision mismatch",
    "sourceRevision",
  );

  const renamedPhase = makeApprovedProject();
  renamedPhase.phases[0].title = "A different phase title";
  expectInvalid(approvedProjectSnapshotSchema, renamedPhase, "phase title differs from brief", "title");

  const retargetedPhase = makeApprovedProject();
  retargetedPhase.phases[0].targetDate = "2027-03-01";
  expectInvalid(approvedProjectSnapshotSchema, retargetedPhase, "phase targetDate differs from brief", "targetDate");

  const renamedTask = makeApprovedProject();
  renamedTask.phases[1].tasks[0].title = "A different task";
  expectInvalid(approvedProjectSnapshotSchema, renamedTask, "task title differs from brief", "title");

  const missingTask = makeApprovedProject();
  missingTask.phases[0].tasks = missingTask.phases[0].tasks.slice(0, 1);
  expectInvalid(approvedProjectSnapshotSchema, missingTask, "task count differs from brief", "tasks");

  const missingPhase = makeApprovedProject();
  missingPhase.phases = missingPhase.phases.slice(0, 1);
  expectInvalid(approvedProjectSnapshotSchema, missingPhase, "phase count differs from brief", "phases");

  // Status and completion may progress after approval without changing structure.
  const progressed = makeApprovedProject();
  progressed.phases[0].status = "complete";
  progressed.phases[0].tasks[1] = {
    ...progressed.phases[0].tasks[1],
    status: "done",
    completedAt: "2026-12-23T17:00:00.000Z",
  };
  const parsedProgressed = expectValid(approvedProjectSnapshotSchema, progressed, "progressed project still valid");
  assert.equal(parsedProgressed.phases[0].status, "complete");

  expectInvalid(approvedProjectSnapshotSchema, { ...makeApprovedProject(), ownerId: id(77) }, "ownerId on project", "ownerId");
  expectInvalid(approvedProjectSnapshotSchema, { ...makeApprovedProject(), owner_id: id(77) }, "owner_id on project", "owner_id");
  expectInvalid(approvedProjectSnapshotSchema, { ...makeApprovedProject(), userId: id(77) }, "userId on project", "userId");
  expectInvalid(approvedProjectSnapshotSchema, { ...makeApprovedProject(), auth: { sub: id(77) } }, "auth on project", "auth");
  expectInvalid(approvedProjectSnapshotSchema, { ...makeApprovedProject(), schemaVersion: 2 }, "project version", "schemaVersion");
});

test("project name uses PostgreSQL character semantics for supplementary Unicode", () => {
  const emoji = "😀";
  expectValid(
    approvedProjectSnapshotSchema,
    makeApprovedProject({ name: emoji.repeat(200) }),
    "200 supplementary characters",
  );
  expectValid(
    approvedProjectSnapshotSchema,
    makeApprovedProject({ name: "a".repeat(200) }),
    "200 ASCII characters",
  );
  expectInvalid(
    approvedProjectSnapshotSchema,
    makeApprovedProject({ name: emoji.repeat(201) }),
    "201 supplementary characters",
    "name",
  );
  expectInvalid(
    approvedProjectSnapshotSchema,
    makeApprovedProject({ name: "a".repeat(201) }),
    "201 ASCII characters",
    "name",
  );
});

test("progress counts exclude canceled tasks and handle zero denominators", () => {
  const progress = computeProjectProgress([
    {
      tasks: [{ status: "done" }, { status: "todo" }, { status: "doing" }, { status: "canceled" }],
    },
  ]);
  assert.deepEqual(progress, { total: 3, completed: 1, remaining: 2, canceled: 1, percent: 33 });
  expectValid(projectProgressSchema, progress, "mixed progress");

  const empty = computeProjectProgress([{ tasks: [] }]);
  assert.deepEqual(empty, { total: 0, completed: 0, remaining: 0, canceled: 0, percent: null });
  expectValid(projectProgressSchema, empty, "empty progress");

  const allCanceled = computeProjectProgress([{ tasks: [{ status: "canceled" }, { status: "canceled" }] }]);
  assert.equal(allCanceled.total, 0);
  assert.equal(allCanceled.percent, null);
  expectValid(projectProgressSchema, allCanceled, "all-canceled progress");

  expectInvalid(
    projectProgressSchema,
    { total: 3, completed: 1, remaining: 1, canceled: 0, percent: 33 },
    "total != completed + remaining",
    "total",
  );
  expectInvalid(
    projectProgressSchema,
    { total: 2, completed: 1, remaining: 1, canceled: 0, percent: 10 },
    "percent mismatch",
    "percent",
  );
  expectInvalid(
    projectProgressSchema,
    { total: 0, completed: 0, remaining: 0, canceled: 0, percent: 0 },
    "zero denominator must be null",
    "percent",
  );

  // Computed progress from the approved project fixture: 2 done / 4 countable tasks.
  const project = expectValid(approvedProjectSnapshotSchema, makeApprovedProject(), "project for progress");
  const projectProgress = computeProjectProgress(project.phases);
  assert.deepEqual(projectProgress, { total: 4, completed: 2, remaining: 2, canceled: 0, percent: 50 });
  expectValid(projectProgressSchema, projectProgress, "project progress");
});
