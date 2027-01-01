import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  emptyStrategyWorkspaceState,
  strategyWorkspaceStateSchema,
  type RecommendationSet,
  type StrategyBrief,
  type StrategyWorkspaceState,
} from "../src/lib/contracts/index.ts";
import {
  buildRecommendationSet,
} from "../src/lib/amo-wizard/recommendations.ts";
import {
  createDemoDiagnostics,
  createDemoProfile,
  createDemoProposals,
  decisionsFor,
} from "../src/lib/amo-wizard/demo.ts";
import { buildStrategyBrief } from "../src/lib/amo-wizard/strategy.ts";
import { diagnosticsToForm } from "../src/lib/amo-wizard/forms.ts";
import {
  createInitialDraft,
  saveStep,
  type StepAnswerInput,
} from "../src/lib/amo-wizard/state.ts";
import { rankServices } from "../src/mastra/strategy/ranking.ts";
import {
  acceptedServiceIds,
  applyWorkspaceStep,
  sameServiceIdSet,
  syncAiWorkspaceStep,
} from "../src/lib/amo-wizard/ai-workspace-sync.ts";
import {
  deriveWizardBrief,
  deriveWizardProposals,
} from "../src/lib/amo-wizard/ai-derived.ts";
import {
  applyBusinessContextFormSuggestion,
  applyDiagnosticsFormSuggestion,
  businessContextSuggestionLabels,
  fillBusinessContextFormParameters,
  fillDiagnosticsFormParameters,
} from "../src/lib/amo-wizard/ai-tools.ts";
import { businessContextToForm } from "../src/lib/amo-wizard/forms.ts";
import { createInMemoryStrategyWorkspaceStore } from "../src/mastra/strategy/state.ts";
import { StrategyWorkspaceConflictError } from "../src/mastra/strategy/errors.ts";
import type { StrategyWorkspaceStore } from "../src/mastra/strategy/state.ts";

const NOW = "2026-12-23T12:00:00.000Z";
const USER = "user-a";

function draftWithProfileAndDiagnostics() {
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  let draft = createInitialDraft({
    id: "00000000-0000-4000-8000-000000000001",
    now: NOW,
  });
  draft = saveStep(draft, { step: 1, answers: profile }, { now: NOW });
  draft = saveStep(draft, { step: 2, answers: diagnostics }, { now: NOW });
  return { draft, profile, diagnostics };
}

function setWith(proposals: ReturnType<typeof createDemoProposals>, accepted: string[]): RecommendationSet {
  const result = buildRecommendationSet(proposals, decisionsFor(proposals, accepted));
  assert.ok(result.set, "test recommendation set should build");
  return result.set;
}

function withStep3(proposals: ReturnType<typeof createDemoProposals>, accepted: string[]) {
  const { draft, profile, diagnostics } = draftWithProfileAndDiagnostics();
  const next = saveStep(
    draft,
    { step: 3, answers: setWith(proposals, accepted) },
    { now: NOW },
  );
  return { draft: next, profile, diagnostics };
}

test("strategy workspace contract rejects ownership fields and accepts empty state", () => {
  const empty = emptyStrategyWorkspaceState();
  assert.equal(strategyWorkspaceStateSchema.safeParse(empty).success, true);
  assert.equal(
    strategyWorkspaceStateSchema.safeParse({ ...empty, ownerId: "forged" }).success,
    false,
  );
});

test("AI service ranking supplies fresh proposals when the workspace matches saved answers", () => {
  const { draft, profile, diagnostics } = draftWithProfileAndDiagnostics();
  const aiRecommendations = rankServices(profile, diagnostics);
  const workspace: StrategyWorkspaceState = {
    ...emptyStrategyWorkspaceState(),
    revision: 1,
    profile,
    diagnostics,
    recommendations: aiRecommendations,
    updatedAt: NOW,
  };
  const derived = deriveWizardProposals(draft, workspace);
  assert.equal(derived.source, "ai");
  assert.ok(derived.proposals.some((proposal) => proposal.serviceId === "whatsapp-lead-qualification"));
  assert.equal(
    deriveWizardProposals(draft, emptyStrategyWorkspaceState()).source,
    "deterministic",
  );
});

test("saved recommendations stay authoritative after step 3", () => {
  const proposals = createDemoProposals();
  const { draft } = withStep3(proposals, ["lead-qualification"]);
  const derived = deriveWizardProposals(draft, emptyStrategyWorkspaceState());
  assert.equal(derived.source, "saved");
  assert.deepEqual(
    derived.proposals.map((proposal) => proposal.serviceId),
    proposals.map((proposal) => proposal.serviceId),
  );
});

test("AI strategy brief is used only when its selections match the saved decisions", () => {
  const proposals = createDemoProposals();
  const accepted = ["lead-qualification"];
  const { draft, profile, diagnostics } = withStep3(proposals, accepted);
  const brief = buildStrategyBrief({
    profile,
    diagnostics,
    recommendations: setWith(proposals, accepted).recommendations,
  });
  const workspace: StrategyWorkspaceState = {
    ...emptyStrategyWorkspaceState(),
    revision: 1,
    profile,
    diagnostics,
    recommendations: proposals,
    selectedServiceIds: accepted,
    strategyBrief: brief,
    updatedAt: NOW,
  };
  const fresh = deriveWizardBrief(draft, workspace);
  assert.equal(fresh.source, "ai");
  assert.equal(fresh.brief?.selectedServiceIds.join(","), "lead-qualification");

  const stale: StrategyWorkspaceState = {
    ...workspace,
    selectedServiceIds: ["viewing-scheduling"],
    strategyBrief: { ...brief, selectedServiceIds: ["viewing-scheduling"] },
  };
  const fallback = deriveWizardBrief(draft, stale);
  assert.equal(fallback.source, "deterministic");
  assert.equal(fallback.aiBriefStale, true);
});

test("sync step 1/2 updates the workspace and invalidates stale derived data", async () => {
  const store = createInMemoryStrategyWorkspaceStore();
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  const afterProfile = await syncAiWorkspaceStep(
    store,
    USER,
    { step: 1, answers: profile },
    { now: () => NOW },
  );
  assert.equal(afterProfile?.revision, 1);
  assert.deepEqual(afterProfile?.profile, profile);
  assert.equal(afterProfile?.diagnostics, null);

  const afterDiagnostics = await syncAiWorkspaceStep(
    store,
    USER,
    { step: 2, answers: diagnostics },
    { now: () => NOW },
  );
  assert.equal(afterDiagnostics?.revision, 2);
  assert.deepEqual(afterDiagnostics?.diagnostics, diagnostics);

  const changedProfile = { ...profile, industry: "Residential real-estate brokerage" };
  const afterChange = await syncAiWorkspaceStep(
    store,
    USER,
    { step: 1, answers: changedProfile },
    { now: () => NOW },
  );
  assert.equal(afterChange?.profile.industry, "Residential real-estate brokerage");
  assert.equal(afterChange?.diagnostics, null);
  assert.deepEqual(afterChange?.recommendations, []);
  assert.deepEqual(afterChange?.selectedServiceIds, []);
  assert.equal(afterChange?.strategyBrief, null);
});

test("unchanged confirmed answers do not bump the AI workspace revision", async () => {
  const store = createInMemoryStrategyWorkspaceStore();
  const profile = createDemoProfile();
  const first = await syncAiWorkspaceStep(store, USER, { step: 1, answers: profile }, { now: () => NOW });
  const second = await syncAiWorkspaceStep(store, USER, { step: 1, answers: profile }, { now: () => NOW });
  assert.equal(first?.revision, 1);
  assert.equal(second?.revision, 1);
});

test("AI recommendations and selected ids synchronize only through the approved recommendation set", async () => {
  const store = createInMemoryStrategyWorkspaceStore();
  const proposals = createDemoProposals();
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  await syncAiWorkspaceStep(store, USER, { step: 1, answers: profile }, { now: () => NOW });
  await syncAiWorkspaceStep(store, USER, { step: 2, answers: diagnostics }, { now: () => NOW });
  const current = await store.get(USER);
  assert.ok(current);
  await store.set(
    USER,
    { ...current, recommendations: proposals, selectedServiceIds: [], strategyBrief: null },
    current.revision,
  );
  const set = setWith(proposals, ["lead-qualification"]);
  const synced = await syncAiWorkspaceStep(
    store,
    USER,
    { step: 3, answers: set },
    { now: () => NOW },
  );
  assert.deepEqual(acceptedServiceIds(set), ["lead-qualification"]);
  assert.deepEqual(synced?.selectedServiceIds, ["lead-qualification"]);
  assert.deepEqual(synced?.recommendations.map((item) => item.serviceId), proposals.map((item) => item.serviceId));
  assert.equal(synced?.strategyBrief, null);

  const brief = buildStrategyBrief({
    profile,
    diagnostics,
    recommendations: setWith(proposals, ["lead-qualification"]).recommendations,
  });
  const withBrief = await syncAiWorkspaceStep(
    store,
    USER,
    { step: 4, answers: brief },
    { now: () => NOW },
  );
  assert.deepEqual(withBrief?.strategyBrief, brief);
  assert.deepEqual(withBrief?.selectedServiceIds, ["lead-qualification"]);
});

test("deterministic fallback selections do not populate an empty AI workspace", async () => {
  const store = createInMemoryStrategyWorkspaceStore();
  const proposals = createDemoProposals();
  const set = setWith(proposals, ["lead-qualification"]);
  const result = await syncAiWorkspaceStep(
    store,
    USER,
    { step: 3, answers: set },
    { now: () => NOW },
  );
  assert.equal(result, null);
  assert.equal(await store.get(USER), undefined);
});

test("a concurrent workspace write is retried, then the step is applied once", async () => {
  let state: StrategyWorkspaceState | undefined;
  let sets = 0;
  let conflicts = 0;
  const store: StrategyWorkspaceStore = {
    async get() {
      return state;
    },
    async set(_userId, next, expectedRevision) {
      sets += 1;
      if (conflicts === 0) {
        conflicts += 1;
        throw new StrategyWorkspaceConflictError();
      }
      if ((state?.revision ?? 0) !== expectedRevision) throw new StrategyWorkspaceConflictError();
      state = { ...next, revision: expectedRevision + 1 };
    },
  };
  const profile = createDemoProfile();
  const result = await syncAiWorkspaceStep(
    store,
    USER,
    { step: 1, answers: profile },
    { now: () => NOW },
  );
  assert.equal(conflicts, 1);
  assert.equal(sets, 2);
  assert.equal(result?.revision, 1);
  assert.deepEqual(state?.profile, profile);
});

test("pure step application is stable and same-id-set comparison is order independent", () => {
  const profile = createDemoProfile();
  const base: StrategyWorkspaceState = {
    ...emptyStrategyWorkspaceState(),
    revision: 0,
    profile,
    updatedAt: NOW,
  };
  const input: StepAnswerInput = { step: 1, answers: profile };
  assert.equal(applyWorkspaceStep(base, input), base);
  assert.equal(sameServiceIdSet(["a", "b"], ["b", "a"]), true);
  assert.equal(sameServiceIdSet(["a"], ["a", "b"]), false);
});

test("frontend form tools map model-friendly arrays and minor budgets into editable form values", () => {
  const profileForm = businessContextToForm(createDemoProfile());
  const nextProfile = applyBusinessContextFormSuggestion(profileForm, {
    companyName: "RE/MAX Harbour Realty (Synthetic)",
    offerings: ["Home sales", "Buyer representation"],
    objectives: ["Respond within 60 minutes"],
  });
  assert.equal(nextProfile.companyName, "RE/MAX Harbour Realty (Synthetic)");
  assert.equal(nextProfile.offerings, "Home sales\nBuyer representation");
  assert.equal(nextProfile.objectives, "Respond within 60 minutes");
  assert.equal(nextProfile.industry, profileForm.industry);
  assert.deepEqual(
    businessContextSuggestionLabels({ companyName: "X", offerings: ["A"] }),
    ["Agency name", "Services offered"],
  );

  const diagnosticsForm = diagnosticsToForm(createDemoDiagnostics());
  const nextDiagnostics = applyDiagnosticsFormSuggestion(diagnosticsForm, {
    goals: ["Respond within 60 minutes", "Qualify leads"],
    monthlyEnquiries: 120,
    budgetCurrency: "CAD",
    budgetMinMinor: 800000,
    budgetMaxMinor: 2000000,
    readinessLevel: "medium",
  });
  assert.equal(nextDiagnostics.goals, "Respond within 60 minutes\nQualify leads");
  assert.equal(nextDiagnostics.monthlyEnquiries, "120");
  assert.equal(nextDiagnostics.budgetMin, "8000");
  assert.equal(nextDiagnostics.budgetMax, "20000");
  assert.equal(nextDiagnostics.readinessLevel, "medium");
  assert.equal(nextDiagnostics.goals.length > 0, true);
});

test("frontend form schemas reject unknown/forged fields", () => {
  assert.equal(
    fillBusinessContextFormParameters.safeParse({ companyName: "X", ownerId: "forged" }).success,
    false,
  );
  assert.equal(
    fillDiagnosticsFormParameters.safeParse({ budgetMinMinor: 100, extra: true }).success,
    false,
  );
  assert.equal(
    fillDiagnosticsFormParameters.safeParse({
      budgetMinMinor: 800000,
      budgetMaxMinor: 2000000,
      budgetCurrency: "CAD",
    }).success,
    true,
  );
});

test("the wizard mounts the strategy agent chat and native form tools without an approval action", () => {
  const copilot = readFileSync(
    new URL("../src/components/amo-wizard/wizard-copilot.tsx", import.meta.url),
    "utf8",
  );
  const business = readFileSync(
    new URL("../src/components/amo-wizard/steps/business-context-step.tsx", import.meta.url),
    "utf8",
  );
  const diagnostics = readFileSync(
    new URL("../src/components/amo-wizard/steps/diagnostics-step.tsx", import.meta.url),
    "utf8",
  );
  assert.match(copilot, /CopilotChatConfigurationProvider/);
  assert.match(copilot, /agentId=\{STRATEGY_AGENT_ID\}/);
  assert.match(copilot, /CopilotPopup/);
  assert.match(copilot, /useAgentContext/);
  assert.match(copilot, /useFrontendTool/);
  assert.match(copilot, /refreshWizardAiSuggestions/);
  assert.doesNotMatch(copilot, /gateway\.approve|approve_wizard/);
  assert.match(business, /useAgentContext/);
  assert.match(business, /useFrontendTool/);
  assert.match(business, /fillBusinessContextForm/);
  assert.match(diagnostics, /fillDiagnosticsForm/);
});
