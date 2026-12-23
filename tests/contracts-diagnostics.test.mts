/**
 * AMO-74 contract tests — Diagnostics (step 2) contract tests: required fields, budget/currency, readiness, unknowns and bounds.
 *
 * Offline and deterministic; run with `npm test` (tsx --test tests/*.test.mts).
 */
import { test } from "node:test";
import {
  diagnosticsSchema,
} from "../src/lib/contracts/index.ts";
import { expectValid, expectInvalid, id, type Loose } from "./fixtures/contracts/common.mts";
import { makeRestaurantDiagnostics, makeRealEstateDiagnostics } from "./fixtures/contracts/profiles.mts";

test("diagnostics validate goals, pain, tools, budget/currency, readiness and unknowns", () => {
  expectValid(diagnosticsSchema, makeRestaurantDiagnostics(), "restaurant diagnostics");
  expectValid(diagnosticsSchema, makeRealEstateDiagnostics(), "real-estate diagnostics");

  const emptyGoals = { ...makeRestaurantDiagnostics(), goals: [] };
  expectInvalid(diagnosticsSchema, emptyGoals, "empty goals", "goals");

  const emptyPain = { ...makeRestaurantDiagnostics(), painPoints: [] };
  expectInvalid(diagnosticsSchema, emptyPain, "empty painPoints", "painPoints");

  const missingReadiness: Loose = { ...makeRestaurantDiagnostics() };
  delete missingReadiness.readiness;
  expectInvalid(diagnosticsSchema, missingReadiness, "missing readiness", "readiness");

  const badReadiness = { ...makeRestaurantDiagnostics(), readiness: { level: "extreme" } };
  expectInvalid(diagnosticsSchema, badReadiness, "invalid readiness level", "level");

  const missingBudget: Loose = { ...makeRestaurantDiagnostics() };
  delete missingBudget.budget;
  expectInvalid(diagnosticsSchema, missingBudget, "missing budget", "budget");

  const negativeBudget = {
    ...makeRestaurantDiagnostics(),
    budget: { currency: "CAD", minMinor: -100, maxMinor: 100000 },
  };
  expectInvalid(diagnosticsSchema, negativeBudget, "negative budget", "minMinor");

  const invertedBudget = {
    ...makeRestaurantDiagnostics(),
    budget: { currency: "CAD", minMinor: 200000, maxMinor: 100000 },
  };
  expectInvalid(diagnosticsSchema, invertedBudget, "inverted budget", "maxMinor");

  const badCurrency = {
    ...makeRestaurantDiagnostics(),
    budget: { currency: "cad", minMinor: 0, maxMinor: 100000 },
  };
  expectInvalid(diagnosticsSchema, badCurrency, "lowercase currency", "currency");

  const fractionalBudget = {
    ...makeRestaurantDiagnostics(),
    budget: { currency: "CAD", minMinor: 100.5, maxMinor: 200 },
  };
  expectInvalid(diagnosticsSchema, fractionalBudget, "fractional minor units", "minMinor");

  const missingVolume: Loose = { ...makeRestaurantDiagnostics() };
  delete missingVolume.volume;
  expectInvalid(diagnosticsSchema, missingVolume, "missing volume", "volume");

  const unknownBudget = {
    ...makeRestaurantDiagnostics(),
    budget: { currency: "USD", minMinor: null, maxMinor: null },
  };
  expectValid(diagnosticsSchema, unknownBudget, "unknown budget (both null)");

  const openEndedBudget = {
    ...makeRestaurantDiagnostics(),
    budget: { currency: "USD", minMinor: 50000, maxMinor: null },
  };
  expectValid(diagnosticsSchema, openEndedBudget, "open-ended budget");

  const nullVolume = { ...makeRestaurantDiagnostics(), volume: null };
  expectValid(diagnosticsSchema, nullVolume, "unknown volume (null)");

  const negativeVolume = {
    ...makeRestaurantDiagnostics(),
    volume: { description: "Bad count", monthlyEnquiries: -1 },
  };
  expectInvalid(diagnosticsSchema, negativeVolume, "negative volume", "monthlyEnquiries");

  const longGoal = { ...makeRestaurantDiagnostics(), goals: ["g".repeat(1001)] };
  expectInvalid(diagnosticsSchema, longGoal, "goal too long", "goals");

  expectInvalid(diagnosticsSchema, { ...makeRestaurantDiagnostics(), ownerId: id(2) }, "ownerId on diagnostics", "ownerId");
  expectInvalid(diagnosticsSchema, { ...makeRestaurantDiagnostics(), owner_id: id(2) }, "owner_id on diagnostics", "owner_id");
  expectInvalid(diagnosticsSchema, { ...makeRestaurantDiagnostics(), schemaVersion: 2 }, "diagnostics version", "schemaVersion");
});
