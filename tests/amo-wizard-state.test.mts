/**
 * AMO 2027 wizard — offline tests for the draft state machine, revision
 * handling, review freezing, approval idempotency and the mock gateway
 * (localStorage) boundary.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  approvedProjectSnapshotSchema,
  computeProjectProgress,
  wizardDraftSchema,
  type ApprovedProjectSnapshot,
  type WizardDraft,
} from "../src/lib/contracts/index.ts";
import { buildRecommendationSet } from "../src/lib/amo-wizard/recommendations";
import { buildReviewSnapshot, buildStrategyBrief } from "../src/lib/amo-wizard/strategy";
import {
  createDemoDiagnostics,
  createDemoProfile,
  createDemoProposals,
  decideProposals,
  decisionsFor,
} from "../src/lib/amo-wizard/demo";
import {
  createMockWizardGateway,
  type WizardGateway,
} from "../src/lib/amo-wizard/gateway";
import { AmoWizardError } from "../src/lib/amo-wizard/errors";
import {
  createMemoryStorage,
  dashboardProjectStorageKey,
  readStoredDraft,
  readStoredProject,
  wizardDraftStorageKey,
  writeStoredProject,
  type StorageLike,
} from "../src/lib/amo-wizard/storage";
import { buildApprovedProject, simulateDemoProgress } from "../src/lib/amo-wizard/approval";
import { fixedUuid } from "../src/lib/amo-wizard/util";

const NOW = "2026-12-23T12:00:00.000Z";
const LATER = "2026-12-23T12:05:00.000Z";
const USER_A = "user-a";
const USER_B = "user-b";

function makeGateway(
  overrides: {
    userId?: string;
    now?: () => string;
    simulateProgress?: boolean;
    storage?: StorageLike;
    idBase?: number;
  } = {},
) {
  let idCounter = overrides.idBase ?? 900;
  const userId = overrides.userId ?? USER_A;
  const storage = overrides.storage ?? createMemoryStorage();
  const gateway = createMockWizardGateway({
    userId,
    storage,
    now: overrides.now ?? (() => NOW),
    createId: () => fixedUuid(++idCounter),
    simulateProgress: overrides.simulateProgress,
  });
  return { gateway, storage, userId };
}

function expectCode(code: string) {
  return (error: unknown): boolean => {
    assert.ok(error instanceof AmoWizardError, `expected AmoWizardError, got ${String(error)}`);
    assert.equal(error.code, code);
    return true;
  };
}

interface ReviewedJourney {
  draft: WizardDraft;
  brief: ReturnType<typeof buildStrategyBrief>;
  profile: ReturnType<typeof createDemoProfile>;
  diagnostics: ReturnType<typeof createDemoDiagnostics>;
  proposals: ReturnType<typeof createDemoProposals>;
}

async function prepareReviewed(
  gateway: WizardGateway,
  acceptedIds: string[],
): Promise<ReviewedJourney> {
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  const proposals = createDemoProposals();
  let draft = await gateway.startDraft();
  draft = await gateway.saveStep({
    step: 1,
    sessionId: draft.id,
    expectedRevision: draft.revision,
    answers: profile,
  });
  draft = await gateway.saveStep({
    step: 2,
    sessionId: draft.id,
    expectedRevision: draft.revision,
    answers: diagnostics,
  });
  const set = buildRecommendationSet(proposals, decisionsFor(proposals, acceptedIds)).set;
  assert.ok(set, "recommendation set should build");
  draft = await gateway.saveStep({ step: 3, sessionId: draft.id, expectedRevision: draft.revision, answers: set });
  const brief = buildStrategyBrief({
    profile,
    diagnostics,
    recommendations: decideProposals(proposals, acceptedIds),
  });
  draft = await gateway.saveStep({ step: 4, sessionId: draft.id, expectedRevision: draft.revision, answers: brief });
  draft = await gateway.prepareReview({ sessionId: draft.id, expectedRevision: draft.revision });
  return { draft, brief, profile, diagnostics, proposals };
}

// ---------------------------------------------------------------------------
// Draft lifecycle
// ---------------------------------------------------------------------------

test("gateway starts a contract-valid draft and persists it under namespaced, versioned storage", async () => {
  const { gateway, storage } = makeGateway();
  assert.equal(await gateway.loadDraft(), null);
  const draft = await gateway.startDraft();
  assert.equal(wizardDraftSchema.safeParse(draft).success, true);
  assert.equal(draft.currentStep, 1);
  assert.equal(draft.status, "draft");
  assert.equal(draft.revision, 0);
  assert.deepEqual(draft.answers, {});
  assert.deepEqual(draft.suggestions, {});
  assert.equal(draft.reviewedRevision, null);
  assert.equal(draft.reviewSnapshot, null);
  assert.equal(draft.approvedAt, null);
  assert.equal(draft.id, fixedUuid(901));

  const keys = Object.keys(storage.dump());
  assert.deepEqual(keys, [wizardDraftStorageKey(USER_A)]);
  assert.equal(wizardDraftStorageKey(USER_A), `amo-2027:wizard:draft:v1:${USER_A}`);
  const envelope = JSON.parse(storage.getItem(wizardDraftStorageKey(USER_A)) ?? "{}");
  assert.equal(envelope.namespace, "amo-2027");
  assert.equal(envelope.version, 1);
  assert.equal(envelope.userId, USER_A);
  assert.equal(envelope.savedAt, NOW);

  // Idempotent start / load: same draft, no extra session created.
  const again = await gateway.startDraft();
  assert.equal(again.id, draft.id);
  assert.equal((await gateway.loadDraft())?.id, draft.id);
  assert.equal(Object.keys(storage.dump()).length, 1);
});

test("steps must be saved in order and cannot skip ahead", async () => {
  const { gateway } = makeGateway();
  const draft = await gateway.startDraft();
  await assert.rejects(
    gateway.saveStep({
      step: 2,
      sessionId: draft.id,
      expectedRevision: draft.revision,
      answers: createDemoDiagnostics(),
    }),
    expectCode("STEP_NOT_READY"),
  );
  await assert.rejects(
    gateway.prepareReview({ sessionId: draft.id, expectedRevision: draft.revision }),
    expectCode("REVIEW_NOT_READY"),
  );
  await assert.rejects(
    gateway.approve({ sessionId: draft.id, expectedRevision: draft.revision }),
    expectCode("APPROVAL_NOT_READY"),
  );
  assert.equal((await gateway.loadDraft())?.revision, 0, "rejected saves must not mutate the draft");
});

test("saving steps 1-4 bumps the revision once per changed save and advances currentStep", async () => {
  const { gateway } = makeGateway();
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  const proposals = createDemoProposals();
  let draft = await gateway.startDraft();
  const ids: string[] = [];

  draft = await gateway.saveStep({ step: 1, sessionId: draft.id, expectedRevision: 0, answers: profile });
  ids.push(draft.id);
  assert.equal(draft.revision, 1);
  assert.equal(draft.currentStep, 2);
  assert.equal(wizardDraftSchema.safeParse(draft).success, true);

  draft = await gateway.saveStep({ step: 2, sessionId: draft.id, expectedRevision: 1, answers: diagnostics });
  assert.equal(draft.revision, 2);
  assert.equal(draft.currentStep, 3);

  const set = buildRecommendationSet(proposals, decisionsFor(proposals, ["lead-qualification"])).set;
  assert.ok(set);
  draft = await gateway.saveStep({ step: 3, sessionId: draft.id, expectedRevision: 2, answers: set });
  assert.equal(draft.revision, 3);
  assert.equal(draft.currentStep, 4, "saving step 3 opens the strategy step");
  assert.equal(draft.answers.step4, undefined, "step 4 is saved explicitly");
  assert.equal(wizardDraftSchema.safeParse(draft).success, true);

  const brief = buildStrategyBrief({
    profile,
    diagnostics,
    recommendations: decideProposals(proposals, ["lead-qualification"]),
  });
  draft = await gateway.saveStep({ step: 4, sessionId: draft.id, expectedRevision: 3, answers: brief });
  assert.equal(draft.revision, 4);
  assert.equal(draft.currentStep, 4);
  assert.equal(draft.status, "draft");
  assert.equal(wizardDraftSchema.safeParse(draft).success, true);
  assert.equal(ids.length, 1);
});

test("stale expectedRevision is rejected without overwriting a newer save", async () => {
  const { gateway } = makeGateway();
  const profile = createDemoProfile();
  let draft = await gateway.startDraft();
  draft = await gateway.saveStep({ step: 1, sessionId: draft.id, expectedRevision: 0, answers: profile });
  await assert.rejects(
    gateway.saveStep({ step: 1, sessionId: draft.id, expectedRevision: 0, answers: profile }),
    expectCode("REVISION_CONFLICT"),
  );
  assert.equal((await gateway.loadDraft())?.revision, 1);
});

test("saveStep rejects contract-invalid input and mismatched sessions", async () => {
  const { gateway } = makeGateway();
  const draft = await gateway.startDraft();

  await assert.rejects(
    gateway.saveStep({
      step: 1,
      sessionId: draft.id,
      expectedRevision: 0,
      answers: { ...createDemoProfile(), company: { ...createDemoProfile().company, website: "http://localhost/" } },
    }),
    (error: unknown) => {
      assert.ok(error instanceof AmoWizardError);
      assert.equal(error.code, "INVALID_INPUT");
      assert.ok(error.issues.some((issue) => issue.path === "company.website"));
      return true;
    },
  );

  await assert.rejects(
    gateway.saveStep({
      step: 1,
      sessionId: draft.id,
      expectedRevision: 0,
      answers: createDemoDiagnostics() as never,
    }),
    expectCode("INVALID_INPUT"),
  );

  await assert.rejects(
    gateway.saveStep({
      step: 1,
      sessionId: fixedUuid(999),
      expectedRevision: 0,
      answers: createDemoProfile(),
    }),
    expectCode("SESSION_MISMATCH"),
  );

  // Invalid budget (max < min) is rejected at the diagnostics boundary.
  const badDiagnostics = {
    ...createDemoDiagnostics(),
    budget: { currency: "CAD", minMinor: 900000, maxMinor: 100000 },
  };
  // Give the draft a saved step 1 so the step 2 precondition does not mask validation.
  const saved = await gateway.saveStep({ step: 1, sessionId: draft.id, expectedRevision: 0, answers: createDemoProfile() });
  await assert.rejects(
    gateway.saveStep({ step: 2, sessionId: saved.id, expectedRevision: saved.revision, answers: badDiagnostics }),
    expectCode("INVALID_INPUT"),
  );
  assert.equal((await gateway.loadDraft())?.revision, 1);
});

// ---------------------------------------------------------------------------
// Review freezing
// ---------------------------------------------------------------------------

test("prepareReview freezes the exact revision with accepted recommendations only, and is idempotent", async () => {
  const { gateway } = makeGateway();
  const journey = await prepareReviewed(gateway, ["lead-qualification", "viewing-scheduling"]);
  const draft = journey.draft;
  assert.equal(draft.status, "review");
  assert.equal(draft.currentStep, 4);
  assert.equal(draft.revision, 4);
  assert.equal(draft.reviewedRevision, 4);
  assert.ok(draft.reviewSnapshot);
  assert.equal(draft.reviewSnapshot.revision, 4);
  assert.equal(draft.reviewSnapshot.recommendations.length, 2);
  assert.equal(draft.reviewSnapshot.recommendations.every((item) => item.decision === "accepted"), true);
  assert.deepEqual(
    draft.reviewSnapshot.recommendations.map((item) => item.serviceId),
    ["lead-qualification", "viewing-scheduling"],
  );
  assert.equal(
    draft.reviewSnapshot.recommendations.some((item) => item.serviceId === "crm-integration"),
    false,
    "rejected services must not enter the review snapshot",
  );
  assert.deepEqual(draft.reviewSnapshot.strategyBrief, journey.brief);
  assert.deepEqual(draft.reviewSnapshot.profile, journey.profile);
  assert.deepEqual(draft.reviewSnapshot.diagnostics, journey.diagnostics);
  assert.equal(wizardDraftSchema.safeParse(draft).success, true);

  // Retry / double-click: same revision, same snapshot, same capturedAt.
  const again = await gateway.prepareReview({ sessionId: draft.id, expectedRevision: draft.revision });
  assert.equal(again.revision, draft.revision);
  assert.equal(again.reviewSnapshot?.capturedAt, NOW);
  assert.deepEqual(again, draft);
});

test("saving a changed earlier step drops stale downstream answers and invalidates the review", async () => {
  const { gateway } = makeGateway();
  const journey = await prepareReviewed(gateway, ["lead-qualification"]);
  const draft = journey.draft;

  const changedDiagnostics = {
    ...journey.diagnostics,
    goals: [...journey.diagnostics.goals, "Keep agents focused on ready buyers"],
  };
  const next = await gateway.saveStep({
    step: 2,
    sessionId: draft.id,
    expectedRevision: draft.revision,
    answers: changedDiagnostics,
  });
  assert.equal(next.revision, 5, "revision bumps once for the changed save");
  assert.equal(next.currentStep, 3, "the user is returned to the stage after the edited one");
  assert.equal(next.status, "draft");
  assert.equal(next.reviewedRevision, null);
  assert.equal(next.reviewSnapshot, null);
  assert.equal(next.approvedAt, null);
  assert.deepEqual(next.answers.step1, journey.profile);
  assert.deepEqual(next.answers.step2, changedDiagnostics);
  assert.equal(next.answers.step3, undefined, "stale recommendations are dropped");
  assert.equal(next.answers.step4, undefined, "stale brief is dropped");
  assert.equal(wizardDraftSchema.safeParse(next).success, true);
  await assert.rejects(
    gateway.saveStep({
      step: 4,
      sessionId: next.id,
      expectedRevision: next.revision,
      answers: journey.brief,
    }),
    expectCode("STEP_NOT_READY"),
    "step 4 cannot be saved before fresh recommendations are chosen",
  );
  await assert.rejects(
    gateway.prepareReview({ sessionId: next.id, expectedRevision: next.revision }),
    expectCode("REVIEW_NOT_READY"),
  );
  assert.equal((await gateway.loadDraft())?.revision, 5);
});

test("saving an unchanged earlier step preserves downstream answers and the frozen review", async () => {
  const { gateway } = makeGateway();
  const journey = await prepareReviewed(gateway, ["lead-qualification"]);
  const draft = journey.draft;
  const next = await gateway.saveStep({
    step: 1,
    sessionId: draft.id,
    expectedRevision: draft.revision,
    answers: journey.profile,
  });
  assert.equal(next.revision, draft.revision);
  assert.equal(next.status, "review");
  assert.equal(next.reviewedRevision, 4);
  assert.deepEqual(next.reviewSnapshot, draft.reviewSnapshot);
  assert.deepEqual(next.answers, draft.answers);
  assert.equal(wizardDraftSchema.safeParse(next).success, true);
});

test("saving a changed step 4 invalidates the review and a new review freezes the new revision", async () => {
  const { gateway } = makeGateway();
  const journey = await prepareReviewed(gateway, ["lead-qualification"]);
  const draft = journey.draft;
  const changedBrief = { ...journey.brief, nextAction: "Review qualification questions with the agent team" };
  const edited = await gateway.saveStep({
    step: 4,
    sessionId: draft.id,
    expectedRevision: draft.revision,
    answers: changedBrief,
  });
  assert.equal(edited.revision, 5);
  assert.equal(edited.currentStep, 4);
  assert.equal(edited.status, "draft");
  assert.equal(edited.reviewedRevision, null);
  assert.equal(edited.reviewSnapshot, null);
  assert.deepEqual(edited.answers.step4, changedBrief);
  assert.equal(wizardDraftSchema.safeParse(edited).success, true);

  const rereviewed = await gateway.prepareReview({ sessionId: edited.id, expectedRevision: 5 });
  assert.equal(rereviewed.status, "review");
  assert.equal(rereviewed.reviewedRevision, 5);
  assert.equal(rereviewed.reviewSnapshot?.revision, 5);
  assert.equal(rereviewed.reviewSnapshot?.strategyBrief.nextAction, "Review qualification questions with the agent team");
  assert.equal(wizardDraftSchema.safeParse(rereviewed).success, true);
});

// ---------------------------------------------------------------------------
// Approval
// ---------------------------------------------------------------------------

test("approval refuses unreviewed drafts and stale revisions", async () => {
  const { gateway } = makeGateway();
  const draft = await gateway.startDraft();
  await assert.rejects(
    gateway.approve({ sessionId: draft.id, expectedRevision: 0 }),
    expectCode("APPROVAL_NOT_READY"),
  );

  const journey = await prepareReviewed(gateway, ["lead-qualification"]);
  await assert.rejects(
    gateway.approve({ sessionId: journey.draft.id, expectedRevision: journey.draft.revision - 1 }),
    expectCode("REVISION_CONFLICT"),
  );
  await assert.rejects(
    gateway.approve({ sessionId: fixedUuid(999), expectedRevision: journey.draft.revision }),
    expectCode("SESSION_MISMATCH"),
  );
});

test("explicit approval commits one contract-valid project with canceled exclusion and is idempotent", async () => {
  const { gateway, storage } = makeGateway();
  const journey = await prepareReviewed(gateway, ["lead-qualification", "viewing-scheduling"]);
  const draft = journey.draft;

  const project = await gateway.approve({ sessionId: draft.id, expectedRevision: draft.revision });
  assert.equal(approvedProjectSnapshotSchema.safeParse(project).success, true);
  assert.equal(project.sourceSessionId, draft.id);
  assert.equal(project.sourceRevision, draft.reviewedRevision);
  assert.equal(project.approvedAt, NOW);
  assert.equal(project.status, "active");
  assert.deepEqual(project.approvedBrief, draft.reviewSnapshot);
  assert.ok(project.name.startsWith("Harbourview Realty"));
  assert.equal(project.phases.length, journey.brief.roadmap.phases.length);
  for (const [index, phase] of project.phases.entries()) {
    const approved = journey.brief.roadmap.phases[index];
    assert.equal(phase.title, approved.title);
    assert.equal(phase.position, approved.position);
    assert.equal(phase.tasks.length, approved.tasks.length);
    assert.notEqual(phase.id, approved.id, "the DB re-issues phase ids");
  }

  // Demo progress: first task done, last task canceled; the canceled task is excluded.
  const flat = project.phases.flatMap((phase) => phase.tasks);
  assert.equal(flat[0].status, "done");
  assert.equal(flat[0].completedAt, NOW);
  assert.equal(flat[flat.length - 1].status, "canceled");
  assert.equal(flat[flat.length - 1].completedAt, null);
  assert.equal(project.phases[0].status, "in_progress");
  const progress = computeProjectProgress(project.phases);
  assert.equal(progress.completed, 1);
  assert.equal(progress.canceled, 1);
  assert.equal(progress.total, flat.length - 1);
  assert.equal(progress.percent, Math.round((1 / progress.total) * 100));

  // Draft is now approved with the same frozen revision.
  const approvedDraft = await gateway.loadDraft();
  assert.ok(approvedDraft);
  assert.equal(approvedDraft.status, "approved");
  assert.equal(approvedDraft.approvedAt, NOW);
  assert.equal(approvedDraft.revision, draft.revision);
  assert.equal(approvedDraft.reviewedRevision, draft.revision);
  assert.deepEqual(approvedDraft.reviewSnapshot, draft.reviewSnapshot);
  assert.equal(wizardDraftSchema.safeParse(approvedDraft).success, true);

  // Exactly one project persisted, under the namespaced/versioned key.
  assert.ok(storage.getItem(dashboardProjectStorageKey(USER_A)));
  const storedProject = readStoredProject(storage, USER_A);
  assert.equal(storedProject.status, "ok");
  assert.equal(storedProject.status === "ok" ? storedProject.project.id : "", project.id);

  // Retry / double-click returns the same committed project.
  const retry = await gateway.approve({ sessionId: draft.id, expectedRevision: draft.revision });
  assert.equal(retry.id, project.id);
  assert.deepEqual(retry, project);
});

test("approval recovers when the project was committed but the draft was not marked approved", async () => {
  const { gateway, storage } = makeGateway({ simulateProgress: false });
  const journey = await prepareReviewed(gateway, ["lead-qualification"]);
  const snapshot = journey.draft.reviewSnapshot;
  assert.ok(snapshot);
  const prebuilt = buildApprovedProject(snapshot, {
    id: fixedUuid(950),
    sourceSessionId: journey.draft.id,
    approvedAt: NOW,
    newId: (() => {
      let n = 1000;
      return () => fixedUuid(++n);
    })(),
  });
  writeStoredProject(storage, prebuilt, NOW, USER_A);

  const result = await gateway.approve({ sessionId: journey.draft.id, expectedRevision: journey.draft.revision });
  assert.equal(result.id, prebuilt.id);
  assert.deepEqual(result, prebuilt);
  const draft = await gateway.loadDraft();
  assert.equal(draft?.status, "approved");
});

test("an approved plan is immutable until a new plan is started", async () => {
  const { gateway, storage } = makeGateway();
  const journey = await prepareReviewed(gateway, ["lead-qualification"]);
  const draft = journey.draft;
  const project = await gateway.approve({ sessionId: draft.id, expectedRevision: draft.revision });

  await assert.rejects(
    gateway.saveStep({ step: 1, sessionId: draft.id, expectedRevision: draft.revision, answers: journey.profile }),
    expectCode("ALREADY_APPROVED"),
  );
  await assert.rejects(
    gateway.prepareReview({ sessionId: draft.id, expectedRevision: draft.revision }),
    expectCode("ALREADY_APPROVED"),
  );

  const fresh = await gateway.resetDraft();
  assert.equal(fresh.status, "draft");
  assert.equal(fresh.currentStep, 1);
  assert.equal(fresh.revision, 0);
  assert.notEqual(fresh.id, draft.id);
  assert.equal(wizardDraftSchema.safeParse(fresh).success, true);
  // Starting a new plan leaves the committed project in place for the dashboard.
  const stored = readStoredProject(storage, USER_A);
  assert.equal(stored.status, "ok");
  assert.equal(stored.status === "ok" ? stored.project.id : "", project.id);
});

// ---------------------------------------------------------------------------
// Storage failure / corruption handling
// ---------------------------------------------------------------------------

test("corrupt stored data fails closed, and resetting the draft recovers", async () => {
  const storage = createMemoryStorage({
    [wizardDraftStorageKey(USER_A)]: "{not-json",
  });
  const { gateway } = makeGateway({ storage });
  await assert.rejects(gateway.loadDraft(), expectCode("CORRUPT_STATE"));
  await assert.rejects(gateway.startDraft(), expectCode("CORRUPT_STATE"));
  const fresh = await gateway.resetDraft();
  assert.equal(fresh.status, "draft");
  assert.equal(wizardDraftSchema.safeParse(fresh).success, true);
  assert.equal((await gateway.loadDraft())?.id, fresh.id);
});

test("unsupported storage versions and schema-mismatched payloads are reported as corrupt", () => {
  const draft = {
    schemaVersion: 1,
    id: fixedUuid(900),
    currentStep: 1,
    status: "draft",
    revision: 0,
    answers: {},
    suggestions: {},
    reviewedRevision: null,
    reviewSnapshot: null,
    approvedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
  const wrongVersion = createMemoryStorage({
    [wizardDraftStorageKey(USER_A)]: JSON.stringify({ namespace: "amo-2027", version: 2, userId: USER_A, savedAt: NOW, data: draft }),
  });
  assert.equal(readStoredDraft(wrongVersion, USER_A).status, "corrupt");

  const wrongNamespace = createMemoryStorage({
    [wizardDraftStorageKey(USER_A)]: JSON.stringify({ namespace: "other", version: 1, userId: USER_A, savedAt: NOW, data: draft }),
  });
  assert.equal(readStoredDraft(wrongNamespace, USER_A).status, "corrupt");

  const badPayload = createMemoryStorage({
    [wizardDraftStorageKey(USER_A)]: JSON.stringify({ namespace: "amo-2027", version: 1, userId: USER_A, savedAt: NOW, data: { ...draft, currentStep: 3 } }),
  });
  const result = readStoredDraft(badPayload, USER_A);
  assert.equal(result.status, "corrupt");
  assert.match(result.status === "corrupt" ? result.reason : "", /does not match the current contract/);
});

test("blocked or failing storage surfaces STORAGE_UNAVAILABLE rather than throwing raw errors", async () => {
  const blockedRead: StorageLike = {
    getItem() {
      throw new Error("SecurityError");
    },
    setItem() {},
    removeItem() {},
  };
  const { gateway: blockedGateway } = makeGateway({ storage: blockedRead });
  await assert.rejects(blockedGateway.loadDraft(), expectCode("STORAGE_UNAVAILABLE"));

  const blockedWrite: StorageLike = {
    getItem() {
      return null;
    },
    setItem() {
      throw new Error("QuotaExceededError");
    },
    removeItem() {},
  };
  const { gateway: writeGateway } = makeGateway({ storage: blockedWrite });
  await assert.rejects(writeGateway.startDraft(), expectCode("STORAGE_UNAVAILABLE"));
});

test("approval rejects a corrupt saved project instead of silently overwriting it", async () => {
  const storage = createMemoryStorage();
  const { gateway } = makeGateway({ storage });
  const journey = await prepareReviewed(gateway, ["lead-qualification"]);
  storage.setItem(
    dashboardProjectStorageKey(USER_A),
    JSON.stringify({ namespace: "amo-2027", version: 1, userId: USER_A, savedAt: NOW, data: { nope: true } }),
  );
  await assert.rejects(
    gateway.approve({ sessionId: journey.draft.id, expectedRevision: journey.draft.revision }),
    expectCode("CORRUPT_STATE"),
  );
  assert.equal((await gateway.loadDraft())?.status, "review", "the draft stays in review for a safe retry");
});

test("storage is scoped per signed-in user: account B cannot see or edit account A's draft", async () => {
  const storage = createMemoryStorage();
  const a = makeGateway({ storage, userId: USER_A });
  const b = makeGateway({ storage, userId: USER_B, idBase: 1900 });

  const draftA = await a.gateway.startDraft();
  const savedA = await a.gateway.saveStep({
    step: 1,
    sessionId: draftA.id,
    expectedRevision: draftA.revision,
    answers: createDemoProfile(),
  });
  assert.equal(savedA.answers.step1?.company.name, "Harbourview Realty");

  // B starts on the same browser: no draft from A, a fresh session, own key.
  assert.equal(await b.gateway.loadDraft(), null);
  const draftB = await b.gateway.startDraft();
  assert.notEqual(draftB.id, draftA.id);
  assert.deepEqual(draftB.answers, {});
  assert.equal(draftB.revision, 0);
  assert.deepEqual(Object.keys(storage.dump()).sort(), [
    wizardDraftStorageKey(USER_A),
    wizardDraftStorageKey(USER_B),
  ].sort());

  // A's draft is untouched by B's start/save; B's edit does not leak into A.
  const savedB = await b.gateway.saveStep({
    step: 1,
    sessionId: draftB.id,
    expectedRevision: 0,
    answers: { ...createDemoProfile(), company: { ...createDemoProfile().company, name: "B Account Realty" } },
  });
  assert.equal(savedB.answers.step1?.company.name, "B Account Realty");
  const reloadedA = await a.gateway.loadDraft();
  assert.equal(reloadedA?.id, draftA.id);
  assert.equal(reloadedA?.answers.step1?.company.name, "Harbourview Realty");
  const reloadedB = await b.gateway.loadDraft();
  assert.equal(reloadedB?.id, draftB.id);
  assert.equal(reloadedB?.answers.step1?.company.name, "B Account Realty");

  // B's reset only replaces B's draft.
  const resetB = await b.gateway.resetDraft();
  assert.notEqual(resetB.id, draftB.id);
  assert.equal(resetB.answers.step1, undefined);
  assert.equal((await a.gateway.loadDraft())?.answers.step1?.company.name, "Harbourview Realty");
});

test("a stored envelope copied under another account's key fails closed as corrupt", async () => {
  const storage = createMemoryStorage();
  const a = makeGateway({ storage, userId: USER_A });
  await a.gateway.startDraft();
  const rawA = storage.getItem(wizardDraftStorageKey(USER_A));
  assert.ok(rawA);
  // Attacker/user copies A's envelope under B's key without changing the payload.
  storage.setItem(wizardDraftStorageKey(USER_B), rawA);
  const readB = readStoredDraft(storage, USER_B);
  assert.equal(readB.status, "corrupt");
  assert.match(readB.status === "corrupt" ? readB.reason : "", /different account/);
  // A's own value is still readable; legacy unscoped keys are ignored.
  assert.equal(readStoredDraft(storage, USER_A).status, "ok");
  assert.equal(readStoredDraft(createMemoryStorage({ "amo-2027:wizard:draft:v1": rawA }), USER_A).status, "missing");
});

test("simulated demo progress is contract-valid on its own and leaves zero-task projects alone", () => {
  const journeyRecommendations = decideProposals(createDemoProposals(), ["lead-qualification"]);
  const brief = buildStrategyBrief({
    profile: createDemoProfile(),
    diagnostics: createDemoDiagnostics(),
    recommendations: journeyRecommendations,
  });
  const snapshot = {
    schemaVersion: 1 as const,
    revision: 4,
    capturedAt: NOW,
    profile: createDemoProfile(),
    diagnostics: createDemoDiagnostics(),
    recommendations: journeyRecommendations.filter((item) => item.decision === "accepted"),
    strategyBrief: brief,
  };
  const project = buildApprovedProject(snapshot, {
    id: fixedUuid(950),
    sourceSessionId: fixedUuid(900),
    approvedAt: NOW,
    newId: (() => {
      let n = 1000;
      return () => fixedUuid(++n);
    })(),
  });
  const withProgress = simulateDemoProgress(project);
  assert.equal(approvedProjectSnapshotSchema.safeParse(withProgress).success, true);
  // Running the simulation twice is stable (idempotent demo state).
  assert.deepEqual(simulateDemoProgress(withProgress), withProgress);

  // A project whose approved roadmap has no tasks is left untouched (percent stays null downstream).
  const emptyBrief = {
    ...brief,
    roadmap: {
      ...brief.roadmap,
      phases: brief.roadmap.phases.map((phase) => ({ ...phase, tasks: [] })),
    },
  };
  const emptySnapshot = buildReviewSnapshot({
    revision: 4,
    capturedAt: NOW,
    profile: createDemoProfile(),
    diagnostics: createDemoDiagnostics(),
    recommendations: journeyRecommendations,
    strategyBrief: emptyBrief,
  });
  const emptyProject: ApprovedProjectSnapshot = buildApprovedProject(emptySnapshot, {
    id: fixedUuid(952),
    sourceSessionId: fixedUuid(900),
    approvedAt: NOW,
    newId: (() => {
      let n = 2000;
      return () => fixedUuid(++n);
    })(),
  });
  assert.equal(approvedProjectSnapshotSchema.safeParse(emptyProject).success, true);
  assert.deepEqual(simulateDemoProgress(emptyProject), emptyProject);
  const progress = computeProjectProgress(emptyProject.phases);
  assert.equal(progress.total, 0);
  assert.equal(progress.percent, null);
});


test("native gateway rejects stale revisions and malformed RPC responses without fallback writes", async () => {
  const { createSupabaseWizardGateway } = await import("../src/lib/amo-wizard/supabase-gateway");
  const calls: string[] = [];
  const client = {
    async rpc(name: string) {
      calls.push(name);
      return name === "start_wizard"
        ? { data: {}, error: null }
        : { data: null, error: { code: "AMO03" } };
    },
  } as unknown as NonNullable<Parameters<typeof createSupabaseWizardGateway>[0]>;
  const gateway = createSupabaseWizardGateway(client);
  await assert.rejects(gateway.startDraft(), expectCode("CORRUPT_STATE"));
  await assert.rejects(gateway.prepareReview({ sessionId: fixedUuid(900), expectedRevision: 1 }), expectCode("REVISION_CONFLICT"));
  assert.deepEqual(calls, ["start_wizard", "prepare_review"]);
});
