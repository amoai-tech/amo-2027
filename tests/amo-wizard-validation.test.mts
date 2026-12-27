/**
 * AMO 2027 wizard — offline tests for form validation, demo catalog,
 * recommendation decisions and strategy/review generation.
 *
 * Run with `npm test` (tsx --test tests/*.test.mts). No network, no browser.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  confirmedBusinessProfileSchema,
  recommendationDraftSchema,
  recommendationSetSchema,
  reviewSnapshotSchema,
  strategyBriefSchema,
  wizardDraftSchema,
} from "../src/lib/contracts/index.ts";
import {
  DEMO_BUSINESS_CONTEXT,
  DEMO_DIAGNOSTICS_FORM,
  budgetPreview,
  createDemoDiagnosticsForm,
  diagnosticsToForm,
  validateBusinessContext,
  validateDiagnostics,
  type DiagnosticsFormValues,
} from "../src/lib/amo-wizard/forms";
import {
  buildRecommendationProposals,
  buildRecommendationSet,
  decisionsFromRecommendationSet,
} from "../src/lib/amo-wizard/recommendations";
import { buildReviewSnapshot, buildStrategyBrief } from "../src/lib/amo-wizard/strategy";
import {
  createDemoDiagnostics,
  createDemoProfile,
  createDemoProposals,
  decideProposals,
  decisionsFor,
} from "../src/lib/amo-wizard/demo";
import { SERVICE_CATALOG, SERVICE_IDS } from "../src/lib/amo-wizard/catalog";
import { AmoWizardError } from "../src/lib/amo-wizard/errors";
import { formatBudget } from "../src/lib/amo-wizard/format";
import { fixedUuid, jsonEqual } from "../src/lib/amo-wizard/util";

function expectErrors(errors: Record<string, string>, ...keys: string[]) {
  for (const key of keys) {
    assert.ok(errors[key], `expected an error for "${key}", got ${JSON.stringify(errors)}`);
  }
}

function issuePaths(error: unknown): string[] {
  assert.ok(error instanceof AmoWizardError, "expected AmoWizardError");
  return error.issues.map((issue) => issue.path);
}

// ---------------------------------------------------------------------------
// Step 1 — business context
// ---------------------------------------------------------------------------

test("demo business context builds a fully confirmed, contract-valid profile", () => {
  const { profile, errors } = validateBusinessContext(DEMO_BUSINESS_CONTEXT);
  assert.deepEqual(errors, {});
  assert.ok(profile);
  assert.equal(profile.company.name, "Harbourview Realty");
  assert.equal(profile.company.website, "https://harbourview.example.com");
  assert.equal(profile.fieldConfirmation.companyName, "confirmed");
  assert.equal(profile.fieldConfirmation.objectives, "confirmed");
  assert.equal(profile.industry, "Residential real estate agency");
  assert.equal(profile.evidence.length, 0);
  const confirmed = confirmedBusinessProfileSchema.safeParse(profile);
  assert.equal(confirmed.success, true, "step 1 demo profile must satisfy the confirmed snapshot contract");
  assert.equal(confirmedBusinessProfileSchema.safeParse({ ...profile, fieldConfirmation: { ...profile.fieldConfirmation, objectives: "suggested" } }).success, false);
});

test("step 1 requires an agency name and rejects non-public website URLs", () => {
  const { errors } = validateBusinessContext({
    ...DEMO_BUSINESS_CONTEXT,
    companyName: "   ",
    website: "http://localhost:3000",
  });
  assert.equal(errors.companyName, "Enter the agency name.");
  assert.match(errors.website ?? "", /public web address/);

  const privateIp = validateBusinessContext({ ...DEMO_BUSINESS_CONTEXT, website: "http://192.168.1.10/" });
  assert.match(privateIp.errors.website ?? "", /public web address/);

  const noScheme = validateBusinessContext({ ...DEMO_BUSINESS_CONTEXT, website: "harbourview.example.com" });
  assert.ok(noScheme.errors.website);
});

test("blank optional step 1 fields become explicit unknowns, not invented values", () => {
  const { profile, errors } = validateBusinessContext({
    companyName: "Harbourview Realty",
    industry: "",
    website: "",
    description: "",
    offerings: "",
    segments: "",
    geography: "",
    objectives: "",
  });
  assert.deepEqual(errors, {});
  assert.ok(profile);
  assert.equal(profile.company.website, null);
  assert.equal(profile.industry, null);
  assert.deepEqual(profile.offerings, []);
  assert.equal(profile.fieldConfirmation.industry, "unknown");
  assert.equal(profile.fieldConfirmation.segments, "unknown");
  assert.equal(profile.fieldConfirmation.companyName, "confirmed");
  assert.equal(profile.unknowns.length, 5);
  assert.ok(profile.unknowns.some((item) => item.includes("Industry")));
  assert.equal(confirmedBusinessProfileSchema.safeParse(profile).success, true);
});

test("step 1 list fields split by line, trim and de-duplicate", () => {
  const { profile } = validateBusinessContext({
    ...DEMO_BUSINESS_CONTEXT,
    offerings: "Home sales\n\n  Home sales  \nBuyer representation\n",
  });
  assert.ok(profile);
  assert.deepEqual(profile.offerings, ["Home sales", "Buyer representation"]);
});

// ---------------------------------------------------------------------------
// Step 2 — diagnostics & budget
// ---------------------------------------------------------------------------

test("demo diagnostics validate with budget converted to minor units", () => {
  const { diagnostics, errors } = validateDiagnostics(DEMO_DIAGNOSTICS_FORM);
  assert.deepEqual(errors, {});
  assert.ok(diagnostics);
  assert.equal(diagnostics.budget.currency, "CAD");
  assert.equal(diagnostics.budget.minMinor, 500000);
  assert.equal(diagnostics.budget.maxMinor, 1200000);
  assert.equal(diagnostics.readiness.level, "high");
  assert.equal(diagnostics.readiness.budgetConfirmed, true);
  assert.equal(diagnostics.volume?.monthlyEnquiries, 80);
  assert.equal(diagnostics.volume?.monthlyTransactions, 6);
  assert.equal(diagnostics.goals.length, 2);
  assert.equal(diagnostics.painPoints.length, 3);
  assert.deepEqual(diagnostics.constraints, ["No CRM replacement this year"]);
  assert.deepEqual(diagnostics.unknowns, ["Weekend coverage"]);
});

test("step 2 requires at least one goal and one pain point", () => {
  const { errors } = validateDiagnostics({
    ...DEMO_DIAGNOSTICS_FORM,
    goals: "\n  \n",
    painPoints: "",
  });
  expectErrors(errors, "goals", "painPoints");
  assert.match(errors.goals, /at least one goal/i);
  assert.match(errors.painPoints, /at least one pain point/i);
});

test("budget accepts blank endpoints as unknown and rejects inverted or malformed ranges", () => {
  const unknown = validateDiagnostics({
    ...DEMO_DIAGNOSTICS_FORM,
    budgetMin: "",
    budgetMax: "",
  });
  assert.deepEqual(unknown.errors, {});
  assert.equal(unknown.diagnostics?.budget.minMinor, null);
  assert.equal(unknown.diagnostics?.budget.maxMinor, null);
  assert.equal(budgetPreview({ budgetCurrency: "CAD", budgetMin: "", budgetMax: "" }), "Budget not set yet");

  const onlyMin = validateDiagnostics({ ...DEMO_DIAGNOSTICS_FORM, budgetMin: "2500", budgetMax: "" });
  assert.equal(onlyMin.diagnostics?.budget.minMinor, 250000);
  assert.equal(onlyMin.diagnostics?.budget.maxMinor, null);

  const inverted = validateDiagnostics({ ...DEMO_DIAGNOSTICS_FORM, budgetMin: "9000", budgetMax: "5000" });
  assert.match(inverted.errors.budgetMax ?? "", /at least the minimum/);
  assert.equal(inverted.diagnostics, undefined);

  const malformed = validateDiagnostics({ ...DEMO_DIAGNOSTICS_FORM, budgetMin: "-5" });
  assert.ok(malformed.errors.budgetMin);
  const decimal = validateDiagnostics({ ...DEMO_DIAGNOSTICS_FORM, budgetMin: "5000.50", budgetMax: "" });
  assert.equal(decimal.diagnostics?.budget.minMinor, 500050);
  assert.equal(budgetPreview({ budgetCurrency: "CAD", budgetMin: "5000", budgetMax: "12000" }), "CAD $5,000 – $12,000");
});

test("volume is null when blank, and descends only from provided figures or note", () => {
  const blank = validateDiagnostics({
    ...DEMO_DIAGNOSTICS_FORM,
    volumeNote: "",
    monthlyEnquiries: "",
    monthlyTransactions: "",
  });
  assert.deepEqual(blank.errors, {});
  assert.equal(blank.diagnostics?.volume, null);

  const derived = validateDiagnostics({
    ...DEMO_DIAGNOSTICS_FORM,
    volumeNote: "",
    monthlyEnquiries: "45",
    monthlyTransactions: "",
  });
  assert.equal(derived.diagnostics?.volume?.description, "About 45 enquiries per month");
  assert.equal(derived.diagnostics?.volume?.monthlyEnquiries, 45);
  assert.equal(derived.diagnostics?.volume?.monthlyTransactions, undefined);

  const bad = validateDiagnostics({ ...DEMO_DIAGNOSTICS_FORM, monthlyEnquiries: "-3" });
  assert.ok(bad.errors.monthlyEnquiries);
});

test("readiness level is required; optional readiness fields stay absent when skipped", () => {
  const { errors } = validateDiagnostics({ ...DEMO_DIAGNOSTICS_FORM, readinessLevel: "" });
  assert.ok(errors.readinessLevel);
  const minimal = validateDiagnostics({
    ...DEMO_DIAGNOSTICS_FORM,
    readinessLevel: "low",
    dataMaturity: "",
    teamCapacity: "",
    processClarity: "",
    budgetConfirmed: false,
    readinessNotes: "",
  });
  assert.deepEqual(minimal.errors, {});
  assert.deepEqual(minimal.diagnostics?.readiness, { level: "low", budgetConfirmed: false });
});

test("diagnostics form round-trips through the contract without data loss", () => {
  const diagnostics = createDemoDiagnostics();
  const form = diagnosticsToForm(diagnostics);
  assert.deepEqual(form, createDemoDiagnosticsForm(createDemoProfile()));
  const again = validateDiagnostics(form);
  assert.ok(again.diagnostics);
  assert.equal(jsonEqual(again.diagnostics, diagnostics), true);
});

// ---------------------------------------------------------------------------
// Step 3 — proposals and explicit decisions
// ---------------------------------------------------------------------------

test("catalog exposes the four real-estate services and every proposal matches the contract", () => {
  assert.equal(SERVICE_CATALOG.length, 4);
  assert.deepEqual(
    SERVICE_CATALOG.map((entry) => entry.serviceId).sort(),
    [
      SERVICE_IDS.crmIntegration,
      SERVICE_IDS.leadQualification,
      SERVICE_IDS.viewingScheduling,
      SERVICE_IDS.websiteAssistant,
    ].sort(),
  );
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  const proposals = buildRecommendationProposals(profile, diagnostics);
  assert.equal(proposals.length, 4);
  assert.equal(new Set(proposals.map((item) => item.serviceId)).size, 4);
  for (const proposal of proposals) {
    assert.equal(recommendationDraftSchema.safeParse(proposal).success, true);
    assert.equal("decision" in proposal, false, "proposals must stay undecided");
    assert.equal(proposal.evidence.length, 0, "demo must not invent evidence");
    assert.match(proposal.rationale, /Harbourview Realty/);
  }
  // Deterministic: same inputs, same output.
  assert.equal(jsonEqual(proposals, buildRecommendationProposals(profile, diagnostics)), true);
});

test("proposal ranking responds to diagnostics keywords", () => {
  const profile = { ...createDemoProfile(), objectives: ["Answer website questions faster"] };
  const base = createDemoDiagnostics();
  const withWebsite = {
    ...base,
    goals: ["Answer website questions faster"],
    painPoints: ["Routine questions about listings fill the inbox", "Website visitors bounce"],
    currentTools: ["Website contact form"],
    constraints: [],
    unknowns: [],
  };
  const ranked = buildRecommendationProposals(profile, withWebsite).map((item) => item.serviceId);
  assert.equal(ranked[0], SERVICE_IDS.websiteAssistant, "website-related pain should rank the website assistant first");
  assert.equal(ranked.length, 4, "all services are still proposed");
});

test("recommendations require an explicit decision for every proposal", () => {
  const proposals = createDemoProposals();
  const decisions = decisionsFor(proposals, [SERVICE_IDS.leadQualification]);
  delete decisions[SERVICE_IDS.crmIntegration];
  const result = buildRecommendationSet(proposals, decisions);
  assert.equal(result.set, undefined);
  assert.ok(result.errors[`decision:${SERVICE_IDS.crmIntegration}`]);
});

test("rejecting every service cannot continue to the strategy", () => {
  const proposals = createDemoProposals();
  const result = buildRecommendationSet(proposals, decisionsFor(proposals, []));
  assert.equal(result.set, undefined);
  assert.match(result.errors._form ?? "", /Accept at least one service/);
});

test("accepting and rejecting builds a decided set; decisions round-trip to radio state", () => {
  const proposals = createDemoProposals();
  const decisions = decisionsFor(proposals, [SERVICE_IDS.leadQualification, SERVICE_IDS.viewingScheduling]);
  const result = buildRecommendationSet(proposals, decisions);
  assert.deepEqual(result.errors, {});
  assert.ok(result.set);
  assert.equal(recommendationSetSchema.safeParse(result.set).success, true);
  assert.equal(result.set.recommendations.length, 4);
  assert.equal(result.set.recommendations.filter((item) => item.decision === "accepted").length, 2);
  assert.equal(result.set.recommendations.filter((item) => item.decision === "rejected").length, 2);
  for (const item of result.set.recommendations) {
    assert.ok(item.decision === "accepted" || item.decision === "rejected");
  }
  const roundTrip = decisionsFromRecommendationSet(result.set, proposals);
  assert.deepEqual(roundTrip, decisions);
});

// ---------------------------------------------------------------------------
// Step 4 — strategy brief & review snapshot
// ---------------------------------------------------------------------------

test("strategy brief plans accepted services only and rejects services never enter the roadmap", () => {
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  const proposals = createDemoProposals();
  const recommendations = decideProposals(proposals, [SERVICE_IDS.leadQualification, SERVICE_IDS.viewingScheduling]);
  const brief = buildStrategyBrief({ profile, diagnostics, recommendations });
  assert.equal(strategyBriefSchema.safeParse(brief).success, true);
  assert.deepEqual(brief.selectedServiceIds, [SERVICE_IDS.leadQualification, SERVICE_IDS.viewingScheduling]);
  const rejectedIds = [SERVICE_IDS.websiteAssistant, SERVICE_IDS.crmIntegration];
  for (const rejectedId of rejectedIds) {
    assert.equal(brief.selectedServiceIds.includes(rejectedId), false);
    for (const phase of brief.roadmap.phases) {
      assert.equal((phase.serviceIds ?? []).includes(rejectedId), false, "rejected service must not link to a phase");
    }
    for (const criterion of brief.roadmap.successCriteria) {
      assert.notEqual(criterion.serviceId, rejectedId);
    }
  }
  // Rejected services are explicit excluded scope instead.
  assert.ok(brief.readiness.scope.excluded.some((item) => /CRM integration \(not selected\)/.test(item)));
  assert.equal(brief.readiness.scope.included.length, 2);
  // Roadmap invariants.
  assert.equal(brief.roadmap.phases.length, 3);
  assert.deepEqual(brief.roadmap.phases.map((phase) => phase.position), [1, 2, 3]);
  for (const phase of brief.roadmap.phases) {
    assert.deepEqual(phase.tasks.map((task) => task.position), phase.tasks.map((_t, index) => index + 1));
    assert.ok(phase.tasks.length > 0);
    assert.ok(phase.tasks.length <= 12);
  }
  assert.equal(brief.nextAction, brief.roadmap.phases[0].tasks[0].title);
  assert.ok(brief.roadmap.milestones.length >= 3);
  assert.ok(brief.roadmap.successCriteria.length >= 3);
  assert.ok(brief.executiveSummary.includes("Harbourview Realty"));
  assert.ok(brief.executiveSummary.includes("WhatsApp lead qualification"));
  assert.equal(brief.executiveSummary.includes("CRM integration."), false);
});

test("each single accepted service produces a valid brief (three phases, sequential tasks)", () => {
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  const proposals = createDemoProposals();
  for (const entry of SERVICE_CATALOG) {
    const recommendations = decideProposals(proposals, [entry.serviceId]);
    const brief = buildStrategyBrief({ profile, diagnostics, recommendations });
    assert.equal(strategyBriefSchema.safeParse(brief).success, true, `${entry.serviceId} brief must validate`);
    assert.deepEqual(brief.selectedServiceIds, [entry.serviceId]);
    assert.equal(brief.roadmap.phases.length, 3);
    assert.equal(brief.readiness.scope.included.length, 1);
    assert.equal(brief.roadmap.successCriteria.some((item) => item.serviceId === entry.serviceId), true);
  }
});

test("accepting all four services stays within roadmap list bounds", () => {
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  const proposals = createDemoProposals();
  const all = proposals.map((item) => item.serviceId);
  const recommendations = decideProposals(proposals, all);
  const brief = buildStrategyBrief({ profile, diagnostics, recommendations });
  assert.equal(strategyBriefSchema.safeParse(brief).success, true);
  for (const phase of brief.roadmap.phases) {
    assert.ok(phase.tasks.length <= 12, `phase ${phase.position} must hold at most 12 tasks`);
  }
  assert.ok(brief.roadmap.milestones.length <= 12);
  assert.ok(brief.readiness.prerequisites.length <= 10);
  assert.ok(brief.assumptions.length <= 15);
});

test("strategy generation refuses to run without an accepted service", () => {
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  const proposals = createDemoProposals();
  assert.throws(
    () => buildStrategyBrief({ profile, diagnostics, recommendations: decideProposals(proposals, []) }),
    (error: unknown) => error instanceof AmoWizardError && error.code === "INVALID_INPUT",
  );
});

test("readiness risks and rationale reflect reported constraints and readiness level", () => {
  const profile = createDemoProfile();
  const base = createDemoDiagnostics();
  const proposals = createDemoProposals();
  const recommendations = decideProposals(proposals, [SERVICE_IDS.crmIntegration]);
  const brief = buildStrategyBrief({
    profile,
    diagnostics: {
      ...base,
      readiness: { ...base.readiness, level: "low", teamCapacity: "low", budgetConfirmed: false },
    },
    recommendations,
  });
  assert.equal(brief.readiness.level, "low");
  assert.ok(brief.readiness.risks.some((risk) => risk.severity === "high"));
  assert.ok(brief.readiness.risks.some((risk) => /No CRM replacement/.test(risk.description)));
  assert.ok(brief.readiness.rationale.includes("budget still to confirm"));
  // CRM is accepted despite the "no CRM replacement" constraint: scope says so.
  assert.ok(brief.readiness.scope.included.some((item) => /CRM sync/.test(item)));
  assert.ok(brief.readiness.scope.excluded.includes("Replacing the existing CRM"));
});

test("review snapshot freezes accepted recommendations only at the reviewed revision", () => {
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  const proposals = createDemoProposals();
  const recommendations = decideProposals(proposals, [SERVICE_IDS.leadQualification]);
  const brief = buildStrategyBrief({ profile, diagnostics, recommendations });
  const snapshot = buildReviewSnapshot({
    revision: 4,
    capturedAt: "2026-12-23T12:00:00.000Z",
    profile,
    diagnostics,
    recommendations,
    strategyBrief: brief,
  });
  assert.equal(reviewSnapshotSchema.safeParse(snapshot).success, true);
  assert.equal(snapshot.revision, 4);
  assert.equal(snapshot.recommendations.length, 1);
  assert.equal(snapshot.recommendations[0].decision, "accepted");
  assert.equal(snapshot.recommendations.every((item) => item.decision === "accepted"), true);
  assert.deepEqual(snapshot.strategyBrief.selectedServiceIds, [SERVICE_IDS.leadQualification]);
});

test("review snapshot refuses a snapshot whose accepted services do not match the brief", () => {
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  const proposals = createDemoProposals();
  const one = decideProposals(proposals, [SERVICE_IDS.leadQualification]);
  const two = decideProposals(proposals, [SERVICE_IDS.leadQualification, SERVICE_IDS.viewingScheduling]);
  const briefForOne = buildStrategyBrief({ profile, diagnostics, recommendations: one });
  assert.throws(
    () =>
      buildReviewSnapshot({
        revision: 4,
        capturedAt: "2026-12-23T12:00:00.000Z",
        profile,
        diagnostics,
        recommendations: two,
        strategyBrief: briefForOne,
      }),
    (error: unknown) => error instanceof AmoWizardError && (error.code === "INVALID_STATE" || error.code === "REVIEW_NOT_READY"),
  );
});

test("strategy ids are deterministic across regeneration", () => {
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  const recommendations = decideProposals(createDemoProposals(), [SERVICE_IDS.leadQualification]);
  const first = buildStrategyBrief({ profile, diagnostics, recommendations });
  const second = buildStrategyBrief({ profile, diagnostics, recommendations });
  assert.equal(jsonEqual(first, second), true);
  assert.equal(first.roadmap.phases[0].id, fixedUuid(201));
});

test("formatBudget renders every endpoint combination with the currency shown once", () => {
  const cad = (minMinor: number | null, maxMinor: number | null) => ({ currency: "CAD", minMinor, maxMinor });
  assert.equal(formatBudget(cad(null, 1200000)), "Up to CAD $12,000", "max-only must not duplicate the currency symbol");
  assert.equal(formatBudget(cad(500000, null)), "From CAD $5,000");
  assert.equal(formatBudget(cad(500000, 1200000)), "CAD $5,000 – $12,000");
  assert.equal(formatBudget(cad(null, null)), "Budget not set yet");
  assert.equal(formatBudget(cad(null, 0)), "Up to CAD $0");
  // Cents are kept to two decimals; whole amounts drop them.
  assert.equal(formatBudget(cad(null, 500050)), "Up to CAD $5,000.50");
  assert.equal(formatBudget({ currency: "USD", minMinor: null, maxMinor: 500050 }), "Up to USD $5,000.50");
  // Unknown currency codes fall back to the code with no symbol duplication.
  assert.equal(formatBudget({ currency: "XYZ", minMinor: null, maxMinor: 1200000 }), "Up to XYZ 12,000");
  assert.equal(formatBudget({ currency: "XYZ", minMinor: 100000, maxMinor: null }), "From XYZ 1,000");
});

test("jsonEqual ignores object key order but keeps array order (unchanged-save detection is stable)", () => {
  assert.equal(jsonEqual({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 }), true);
  assert.equal(jsonEqual([{ a: 1, b: 2 }], [{ b: 2, a: 1 }]), true);
  assert.equal(jsonEqual({ a: 1 }, { a: 2 }), false);
  assert.equal(jsonEqual({ a: [1, 2] }, { a: [2, 1] }), false);
  assert.equal(jsonEqual(null, { a: 1 }), false);
  assert.equal(jsonEqual("text", "text"), true);
});

test("wizard draft validation accepts a prepared review built from these answers", () => {
  // Sanity-check the contract chain used by the state machine, independent of state.ts.
  const profile = createDemoProfile();
  const diagnostics = createDemoDiagnostics();
  const proposals = createDemoProposals();
  const recommendations = decideProposals(proposals, [SERVICE_IDS.leadQualification]);
  const set = buildRecommendationSet(proposals, decisionsFor(proposals, [SERVICE_IDS.leadQualification])).set;
  assert.ok(set);
  const brief = buildStrategyBrief({ profile, diagnostics, recommendations });
  const snapshot = buildReviewSnapshot({
    revision: 4,
    capturedAt: "2026-12-23T12:00:00.000Z",
    profile,
    diagnostics,
    recommendations,
    strategyBrief: brief,
  });
  const draft = {
    schemaVersion: 1,
    id: fixedUuid(900),
    currentStep: 4,
    status: "review",
    revision: 4,
    answers: { step1: profile, step2: diagnostics, step3: set, step4: brief },
    suggestions: {},
    reviewedRevision: 4,
    reviewSnapshot: snapshot,
    approvedAt: null,
    createdAt: "2026-12-23T11:00:00.000Z",
    updatedAt: "2026-12-23T12:00:00.000Z",
  };
  const parsed = wizardDraftSchema.safeParse(draft);
  assert.equal(parsed.success, true, parsed.success ? "" : JSON.stringify(parsed.error.issues));
});
