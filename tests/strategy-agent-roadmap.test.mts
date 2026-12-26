/**
 * AMO 2027 — offline tests for strategy brief/roadmap generation, workspace
 * invalidation and safe tool errors.
 *
 * No network, paid inference or database: tools run against an in-memory store
 * and `globalThis.fetch` is replaced with a throwing guard by the helpers.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { roadmapSchema, strategyBriefSchema } from "../src/lib/contracts/index.ts";
import { strategyTools } from "../src/mastra/tools/strategy-tools.ts";
import {
  REAL_ESTATE_SERVICE_ORDER,
  USER_A,
  assertNoDecisionOrOwnerKeys,
  collectKeys,
  contextFor,
  execTool,
  newStore,
  readState,
  realEstateInputs,
  seedWorkspace,
} from "./fixtures/strategy/helpers.mts";

test("brief and roadmap validate against contracts, reference only selected services and never auto-approve", async () => {
  const store = newStore();
  const requestContext = await seedWorkspace(store);
  const { profile, diagnostics } = realEstateInputs();
  await execTool(strategyTools.recommendServices, {}, requestContext);

  const selected = ["whatsapp-lead-qualification", "appointment-scheduling"];
  const result = await execTool(strategyTools.generateStrategyBrief, { selectedServiceIds: selected }, requestContext);
  assert.equal(result.ok, true);
  assert.equal(result.status, "draft");
  assert.equal(result.approvalRequired, true);

  // Outputs parse against the shared contracts.
  assert.equal(strategyBriefSchema.safeParse(result.strategyBrief).success, true);
  assert.equal(roadmapSchema.safeParse(result.roadmap).success, true);
  assert.deepEqual(result.strategyBrief.roadmap, result.roadmap);
  assert.deepEqual(result.strategyBrief.selectedServiceIds, selected);
  assert.deepEqual(result.selectedServiceIds, selected);

  const roadmap = result.roadmap;
  assert.equal(roadmap.phases.length, 2);
  assert.deepEqual(roadmap.phases.map((phase: Record<string, any>) => phase.position), [1, 2]);
  assert.deepEqual(roadmap.phases.map((phase: Record<string, any>) => phase.title), [
    "Discovery and foundation",
    "Pilot and launch",
  ]);
  assert.deepEqual(roadmap.phases[0].serviceIds, ["whatsapp-lead-qualification"]);
  assert.deepEqual(roadmap.phases[1].serviceIds, ["whatsapp-lead-qualification", "appointment-scheduling"]);

  for (const phase of roadmap.phases as Array<Record<string, any>>) {
    assert.equal(phase.status, "planned");
    phase.tasks.forEach((task: Record<string, any>, index: number) => {
      assert.equal(task.position, index + 1);
      assert.equal(task.status, "todo");
      assert.equal("completedAt" in task ? task.completedAt : null, null);
      assert.equal(typeof task.title, "string");
      assert.ok(task.title.length <= 200);
    });
    for (const serviceId of phase.serviceIds ?? []) {
      assert.ok(selected.includes(serviceId), `phase references unselected service ${serviceId}`);
    }
  }
  for (const milestone of roadmap.milestones as Array<Record<string, any>>) {
    assert.ok(roadmap.phases.some((phase: Record<string, any>) => phase.id === milestone.phaseId));
  }
  for (const criterion of roadmap.successCriteria as Array<Record<string, any>>) {
    if (criterion.serviceId !== undefined) {
      assert.ok(selected.includes(criterion.serviceId), `criterion references unselected service ${criterion.serviceId}`);
    }
  }
  assert.ok(
    roadmap.phases.some((phase: Record<string, any>) =>
      (phase.tasks as Array<Record<string, any>>).some((task) => /viewing/i.test(task.title)),
    ),
  );

  // The brief is a draft: no decision, acceptance, approval or review state.
  assertNoDecisionOrOwnerKeys(result.strategyBrief, "strategy brief");
  const briefKeys = collectKeys(result.strategyBrief);
  for (const key of ["decision", "accepted", "approvedAt", "reviewSnapshot", "reviewedRevision"]) {
    assert.equal(briefKeys.has(key), false, `brief must not contain ${key}`);
  }
  assert.match(result.strategyBrief.nextAction, /^Review and approve this roadmap/);
  assert.match(result.strategyBrief.executiveSummary, /draft roadmap/i);
  assert.ok(
    result.strategyBrief.readiness.prerequisites.includes(
      "Agency owner confirms the selected services and approves the reviewed roadmap",
    ),
  );
  assert.ok(result.strategyBrief.readiness.scope.excluded.includes("Automatic approval or purchase of any service"));
  assert.equal(result.strategyBrief.readiness.scope.included.includes("AI website assistant"), false);

  // Persisted workspace keeps proposals undecided and only a draft brief.
  const state = await readState(store, USER_A);
  assert.deepEqual(state?.strategyBrief, result.strategyBrief);
  assert.deepEqual(state?.selectedServiceIds, selected);
  for (const recommendation of state?.recommendations ?? []) {
    assert.equal("decision" in recommendation, false);
  }
  assertNoDecisionOrOwnerKeys(state, "workspace state");

  // Re-running keeps the same structure/selection (clock dates may advance).
  const second = await execTool(strategyTools.generateStrategyBrief, { selectedServiceIds: selected }, requestContext);
  assert.equal(second.ok, true);
  assert.equal(second.status, "draft");
  assert.deepEqual(second.strategyBrief.selectedServiceIds, selected);
  assert.deepEqual(
    second.roadmap.phases.map((phase: Record<string, any>) => ({
      position: phase.position,
      title: phase.title,
      serviceIds: phase.serviceIds,
    })),
    roadmap.phases.map((phase: Record<string, any>) => ({
      position: phase.position,
      title: phase.title,
      serviceIds: phase.serviceIds,
    })),
  );
  assert.deepEqual(second.strategyBrief.readiness, result.strategyBrief.readiness);
  assert.equal(second.strategyBrief.nextAction, result.strategyBrief.nextAction);
  assert.equal((await execTool(strategyTools.getBusinessProfile, {}, requestContext)).hasStrategyBrief, true);
});

test("three or more services (or a phase-3 service) produce a three-phase roadmap covering every selected service", async () => {
  const store = newStore();
  const requestContext = await seedWorkspace(store);
  await execTool(strategyTools.recommendServices, {}, requestContext);

  const selected = ["whatsapp-lead-qualification", "appointment-scheduling", "ai-website-assistant"];
  const result = await execTool(strategyTools.generateStrategyBrief, { selectedServiceIds: selected }, requestContext);
  assert.equal(result.ok, true);
  assert.equal(roadmapSchema.safeParse(result.roadmap).success, true);
  assert.equal(strategyBriefSchema.safeParse(result.strategyBrief).success, true);
  assert.equal(result.roadmap.phases.length, 3);
  assert.deepEqual(result.roadmap.phases.map((phase: Record<string, any>) => phase.position), [1, 2, 3]);

  // Every selected service is scheduled in at least one phase; no other service is.
  const referenced = new Set<string>();
  for (const phase of result.roadmap.phases as Array<Record<string, any>>) {
    for (const serviceId of phase.serviceIds ?? []) referenced.add(serviceId);
  }
  assert.deepEqual([...referenced].sort(), [...selected].sort());
  for (const criterion of result.roadmap.successCriteria as Array<Record<string, any>>) {
    if (criterion.serviceId !== undefined) assert.ok(selected.includes(criterion.serviceId));
  }

  // A phase-3-only selection still gets a valid 3-phase plan and only references that service.
  const dashboardStore = newStore();
  const dashboardContext = await seedWorkspace(dashboardStore);
  await execTool(strategyTools.recommendServices, {}, dashboardContext);
  const dashboard = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["performance-dashboard"] },
    dashboardContext,
  );
  assert.equal(dashboard.ok, true);
  assert.equal(dashboard.roadmap.phases.length, 3);
  assert.equal(strategyBriefSchema.safeParse(dashboard.strategyBrief).success, true);
  assert.deepEqual(dashboard.strategyBrief.selectedServiceIds, ["performance-dashboard"]);
  const dashboardReferenced = new Set<string>();
  for (const phase of dashboard.roadmap.phases as Array<Record<string, any>>) {
    for (const serviceId of phase.serviceIds ?? []) dashboardReferenced.add(serviceId);
  }
  assert.deepEqual([...dashboardReferenced], ["performance-dashboard"]);
});

test("saving a profile or diagnostics invalidates derived recommendations and draft briefs", async () => {
  const store = newStore();
  const requestContext = await seedWorkspace(store);
  await execTool(strategyTools.recommendServices, {}, requestContext);
  const brief = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["whatsapp-lead-qualification"] },
    requestContext,
  );
  assert.equal(brief.ok, true);

  // Updating the profile clears derived artifacts.
  const { profile, diagnostics } = realEstateInputs();
  const updatedProfile = await execTool(
    strategyTools.updateBusinessProfile,
    { profile: { ...profile, company: { ...profile.company, name: "Harbourview Realty (updated)" } } },
    requestContext,
  );
  assert.equal(updatedProfile.ok, true);
  const afterProfileUpdate = await readState(store, USER_A);
  assert.deepEqual(afterProfileUpdate?.recommendations, []);
  assert.deepEqual(afterProfileUpdate?.selectedServiceIds, []);
  assert.equal(afterProfileUpdate?.strategyBrief, null);

  // A stale selection cannot build a brief before fresh recommendations exist.
  const stale = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["whatsapp-lead-qualification"] },
    requestContext,
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.error.code, "RECOMMENDATIONS_REQUIRED");

  // Re-run recommendations, build a draft, then invalidate via diagnostics.
  assert.equal((await execTool(strategyTools.recommendServices, {}, requestContext)).ok, true);
  assert.equal(
    (
      await execTool(
        strategyTools.generateStrategyBrief,
        { selectedServiceIds: ["whatsapp-lead-qualification"] },
        requestContext,
      )
    ).ok,
    true,
  );
  const updatedDiagnostics = await execTool(
    strategyTools.saveDiagnostics,
    { diagnostics: { ...diagnostics, goals: ["Stop losing WhatsApp enquiries", "Show viewing availability online"] } },
    requestContext,
  );
  assert.equal(updatedDiagnostics.ok, true);
  const afterDiagnosticsUpdate = await readState(store, USER_A);
  assert.deepEqual(afterDiagnosticsUpdate?.recommendations, []);
  assert.equal(afterDiagnosticsUpdate?.strategyBrief, null);
});

test("tool errors are safe, typed values (no stack traces, credentials or foreign user data)", async () => {
  const store = newStore();
  const requestContext = contextFor(store);

  const noUser = await execTool(strategyTools.getBusinessProfile, {});
  assert.equal(noUser.ok, false);
  assert.equal(noUser.error.code, "UNAUTHENTICATED");
  assert.equal("stack" in noUser, false);
  assert.equal(JSON.stringify(noUser).includes("Error:"), false);

  const catalog = await execTool(strategyTools.getServiceCatalog, {}, requestContext);
  assert.equal(catalog.ok, true);
  assert.deepEqual(
    catalog.services.map((service: Record<string, any>) => service.id),
    REAL_ESTATE_SERVICE_ORDER,
  );

  const noProfile = await execTool(
    strategyTools.generateStrategyBrief,
    { selectedServiceIds: ["whatsapp-lead-qualification"] },
    requestContext,
  );
  assert.equal(noProfile.ok, false);
  assert.equal(noProfile.error.code, "PROFILE_REQUIRED");
  assert.equal(JSON.stringify(noProfile).includes(USER_A), false);
});
