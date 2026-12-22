/**
 * AMO-74 contract tests — Roadmap contract tests: ordered phases/tasks, milestones, success criteria and limits.
 *
 * Offline and deterministic; run with `npm test` (tsx --test tests/*.test.mts).
 */
import { test } from "node:test";
import {
  roadmapSchema,
} from "../src/lib/contracts/index.ts";
import { expectValid, expectInvalid, id, FIXED_EVIDENCE } from "./fixtures/contracts/common.mts";
import { makeRestaurantRoadmap, makeRealEstateRoadmap } from "./fixtures/contracts/strategy.mts";

test("roadmap validates ordered phases, tasks, milestones and success criteria", () => {
  expectValid(roadmapSchema, makeRestaurantRoadmap(), "restaurant roadmap");
  expectValid(roadmapSchema, makeRealEstateRoadmap(), "real-estate roadmap");

  const swappedPhases = makeRestaurantRoadmap();
  swappedPhases.phases.reverse();
  expectInvalid(roadmapSchema, swappedPhases, "phase positions out of order", "position");

  const duplicatePhasePosition = makeRestaurantRoadmap();
  duplicatePhasePosition.phases[1].position = 1;
  expectInvalid(roadmapSchema, duplicatePhasePosition, "duplicate phase position", "position");

  const taskGap = makeRestaurantRoadmap();
  taskGap.phases[0].tasks[1].position = 3;
  expectInvalid(roadmapSchema, taskGap, "task position gap", "position");

  const doneWithoutCompletedAt = makeRestaurantRoadmap();
  doneWithoutCompletedAt.phases[1].tasks[0].completedAt = null;
  expectInvalid(roadmapSchema, doneWithoutCompletedAt, "done task without completedAt", "completedAt");

  const todoWithCompletedAt = makeRestaurantRoadmap();
  todoWithCompletedAt.phases[0].tasks[0].completedAt = FIXED_EVIDENCE;
  expectInvalid(roadmapSchema, todoWithCompletedAt, "todo task with completedAt", "completedAt");

  const danglingMilestone = makeRestaurantRoadmap();
  danglingMilestone.milestones[0].phaseId = id(999);
  expectInvalid(roadmapSchema, danglingMilestone, "milestone references missing phase", "phaseId");

  const duplicateMilestone = makeRestaurantRoadmap();
  duplicateMilestone.milestones[1].id = duplicateMilestone.milestones[0].id;
  expectInvalid(roadmapSchema, duplicateMilestone, "duplicate milestone id", "id");

  const duplicateTaskId = makeRestaurantRoadmap();
  duplicateTaskId.phases[1].tasks[0].id = duplicateTaskId.phases[0].tasks[0].id;
  expectInvalid(roadmapSchema, duplicateTaskId, "duplicate task id across phases", "id");

  const tooManyPhases = makeRestaurantRoadmap();
  tooManyPhases.phases = [1, 2, 3, 4].map((n) => ({
    id: id(300 + n),
    position: n,
    title: `Phase ${n}`,
    status: "planned",
    tasks: [],
  }));
  tooManyPhases.milestones = [];
  tooManyPhases.successCriteria = [];
  expectInvalid(roadmapSchema, tooManyPhases, "more than three phases", "phases");

  const tooManyTasks = makeRestaurantRoadmap();
  tooManyTasks.phases[0].tasks = Array.from({ length: 13 }, (_, i) => ({
    id: id(400 + i),
    position: i + 1,
    title: `Task ${i + 1}`,
    status: "todo",
  }));
  expectInvalid(roadmapSchema, tooManyTasks, "more than twelve tasks in a phase", "tasks");

  const emptyPhases = { ...makeRestaurantRoadmap(), phases: [], milestones: [], successCriteria: [] };
  expectInvalid(roadmapSchema, emptyPhases, "roadmap requires at least one phase", "phases");

  const badPhaseStatus = makeRestaurantRoadmap();
  badPhaseStatus.phases[0].status = "done";
  expectInvalid(roadmapSchema, badPhaseStatus, "invalid phase status", "status");

  const badTaskStatus = makeRestaurantRoadmap();
  badTaskStatus.phases[0].tasks[0].status = "completed";
  expectInvalid(roadmapSchema, badTaskStatus, "invalid task status", "status");

  const duplicateService = makeRestaurantRoadmap();
  duplicateService.phases[0].serviceIds = ["whatsapp-inquiry-triage", "whatsapp-inquiry-triage"];
  expectInvalid(roadmapSchema, duplicateService, "duplicate phase service id", "serviceIds");

  expectInvalid(roadmapSchema, { ...makeRestaurantRoadmap(), ownerId: id(4) }, "ownerId on roadmap", "ownerId");
  expectInvalid(roadmapSchema, { ...makeRestaurantRoadmap(), schemaVersion: 2 }, "roadmap version", "schemaVersion");
});
