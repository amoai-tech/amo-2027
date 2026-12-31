/**
 * AMO 2027 wizard — step 2 diagnostics form <-> contract mapping and
 * validation: goals, pain points, tools, volume, budget (major units ->
 * integer minor units), constraints, readiness and explicit unknowns.
 * Re-exported from `forms.ts` so components/tests keep one import surface.
 */
import {
  budgetSchema,
  diagnosticsSchema,
  readinessLevelSchema,
  type Budget,
  type BusinessProfile,
  type Diagnostics,
  type ReadinessInputs,
  type ReadinessLevel,
  type Volume,
} from "@/lib/contracts";
import { issuesFromZod, type AmoIssue, type FormErrors } from "./errors";
import { formatBudget } from "./format";
import {
  formatLines,
  parseBudgetMajorText,
  parseLines,
  parseNonNegativeIntText,
} from "./form-primitives";
import { clip } from "./util";

// ---------------------------------------------------------------------------
// Step 2 — Diagnostics
// ---------------------------------------------------------------------------

export interface DiagnosticsFormValues {
  goals: string;
  painPoints: string;
  currentTools: string;
  volumeNote: string;
  monthlyEnquiries: string;
  monthlyTransactions: string;
  budgetCurrency: string;
  budgetMin: string;
  budgetMax: string;
  constraints: string;
  readinessLevel: ReadinessLevel | "";
  dataMaturity: ReadinessLevel | "";
  teamCapacity: ReadinessLevel | "";
  processClarity: ReadinessLevel | "";
  budgetConfirmed: boolean;
  readinessNotes: string;
  unknowns: string;
}

export const BUDGET_CURRENCIES = ["CAD", "USD", "EUR", "GBP"] as const;

/** Readiness options shared by the radio cards and selects. */
export const READINESS_LEVEL_OPTIONS: ReadonlyArray<{
  value: ReadinessLevel;
  label: string;
  description: string;
}> = [
  {
    value: "high",
    label: "High",
    description: "Team, budget and process are ready to start now.",
  },
  {
    value: "medium",
    label: "Medium",
    description: "We can start, but capacity or budget needs a weekly check.",
  },
  {
    value: "low",
    label: "Low",
    description: "We are still gathering capacity, budget or process clarity.",
  },
];

export const OPTIONAL_READINESS_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "Not sure / skip" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

/** Deterministic real-estate diagnostics form used for a fresh draft. */
export const DEMO_DIAGNOSTICS_FORM: DiagnosticsFormValues = {
  goals: "Stop losing WhatsApp enquiries\nQualify buyers before booking viewings",
  painPoints:
    "Enquiries arrive after hours and are missed\nAgents qualify leads manually\nViewing scheduling takes too many emails",
  currentTools: "MLS listing portal\nWhatsApp Business\nEmail",
  volumeNote: "About 80 WhatsApp enquiries per month",
  monthlyEnquiries: "80",
  monthlyTransactions: "6",
  budgetCurrency: "CAD",
  budgetMin: "5000",
  budgetMax: "12000",
  constraints: "No CRM replacement this year",
  readinessLevel: "high",
  dataMaturity: "medium",
  teamCapacity: "high",
  processClarity: "medium",
  budgetConfirmed: true,
  readinessNotes: "",
  unknowns: "Weekend coverage",
};

/** Demo step 2 values, seeding goals from the confirmed profile when present. */
export function createDemoDiagnosticsForm(profile?: BusinessProfile | null): DiagnosticsFormValues {
  if (profile && profile.objectives.length > 0) {
    return { ...DEMO_DIAGNOSTICS_FORM, goals: formatLines(profile.objectives) };
  }
  return { ...DEMO_DIAGNOSTICS_FORM };
}

function countText(value: number | undefined): string {
  return value === undefined ? "" : String(value);
}

function majorText(minor: number | null): string {
  return minor === null ? "" : String(minor / 100);
}

function optionalLevelText(level: ReadinessLevel | undefined): ReadinessLevel | "" {
  return level ?? "";
}

export function diagnosticsToForm(diagnostics: Diagnostics): DiagnosticsFormValues {
  const { volume, budget, readiness } = diagnostics;
  return {
    goals: formatLines(diagnostics.goals),
    painPoints: formatLines(diagnostics.painPoints),
    currentTools: formatLines(diagnostics.currentTools),
    volumeNote: volume?.description ?? "",
    monthlyEnquiries: countText(volume?.monthlyEnquiries),
    monthlyTransactions: countText(volume?.monthlyTransactions),
    budgetCurrency: budget.currency,
    budgetMin: majorText(budget.minMinor),
    budgetMax: majorText(budget.maxMinor),
    constraints: formatLines(diagnostics.constraints),
    readinessLevel: readiness.level,
    dataMaturity: optionalLevelText(readiness.dataMaturity),
    teamCapacity: optionalLevelText(readiness.teamCapacity),
    processClarity: optionalLevelText(readiness.processClarity),
    budgetConfirmed: readiness.budgetConfirmed ?? false,
    readinessNotes: readiness.notes ?? "",
    unknowns: formatLines(diagnostics.unknowns),
  };
}

function budgetField(field: string | undefined): keyof DiagnosticsFormValues {
  switch (field) {
    case "currency":
      return "budgetCurrency";
    case "minMinor":
      return "budgetMin";
    case "maxMinor":
      return "budgetMax";
    default:
      return "budgetMin";
  }
}

function volumeField(field: string | undefined): keyof DiagnosticsFormValues {
  switch (field) {
    case "description":
      return "volumeNote";
    case "monthlyEnquiries":
      return "monthlyEnquiries";
    case "monthlyTransactions":
      return "monthlyTransactions";
    default:
      return "volumeNote";
  }
}

function readinessField(field: string | undefined): keyof DiagnosticsFormValues {
  switch (field) {
    case "level":
      return "readinessLevel";
    case "dataMaturity":
      return "dataMaturity";
    case "teamCapacity":
      return "teamCapacity";
    case "processClarity":
      return "processClarity";
    case "budgetConfirmed":
      return "budgetConfirmed";
    case "notes":
      return "readinessNotes";
    default:
      return "readinessLevel";
  }
}

function diagnosticsFieldForPath(path: string): keyof DiagnosticsFormValues | null {
  const [scope, field] = path.split(".");
  switch (scope) {
    case "goals":
      return "goals";
    case "painPoints":
      return "painPoints";
    case "currentTools":
      return "currentTools";
    case "constraints":
      return "constraints";
    case "unknowns":
      return "unknowns";
    case "budget":
      return budgetField(field);
    case "volume":
      return volumeField(field);
    case "readiness":
      return readinessField(field);
    default:
      return null;
  }
}

function derivedVolumeDescription(enquiries?: number, transactions?: number): string {
  if (enquiries !== undefined && transactions !== undefined) {
    return `About ${enquiries} enquiries and ${transactions} transactions per month`;
  }
  if (enquiries !== undefined) return `About ${enquiries} enquiries per month`;
  return `About ${transactions} transactions per month`;
}

export interface DiagnosticsValidation {
  diagnostics?: Diagnostics;
  errors: FormErrors;
}

/**
 * Validate the step 2 form and build contract-valid diagnostics.
 *
 * Budgets are entered in major units (whole dollars and cents) and stored as
 * integer minor units; blank endpoints become `null` ("unknown"). Volume is
 * `null` when no numbers or note are given.
 */
function parseVolumeFields(values: DiagnosticsFormValues, errors: FormErrors): Volume | null {
  const enquiries = parseNonNegativeIntText(values.monthlyEnquiries);
  const transactions = parseNonNegativeIntText(values.monthlyTransactions);
  if (enquiries.error) errors.monthlyEnquiries = enquiries.error;
  if (transactions.error) errors.monthlyTransactions = transactions.error;
  const volumeNote = values.volumeNote.trim();
  if (volumeNote === "" && enquiries.value === undefined && transactions.value === undefined) {
    return null;
  }
  return {
    description:
      volumeNote !== ""
        ? volumeNote
        : clip(derivedVolumeDescription(enquiries.value, transactions.value), 200),
    ...(enquiries.value === undefined ? {} : { monthlyEnquiries: enquiries.value }),
    ...(transactions.value === undefined ? {} : { monthlyTransactions: transactions.value }),
  };
}

function validateBudgetRange(
  minMinor: number | null,
  maxMinor: number | null,
  errors: FormErrors,
): void {
  if (minMinor !== null && maxMinor !== null && maxMinor < minMinor) {
    errors.budgetMax = "Maximum budget must be at least the minimum.";
  }
}

function applyBudgetContractIssues(budget: Budget, errors: FormErrors): void {
  const budgetCheck = budgetSchema.safeParse(budget);
  if (budgetCheck.success) return;
  for (const issue of issuesFromZod(budgetCheck.error)) {
    if (issue.path === "currency") errors.budgetCurrency = "Choose a three-letter currency code.";
    else if (issue.path === "maxMinor") errors.budgetMax = issue.message;
    else errors.budgetMin = issue.message;
  }
}

function parseBudgetFields(values: DiagnosticsFormValues, errors: FormErrors): Budget {
  const currency = values.budgetCurrency.trim().toUpperCase();
  const min = parseBudgetMajorText(values.budgetMin);
  const max = parseBudgetMajorText(values.budgetMax);
  if (min.error) errors.budgetMin = min.error;
  if (max.error) errors.budgetMax = max.error;
  const minMinor = min.value ?? null;
  const maxMinor = max.value ?? null;
  validateBudgetRange(minMinor, maxMinor, errors);
  const budget: Budget = { currency, minMinor, maxMinor };
  // Surface the contract's currency/range rules under the right field.
  if (!errors.budgetMin && !errors.budgetMax) applyBudgetContractIssues(budget, errors);
  return budget;
}

function optionalReadinessLevel(value: string): ReadinessLevel | undefined {
  const check = readinessLevelSchema.safeParse(value);
  return check.success ? check.data : undefined;
}

function parseReadinessFields(values: DiagnosticsFormValues, errors: FormErrors): ReadinessInputs {
  const levelCheck = readinessLevelSchema.safeParse(values.readinessLevel);
  if (!levelCheck.success) {
    errors.readinessLevel =
      values.readinessLevel === ""
        ? "Choose how ready the agency is to start."
        : "Choose a readiness level.";
  }
  const dataMaturity = optionalReadinessLevel(values.dataMaturity);
  const teamCapacity = optionalReadinessLevel(values.teamCapacity);
  const processClarity = optionalReadinessLevel(values.processClarity);
  const notes = values.readinessNotes.trim();
  return {
    level: levelCheck.success ? levelCheck.data : "low",
    budgetConfirmed: values.budgetConfirmed,
    ...(dataMaturity === undefined ? {} : { dataMaturity }),
    ...(teamCapacity === undefined ? {} : { teamCapacity }),
    ...(processClarity === undefined ? {} : { processClarity }),
    ...(notes === "" ? {} : { notes }),
  };
}

/** True when a field-keyed error map already holds an entry for `key`. */
function hasError(errors: FormErrors, key: string): boolean {
  return Object.keys(errors).some((entryKey) => entryKey === key);
}

function mapDiagnosticsIssues(issues: ReadonlyArray<AmoIssue>, errors: FormErrors): void {
  for (const issue of issues) {
    const field = diagnosticsFieldForPath(issue.path);
    if (field && !hasError(errors, field)) {
      errors[field] = issue.message;
    } else if (!errors._form) {
      errors._form = issue.message;
    }
  }
}

/**
 * Validate the step 2 form and build contract-valid diagnostics.
 *
 * Budgets are entered in major units (whole dollars and cents) and stored as
 * integer minor units; blank endpoints become `null` ("unknown"). Volume is
 * `null` when no numbers or note are given.
 */
export function validateDiagnostics(values: DiagnosticsFormValues): DiagnosticsValidation {
  const errors: FormErrors = {};
  const goals = parseLines(values.goals);
  const painPoints = parseLines(values.painPoints);
  if (goals.length === 0) errors.goals = "Add at least one goal for the next 12 months.";
  if (painPoints.length === 0) errors.painPoints = "Add at least one pain point or missed opportunity.";

  const candidate = {
    schemaVersion: 1 as const,
    goals,
    painPoints,
    currentTools: parseLines(values.currentTools),
    volume: parseVolumeFields(values, errors),
    budget: parseBudgetFields(values, errors),
    constraints: parseLines(values.constraints),
    readiness: parseReadinessFields(values, errors),
    unknowns: parseLines(values.unknowns),
  };

  const parsed = diagnosticsSchema.safeParse(candidate);
  if (!parsed.success) mapDiagnosticsIssues(issuesFromZod(parsed.error), errors);

  if (Object.keys(errors).length > 0) return { errors };
  return { diagnostics: parsed.success ? parsed.data : undefined, errors };
}

/** Preview label for the budget fields, e.g. `CAD $5,000 – $12,000`. */
export function budgetPreview(values: Pick<DiagnosticsFormValues, "budgetCurrency" | "budgetMin" | "budgetMax">): string | null {
  const min = parseBudgetMajorText(values.budgetMin);
  const max = parseBudgetMajorText(values.budgetMax);
  if (min.error || max.error) return null;
  const parsed = budgetSchema.safeParse({
    currency: values.budgetCurrency.trim().toUpperCase(),
    minMinor: min.value ?? null,
    maxMinor: max.value ?? null,
  });
  if (!parsed.success) return null;
  return formatBudget(parsed.data);
}
