/**
 * AMO 2027 dashboard — offline tests for the data boundary, view model,
 * progress rules (canceled tasks excluded, zero tasks -> null), full mock
 * journey (approval -> dashboard) and corrupt/empty/error states.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  approvedProjectSnapshotSchema,
  computeProjectProgress,
  reviewSnapshotSchema,
  strategyBriefSchema,
  type ApprovedProjectSnapshot,
  type ReviewSnapshot,
  type StrategyBrief,
} from "../src/lib/contracts/index.ts";
import { buildRecommendationSet } from "../src/lib/amo-wizard/recommendations";
import { buildReviewSnapshot, buildStrategyBrief } from "../src/lib/amo-wizard/strategy";
import { buildApprovedProject, simulateDemoProgress } from "../src/lib/amo-wizard/approval";
import { AmoWizardError } from "../src/lib/amo-wizard/errors";
import { createMockWizardGateway, type WizardGateway } from "../src/lib/amo-wizard/gateway";
import {
  createDemoDiagnostics,
  createDemoProfile,
  createDemoProposals,
  decideProposals,
  decisionsFor,
} from "../src/lib/amo-wizard/demo";
import {
  createMemoryStorage,
  dashboardProjectStorageKey,
  wizardDraftStorageKey,
  writeStoredProject,
  type StorageLike,
} from "../src/lib/amo-wizard/storage";
import {
  DashboardDataError,
  createDashboardSource,
  createLocalDashboardSource,
  loadDashboardProject,
  resetDemoData,
} from "../src/lib/amo-dashboard/data";
import {
  buildDashboardView,
  nextActionFor,
  progressPercentLabelFor,
  progressSummaryFor,
} from "../src/lib/amo-dashboard/view";
import { fixedUuid } from "../src/lib/amo-wizard/util";

const NOW = "2026-12-23T12:00:00.000Z";
const USER_A = "user-a";
const USER_B = "user-b";

function makeGateway(
  storage: StorageLike,
  simulateProgress = true,
  userId = USER_A,
): WizardGateway {
  let idCounter = 900;
  return createMockWizardGateway({
    userId,
    storage,
    now: () => NOW,
    createId: () => fixedUuid(++idCounter),
    simulateProgress,
  });
}

async function approveJourney(
  gateway: WizardGateway,
  acceptedIds: string[],
): Promise<{ project: ApprovedProjectSnapshot; brief: StrategyBrief; snapshot: ReviewSnapshot }> {
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  const proposals = createDemoProposals();
  let draft = await gateway.startDraft();
  draft = await gateway.saveStep({ step: 1, sessionId: draft.id, expectedRevision: draft.revision, answers: profile });
  draft = await gateway.saveStep({ step: 2, sessionId: draft.id, expectedRevision: draft.revision, answers: diagnostics });
  const set = buildRecommendationSet(proposals, decisionsFor(proposals, acceptedIds)).set;
  assert.ok(set);
  draft = await gateway.saveStep({ step: 3, sessionId: draft.id, expectedRevision: draft.revision, answers: set });
  const brief = buildStrategyBrief({
    profile,
    diagnostics,
    recommendations: decideProposals(proposals, acceptedIds),
  });
  draft = await gateway.saveStep({ step: 4, sessionId: draft.id, expectedRevision: draft.revision, answers: brief });
  draft = await gateway.prepareReview({ sessionId: draft.id, expectedRevision: draft.revision });
  const snapshot = draft.reviewSnapshot;
  assert.ok(snapshot);
  const project = await gateway.approve({ sessionId: draft.id, expectedRevision: draft.revision });
  return { project, brief, snapshot };
}

/** Build a validated snapshot + project with custom brief/diagnostics overrides. */
function customProject(options: {
  brief?: (brief: StrategyBrief) => StrategyBrief;
  acceptedIds?: string[];
  idSeed?: number;
}): { project: ApprovedProjectSnapshot; snapshot: ReviewSnapshot } {
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  const proposals = createDemoProposals();
  const acceptedIds = options.acceptedIds ?? ["lead-qualification"];
  const recommendations = decideProposals(proposals, acceptedIds);
  let brief = buildStrategyBrief({ profile, diagnostics, recommendations });
  if (options.brief) brief = options.brief(brief);
  assert.equal(strategyBriefSchema.safeParse(brief).success, true, "custom brief must satisfy the contract");
  const snapshot = buildReviewSnapshot({
    revision: 4,
    capturedAt: NOW,
    profile,
    diagnostics,
    recommendations,
    strategyBrief: brief,
  });
  assert.equal(reviewSnapshotSchema.safeParse(snapshot).success, true);
  let n = 1000;
  const project = buildApprovedProject(snapshot, {
    id: fixedUuid(options.idSeed ?? 950),
    sourceSessionId: fixedUuid(900),
    approvedAt: NOW,
    newId: () => fixedUuid(++n),
  });
  assert.equal(approvedProjectSnapshotSchema.safeParse(project).success, true);
  return { project, snapshot };
}

test("full mock journey: approval feeds the dashboard with computed progress excluding canceled tasks", async () => {
  const storage = createMemoryStorage();
  const gateway = makeGateway(storage);
  const { project, brief } = await approveJourney(gateway, ["lead-qualification", "viewing-scheduling"]);

  const loaded = await loadDashboardProject(USER_A, storage);
  assert.ok(loaded, "committed project should be readable from the dashboard data source");
  assert.equal(loaded.id, project.id);

  const view = buildDashboardView(loaded);
  assert.equal(view.projectId, project.id);
  assert.match(view.name, /Harbourview Realty/);
  assert.equal(view.status, "active");
  assert.equal(view.statusLabel, "Active");
  assert.equal(view.approvedLabel, "23 Dec 2026");
  assert.equal(view.sourceRevision, 4);
  assert.equal(view.agencyName, "Harbourview Realty");
  assert.equal(view.industry, "Residential real estate agency");
  assert.equal(view.budgetLabel, "CAD $5,000 – $12,000");
  assert.equal(view.nextAction, brief.nextAction);
  assert.equal(view.executiveSummary, brief.executiveSummary);
  assert.equal(nextActionFor(loaded), brief.nextAction);

  // Progress excludes the canceled demo task from the denominator.
  const flat = project.phases.flatMap((phase) => phase.tasks);
  const expected = computeProjectProgress(project.phases);
  assert.equal(expected.completed, 1);
  assert.equal(expected.canceled, 1);
  assert.equal(expected.total, flat.length - 1);
  assert.deepEqual(view.progress, expected);
  assert.equal(view.progress.percent, Math.round((1 / expected.total) * 100));
  assert.equal(view.hasTasks, true);
  assert.equal(view.progressPercentLabel, `${expected.percent}% complete`);
  assert.equal(view.progressSummary, `1 of ${expected.total} tasks done`);
  assert.match(view.progressAriaLabel, /1 canceled excluded/);
  assert.deepEqual(view.taskCounts, {
    total: expected.total,
    completed: 1,
    remaining: expected.remaining,
    canceled: 1,
  });

  // Phases and tasks reflect the approved project, including statuses.
  assert.equal(view.phases.length, 3);
  assert.equal(view.phases[0].statusLabel, "In progress");
  assert.equal(view.phases[0].tasks[0].isDone, true);
  assert.equal(view.phases[0].tasks[0].dueLabel?.includes("Jan"), true);
  const canceledTasks = view.phases.flatMap((phase) => phase.tasks).filter((task) => task.isCanceled);
  assert.equal(canceledTasks.length, 1);
  assert.equal(canceledTasks[0].statusLabel, "Canceled");
  for (const phase of view.phases) {
    assert.equal(phase.progress.total, phase.tasks.filter((task) => !task.isCanceled).length);
    assert.equal(phase.progress.canceled, phase.tasks.filter((task) => task.isCanceled).length);
  }

  // Selected services are accepted services only; rejected ones are excluded scope.
  assert.deepEqual(
    view.selectedServices.map((service) => service.serviceId),
    ["lead-qualification", "viewing-scheduling"],
  );
  assert.deepEqual(
    view.selectedServices.map((service) => service.name),
    ["WhatsApp lead qualification & follow-up", "Appointment & viewing scheduling"],
  );
  assert.equal(view.selectedServices.some((service) => service.serviceId === "crm-integration"), false);
  assert.ok(view.readiness.scopeExcluded.some((item) => /CRM integration \(not selected\)/.test(item)));
  assert.equal(view.readiness.scopeIncluded.length, 2);
  assert.equal(view.readiness.levelLabel, "High");
  assert.ok(view.readiness.risks.length >= 1);
  assert.ok(view.readiness.prerequisites.length >= 3);
  assert.ok(view.assumptions.length >= 2);

  // Milestones and success criteria carry human-readable dates/labels.
  assert.ok(view.milestones.length >= 3);
  assert.ok(view.milestones.every((milestone) => milestone.title.length > 0));
  assert.ok(view.milestones.some((milestone) => milestone.phaseTitle === "Pilot and launch"));
  assert.ok(view.successCriteria.length >= 3);
  assert.ok(view.successCriteria.some((criterion) => criterion.serviceName === "WhatsApp lead qualification & follow-up"));
});

test("canceled tasks are excluded from progress while done/todo/doing are counted", () => {
  const { project } = customProject({ acceptedIds: ["lead-qualification"] });
  // Mark: first two tasks done, third canceled, remaining todo.
  const phases = project.phases.map((phase) => ({
    ...phase,
    tasks: phase.tasks.map((task) => ({ ...task })),
  }));
  const flat = phases.flatMap((phase) => phase.tasks);
  phases[0].tasks[0] = { ...phases[0].tasks[0], status: "done", completedAt: NOW };
  phases[0].tasks[1] = { ...phases[0].tasks[1], status: "done", completedAt: NOW };
  phases[0].tasks[2] = { ...phases[0].tasks[2], status: "canceled", completedAt: null };
  const updated: ApprovedProjectSnapshot = { ...project, phases };
  assert.equal(approvedProjectSnapshotSchema.safeParse(updated).success, true);

  const view = buildDashboardView(updated);
  const total = flat.length - 1;
  assert.equal(view.progress.completed, 2);
  assert.equal(view.progress.canceled, 1);
  assert.equal(view.progress.total, total);
  assert.equal(view.progress.remaining, total - 2);
  assert.equal(view.progress.percent, Math.round((2 / total) * 100));
  assert.equal(view.progressSummary, `2 of ${total} tasks done`);

  // Phases that contain only canceled/todo tasks still compute cleanly.
  const firstPhaseCanceled = {
    ...updated,
    phases: updated.phases.map((phase, index) =>
      index === 0
        ? { ...phase, tasks: phase.tasks.map((task) => ({ ...task, status: "canceled" as const, completedAt: null })) }
        : phase,
    ),
  };
  assert.equal(approvedProjectSnapshotSchema.safeParse(firstPhaseCanceled).success, true);
  const canceledView = buildDashboardView(firstPhaseCanceled);
  assert.equal(canceledView.phases[0].progress.total, 0);
  assert.equal(canceledView.phases[0].progress.percent, null);
  assert.equal(canceledView.phases[0].progress.canceled, updated.phases[0].tasks.length);
  assert.equal(canceledView.phases[0].progressSummary, "No active tasks");
});

test("zero tasks yields percent null and 'No tasks yet' instead of 0% or NaN", async () => {
  const { project, snapshot } = customProject({
    brief: (brief) => ({
      ...brief,
      roadmap: {
        ...brief.roadmap,
        phases: brief.roadmap.phases.map((phase) => ({ ...phase, tasks: [] })),
      },
    }),
  });
  const empty = { ...project, approvedBrief: snapshot };
  assert.equal(approvedProjectSnapshotSchema.safeParse(empty).success, true);

  const storage = createMemoryStorage();
  writeStoredProject(storage, empty, NOW, USER_A);
  const loaded = await loadDashboardProject(USER_A, storage);
  assert.ok(loaded);
  const view = buildDashboardView(loaded);
  assert.deepEqual(view.progress, { total: 0, completed: 0, remaining: 0, canceled: 0, percent: null });
  assert.equal(view.hasTasks, false);
  assert.equal(view.progressPercentLabel, "No tasks yet");
  assert.equal(view.progressSummary, "No tasks yet");
  assert.equal(view.progressAriaLabel, "No tasks yet; progress cannot be calculated");
  assert.equal(view.phases.every((phase) => phase.tasks.length === 0 && phase.progressSummary === "No active tasks"), true);
  // Pure helpers agree with the view.
  assert.equal(progressPercentLabelFor(computeProjectProgress([])), "No tasks yet");
  assert.equal(progressSummaryFor(computeProjectProgress([])), "No tasks yet");
  assert.equal(computeProjectProgress([]).percent, null);
});

test("missing project returns null (empty state), corrupt project throws (error state)", async () => {
  const storage = createMemoryStorage();
  assert.equal(await loadDashboardProject(USER_A, storage), null);

  storage.setItem(dashboardProjectStorageKey(USER_A), JSON.stringify({ namespace: "amo-2027", version: 1, userId: USER_A, savedAt: NOW, data: { id: "nope" } }));
  await assert.rejects(loadDashboardProject(USER_A, storage), (error: unknown) => {
    assert.ok(error instanceof DashboardDataError);
    assert.equal(error.code, "CORRUPT_PROJECT");
    return true;
  });

  // Wrong storage version -> corrupt, not a silent parse of stale data.
  storage.setItem(dashboardProjectStorageKey(USER_A), JSON.stringify({ namespace: "amo-2027", version: 2, userId: USER_A, savedAt: NOW, data: {} }));
  await assert.rejects(loadDashboardProject(USER_A, storage), (error: unknown) => {
    assert.ok(error instanceof DashboardDataError);
    assert.equal(error.code, "CORRUPT_PROJECT");
    return true;
  });

  // No storage at all (SSR / blocked) -> storage error, not a crash.
  await assert.rejects(loadDashboardProject(USER_A, { getItem: () => { throw new Error("blocked"); }, setItem() {}, removeItem() {} }), (error: unknown) => {
    assert.ok(error instanceof DashboardDataError);
    assert.equal(error.code, "STORAGE_UNAVAILABLE");
    return true;
  });
});

test("resetDemoData clears the draft and project so a corrupt demo can recover", async () => {
  const storage = createMemoryStorage();
  const gateway = makeGateway(storage);
  await approveJourney(gateway, ["lead-qualification"]);
  assert.ok(storage.getItem(wizardDraftStorageKey(USER_A)));
  assert.ok(storage.getItem(dashboardProjectStorageKey(USER_A)));
  resetDemoData(USER_A, storage);
  assert.equal(storage.getItem(wizardDraftStorageKey(USER_A)), null);
  assert.equal(storage.getItem(dashboardProjectStorageKey(USER_A)), null);
  assert.equal(await loadDashboardProject(USER_A, storage), null);

  await assert.rejects(
    loadDashboardProject(USER_A, {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {},
      removeItem() {
        throw new Error("blocked");
      },
    }),
    (error: unknown) => error instanceof DashboardDataError && error.code === "STORAGE_UNAVAILABLE",
  );
});

test("unknown service ids degrade to readable labels instead of crashing the dashboard", () => {
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  const baseRecommendations = decideProposals(createDemoProposals(), []);
  const customRecommendation = {
    ...baseRecommendations[0],
    serviceId: "custom-listing-concierge",
    decision: "accepted" as const,
  };
  const recommendations = [...baseRecommendations.filter((item) => item.decision === "rejected"), customRecommendation];
  const baseBrief = buildStrategyBrief({
    profile,
    diagnostics,
    recommendations: decideProposals(createDemoProposals(), ["lead-qualification"]),
  });
  const brief: StrategyBrief = {
    ...baseBrief,
    selectedServiceIds: ["custom-listing-concierge"],
    roadmap: {
      ...baseBrief.roadmap,
      phases: baseBrief.roadmap.phases.map((phase) => ({
        ...phase,
        serviceIds: ["custom-listing-concierge"],
        tasks: phase.tasks,
      })),
      successCriteria: [
        {
          id: fixedUuid(491),
          description: "Every listing question gets an answer",
          serviceId: "custom-listing-concierge",
        },
      ],
    },
  };
  assert.equal(strategyBriefSchema.safeParse(brief).success, true);
  const snapshot = buildReviewSnapshot({
    revision: 4,
    capturedAt: NOW,
    profile,
    diagnostics,
    recommendations,
    strategyBrief: brief,
  });
  let n = 1000;
  const project = buildApprovedProject(snapshot, {
    id: fixedUuid(951),
    sourceSessionId: fixedUuid(900),
    approvedAt: NOW,
    newId: () => fixedUuid(++n),
  });
  const view = buildDashboardView(project);
  assert.equal(view.selectedServices[0].serviceId, "custom-listing-concierge");
  assert.equal(view.selectedServices[0].name, "Custom listing concierge");
  assert.equal(view.selectedServices[0].summary, "");
  assert.equal(view.phases[0].services[0].name, "Custom listing concierge");
  assert.equal(view.successCriteria.some((criterion) => criterion.serviceName === "Custom listing concierge"), true);
});

test("view tolerates omitted optional dates, milestones and criteria fields", () => {
  const { project } = customProject({
    brief: (brief) => ({
      ...brief,
      roadmap: {
        ...brief.roadmap,
        phases: brief.roadmap.phases.map((phase) => ({
          ...phase,
          targetDate: undefined,
          tasks: phase.tasks.map((task) => ({ ...task, dueDate: undefined })),
        })),
        milestones: [{ id: fixedUuid(391), title: "A milestone without a date" }],
        successCriteria: [{ id: fixedUuid(491), description: "A criterion without a metric" }],
      },
    }),
  });
  const view = buildDashboardView(project);
  assert.equal(view.phases[0].targetLabel, null);
  assert.equal(view.phases[0].tasks[0].dueLabel, null);
  assert.deepEqual(view.milestones, [
    { id: fixedUuid(391), title: "A milestone without a date", description: null, targetDate: null, targetLabel: null, phaseTitle: null },
  ]);
  assert.deepEqual(view.successCriteria, [
    { id: fixedUuid(491), description: "A criterion without a metric", metric: null, target: null, serviceName: null },
  ]);
  assert.equal(view.phases[0].tasks[0].isCanceled, false);
});

test("dashboard data source boundary accepts a server-style loader with the same shape", async () => {
  const { project } = customProject({});
  const serverSource = createDashboardSource(async () => project);
  assert.equal((await serverSource.loadProject())?.id, project.id);
  const emptySource = createDashboardSource(async () => null);
  assert.equal(await emptySource.loadProject(), null);
  const failingSource = createDashboardSource(async () => {
    throw new DashboardDataError("SERVER", "Could not load your project.");
  });
  await assert.rejects(failingSource.loadProject(), (error: unknown) => error instanceof DashboardDataError && error.code === "SERVER");

  const storage = createMemoryStorage();
  const gateway = makeGateway(storage);
  const { project: committed } = await approveJourney(gateway, ["lead-qualification"]);
  const local = createLocalDashboardSource(USER_A, storage);
  assert.equal((await local.loadProject())?.id, committed.id);
});

test("approved project remains valid after demo progress and its brief is frozen", () => {
  const { project, snapshot } = customProject({});
  const progressed = simulateDemoProgress(project);
  assert.equal(approvedProjectSnapshotSchema.safeParse(progressed).success, true);
  assert.equal(progressed.approvedBrief.revision, 4);
  assert.equal(progressed.sourceRevision, 4);
  assert.deepEqual(progressed.approvedBrief, snapshot);
  // Rejected services never appear in the persisted brief or project phases.
  const view = buildDashboardView(progressed);
  assert.equal(view.selectedServices.some((service) => service.serviceId === "crm-integration"), false);
  assert.equal(
    view.phases.some((phase) => phase.services.some((service) => service.serviceId === "crm-integration")),
    false,
  );
});

test("dashboard source is scoped per signed-in user: B sees an empty project, A keeps theirs", async () => {
  const storage = createMemoryStorage();
  const gatewayA = makeGateway(storage, true, USER_A);
  const gatewayB = makeGateway(storage, true, USER_B);
  const { project } = await approveJourney(gatewayA, ["lead-qualification"]);
  // B (same browser, different account) has no project and no draft visible.
  assert.equal(await loadDashboardProject(USER_A, storage).then((p) => p?.id), project.id);
  assert.equal(await loadDashboardProject(USER_B, storage), null);
  assert.equal((await gatewayB.loadDraft()), null);

  // A's demo reset removes only A's keys; B's data stays intact.
  await gatewayB.startDraft();
  resetDemoData(USER_A, storage);
  assert.equal(await loadDashboardProject(USER_A, storage), null);
  assert.equal(storage.getItem(wizardDraftStorageKey(USER_B)) !== null, true);
  assert.equal(storage.getItem(dashboardProjectStorageKey(USER_A)), null);

  // B approving its own draft creates B's project without touching A's data.
  const draftB = await gatewayB.startDraft();
  assert.notEqual(draftB.id, undefined);
  // B can load its own draft but never A's project.
  assert.equal(await loadDashboardProject(USER_B, storage), null);
  assert.equal(storage.getItem(wizardDraftStorageKey(USER_A)), null);
});

test("buildDashboardView is pure and repeatable for the same project", async () => {
  const storage = createMemoryStorage();
  const gateway = makeGateway(storage);
  const { project } = await approveJourney(gateway, ["lead-qualification", "crm-integration", "ai-website-assistant"]);
  const first = buildDashboardView(project);
  const second = buildDashboardView(project);
  assert.deepEqual(first, second);
  assert.equal(first.selectedServices.length, 3);
  assert.equal(first.readiness.scopeIncluded.length, 3);
});

test("native dashboard rejects malformed database projects and does not fall back to demo storage", async () => {
  const { createSupabaseDashboardSource } = await import("../src/lib/amo-dashboard/data");
  const calls: string[] = [];
  const query = {
    select() { return this; },
    order() { return this; },
    limit() { return this; },
    async maybeSingle() { return { data: { approved_brief: {} }, error: null }; },
  };
  const client = { from(table: string) { calls.push(table); return query; } } as unknown as NonNullable<Parameters<typeof createSupabaseDashboardSource>[0]>;
  await assert.rejects(createSupabaseDashboardSource(client).loadProject(), { code: "CORRUPT_PROJECT" });
  assert.deepEqual(calls, ["projects"]);
});
