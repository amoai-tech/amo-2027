/**
 * AMO 2027 shared contracts — industry diagnostics (wizard step 2).
 *
 * Captures goals, pain points, existing tools, volume, budget/currency,
 * constraints, readiness inputs and explicit unknowns. Budgets are integer
 * minor units (e.g. CAD cents) so no floating-point money is stored; `null`
 * means unknown/open-ended and inverted ranges are rejected.
 *
 * No owner/auth fields: ownership is server-derived (see business-profile.ts).
 */
import {
  addContractIssue,
  LIMITS,
  mediumTextSchema,
  nonNegativeIntSchema,
  schemaVersionSchema,
  shortTextSchema,
} from "./business-profile";
import { z } from "zod";

/** Readiness level shared by diagnostics inputs and recommendation scoring. */
export const readinessLevelSchema = z.enum(["low", "medium", "high"]);
export type ReadinessLevel = z.infer<typeof readinessLevelSchema>;

/** ISO-4217 style currency code (three uppercase letters, e.g. CAD, USD). */
export const currencySchema = z
  .string()
  .regex(/^[A-Z]{3}$/, "Expected a three-letter uppercase ISO 4217 currency code");

/** Upper bound for a budget endpoint in minor units (10 billion major units). */
export const MAX_BUDGET_MINOR = 1_000_000_000_000;

/** Non-negative integer minor-unit amount (e.g. cents). */
export const budgetAmountSchema = z.number().int().min(0).max(MAX_BUDGET_MINOR);

/**
 * Budget range in integer minor units. `minMinor: null` means "no known lower
 * bound"; `maxMinor: null` means "no known upper bound"; both null means the
 * budget is unknown. A known maximum must be >= a known minimum.
 */
export const budgetSchema = z
  .object({
    currency: currencySchema,
    minMinor: budgetAmountSchema.nullable(),
    maxMinor: budgetAmountSchema.nullable(),
    notes: mediumTextSchema.optional(),
  })
  .strict()
  .superRefine((budget, ctx) => {
    if (budget.minMinor !== null && budget.maxMinor !== null && budget.maxMinor < budget.minMinor) {
      addContractIssue(ctx, ["maxMinor"], "Maximum budget must be greater than or equal to the minimum budget");
    }
  });
export type Budget = z.infer<typeof budgetSchema>;

/** Approximate enquiry/transaction volume; `null` at the call site means unknown. */
export const volumeSchema = z
  .object({
    description: shortTextSchema,
    monthlyEnquiries: nonNegativeIntSchema.optional(),
    monthlyTransactions: nonNegativeIntSchema.optional(),
  })
  .strict();
export type Volume = z.infer<typeof volumeSchema>;

/** Readiness inputs supplied by the business during diagnostics. */
export const readinessInputsSchema = z
  .object({
    level: readinessLevelSchema,
    dataMaturity: readinessLevelSchema.optional(),
    teamCapacity: readinessLevelSchema.optional(),
    processClarity: readinessLevelSchema.optional(),
    budgetConfirmed: z.boolean().optional(),
    notes: mediumTextSchema.optional(),
  })
  .strict();
export type ReadinessInputs = z.infer<typeof readinessInputsSchema>;

/**
 * Diagnostics (step 2 answer). `goals` and `painPoints` require at least one
 * entry; tools/constraints/unknowns may be empty lists. `volume: null` and a
 * budget with both endpoints `null` model "unknown" explicitly.
 */
export const diagnosticsSchema = z
  .object({
    schemaVersion: schemaVersionSchema,
    goals: z.array(mediumTextSchema).min(1).max(LIMITS.smallListItems),
    painPoints: z.array(mediumTextSchema).min(1).max(LIMITS.smallListItems),
    currentTools: z.array(shortTextSchema).max(LIMITS.smallListItems),
    volume: volumeSchema.nullable(),
    budget: budgetSchema,
    constraints: z.array(mediumTextSchema).max(LIMITS.smallListItems),
    readiness: readinessInputsSchema,
    unknowns: z.array(mediumTextSchema).max(LIMITS.smallListItems),
  })
  .strict();
export type Diagnostics = z.infer<typeof diagnosticsSchema>;
