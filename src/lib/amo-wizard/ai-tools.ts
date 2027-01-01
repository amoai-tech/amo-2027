import { z } from "zod";
import { LIMITS, MAX_BUDGET_MINOR, type ReadinessLevel } from "@/lib/contracts";
import type {
  BusinessContextFormValues,
  DiagnosticsFormValues,
} from "@/lib/amo-wizard/forms";

const shortText = z.string().trim().max(LIMITS.shortText);
const mediumText = z.string().trim().max(LIMITS.mediumText);
const shortList = z.array(z.string().trim().min(1).max(LIMITS.shortText)).max(LIMITS.smallListItems);
const mediumList = z.array(z.string().trim().min(1).max(LIMITS.mediumText)).max(LIMITS.smallListItems);
const numericText = z
  .union([
    z.number().int().min(0).max(1_000_000),
    z.string().trim().regex(/^\d*$/, "Use a whole number or blank").max(10),
  ])
  .optional();
const readinessLevel = z.enum(["low", "medium", "high"]);

/**
 * Frontend tool arguments for the Business Context form. These are intentionally
 * form-shaped (not the full business-profile contract): the model can suggest
 * only the fields that should change, and the wizard still validates and marks
 * confirmation through its existing save path.
 */
export const fillBusinessContextFormParameters = z
  .object({
    companyName: shortText.optional().describe("Agency name"),
    industry: shortText.optional().describe("Industry, for example residential real estate"),
    website: z.string().trim().max(LIMITS.url).optional().describe("Public website URL"),
    description: mediumText.optional().describe("What the agency does"),
    offerings: shortList.optional().describe("Services offered, one array item per service"),
    segments: shortList.optional().describe("Client segments, one array item per segment"),
    geography: shortList.optional().describe("Service areas, one array item per area"),
    objectives: mediumList.optional().describe("Goals for the next 12 months, one array item per goal"),
  })
  .strict();
export type FillBusinessContextFormArgs = z.infer<typeof fillBusinessContextFormParameters>;

/** Frontend tool arguments for the Diagnostics form. */
export const fillDiagnosticsFormParameters = z
  .object({
    goals: mediumList.optional().describe("Goals, one array item per goal"),
    painPoints: mediumList.optional().describe("Pain points, one array item per pain point"),
    currentTools: shortList.optional().describe("Current tools, one array item per tool"),
    volumeNote: z.string().trim().max(LIMITS.shortText).optional().describe("Enquiry/transaction volume note"),
    monthlyEnquiries: numericText.describe("Monthly enquiries, whole number"),
    monthlyTransactions: numericText.describe("Monthly completed transactions, whole number"),
    budgetCurrency: z.enum(["CAD", "USD", "EUR", "GBP"]).optional().describe("Budget currency code"),
    budgetMinMinor: z
      .number()
      .int()
      .min(0)
      .max(MAX_BUDGET_MINOR)
      .nullable()
      .optional()
      .describe("Minimum budget in integer minor units (e.g. 800000 for CAD $8,000)"),
    budgetMaxMinor: z
      .number()
      .int()
      .min(0)
      .max(MAX_BUDGET_MINOR)
      .nullable()
      .optional()
      .describe("Maximum budget in integer minor units (e.g. 2000000 for CAD $20,000)"),
    constraints: mediumList.optional().describe("Constraints, one array item per constraint"),
    readinessLevel: readinessLevel.optional().describe("Overall readiness"),
    dataMaturity: readinessLevel.optional().describe("Data maturity"),
    teamCapacity: readinessLevel.optional().describe("Team capacity"),
    processClarity: readinessLevel.optional().describe("Process clarity"),
    budgetConfirmed: z.boolean().optional().describe("Whether the budget is confirmed"),
    readinessNotes: mediumText.optional().describe("Readiness notes"),
    unknowns: mediumList.optional().describe("Open questions, one array item per question"),
  })
  .strict();
export type FillDiagnosticsFormArgs = z.infer<typeof fillDiagnosticsFormParameters>;

const BUSINESS_LABELS: Record<keyof FillBusinessContextFormArgs, string> = {
  companyName: "Agency name",
  industry: "Industry",
  website: "Website",
  description: "What the agency does",
  offerings: "Services offered",
  segments: "Client segments",
  geography: "Service areas",
  objectives: "Goals",
};

const DIAGNOSTICS_LABELS: Record<keyof FillDiagnosticsFormArgs, string> = {
  goals: "Goals",
  painPoints: "Pain points",
  currentTools: "Tools",
  volumeNote: "Volume",
  monthlyEnquiries: "Monthly enquiries",
  monthlyTransactions: "Monthly transactions",
  budgetCurrency: "Budget currency",
  budgetMinMinor: "Minimum budget",
  budgetMaxMinor: "Maximum budget",
  constraints: "Constraints",
  readinessLevel: "Readiness",
  dataMaturity: "Data maturity",
  teamCapacity: "Team capacity",
  processClarity: "Process clarity",
  budgetConfirmed: "Budget confirmed",
  readinessNotes: "Readiness notes",
  unknowns: "Open questions",
};

export function businessContextSuggestionLabels(args: FillBusinessContextFormArgs): string[] {
  return (Object.keys(BUSINESS_LABELS) as Array<keyof FillBusinessContextFormArgs>)
    .filter((key) => args[key] !== undefined)
    .map((key) => BUSINESS_LABELS[key]);
}

export function diagnosticsSuggestionLabels(args: FillDiagnosticsFormArgs): string[] {
  return (Object.keys(DIAGNOSTICS_LABELS) as Array<keyof FillDiagnosticsFormArgs>)
    .filter((key) => args[key] !== undefined)
    .map((key) => DIAGNOSTICS_LABELS[key]);
}

function listText(items: ReadonlyArray<string>): string {
  return items.join("\n");
}

function majorTextFromMinor(minor: number | null): string {
  return minor === null ? "" : String(minor / 100);
}

/** Apply only the provided Business Context fields to the current form. */
export function applyBusinessContextFormSuggestion(
  current: BusinessContextFormValues,
  suggestion: FillBusinessContextFormArgs,
): BusinessContextFormValues {
  const next = { ...current };
  if (suggestion.companyName !== undefined) next.companyName = suggestion.companyName;
  if (suggestion.industry !== undefined) next.industry = suggestion.industry;
  if (suggestion.website !== undefined) next.website = suggestion.website;
  if (suggestion.description !== undefined) next.description = suggestion.description;
  if (suggestion.offerings !== undefined) next.offerings = listText(suggestion.offerings);
  if (suggestion.segments !== undefined) next.segments = listText(suggestion.segments);
  if (suggestion.geography !== undefined) next.geography = listText(suggestion.geography);
  if (suggestion.objectives !== undefined) next.objectives = listText(suggestion.objectives);
  return next;
}

function readinessText(value: ReadinessLevel | undefined): DiagnosticsFormValues["readinessLevel"] {
  return value ?? "";
}

/** Apply only the provided Diagnostics fields to the current form. */
export function applyDiagnosticsFormSuggestion(
  current: DiagnosticsFormValues,
  suggestion: FillDiagnosticsFormArgs,
): DiagnosticsFormValues {
  const next = { ...current };
  if (suggestion.goals !== undefined) next.goals = listText(suggestion.goals);
  if (suggestion.painPoints !== undefined) next.painPoints = listText(suggestion.painPoints);
  if (suggestion.currentTools !== undefined) next.currentTools = listText(suggestion.currentTools);
  if (suggestion.volumeNote !== undefined) next.volumeNote = suggestion.volumeNote;
  if (suggestion.monthlyEnquiries !== undefined) {
    next.monthlyEnquiries = String(suggestion.monthlyEnquiries);
  }
  if (suggestion.monthlyTransactions !== undefined) {
    next.monthlyTransactions = String(suggestion.monthlyTransactions);
  }
  if (suggestion.budgetCurrency !== undefined) next.budgetCurrency = suggestion.budgetCurrency;
  if (suggestion.budgetMinMinor !== undefined) {
    next.budgetMin = majorTextFromMinor(suggestion.budgetMinMinor);
  }
  if (suggestion.budgetMaxMinor !== undefined) {
    next.budgetMax = majorTextFromMinor(suggestion.budgetMaxMinor);
  }
  if (suggestion.constraints !== undefined) next.constraints = listText(suggestion.constraints);
  if (suggestion.readinessLevel !== undefined) {
    next.readinessLevel = readinessText(suggestion.readinessLevel);
  }
  if (suggestion.dataMaturity !== undefined) {
    next.dataMaturity = readinessText(suggestion.dataMaturity);
  }
  if (suggestion.teamCapacity !== undefined) {
    next.teamCapacity = readinessText(suggestion.teamCapacity);
  }
  if (suggestion.processClarity !== undefined) {
    next.processClarity = readinessText(suggestion.processClarity);
  }
  if (suggestion.budgetConfirmed !== undefined) next.budgetConfirmed = suggestion.budgetConfirmed;
  if (suggestion.readinessNotes !== undefined) next.readinessNotes = suggestion.readinessNotes;
  if (suggestion.unknowns !== undefined) next.unknowns = listText(suggestion.unknowns);
  return next;
}
