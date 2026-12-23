/**
 * AMO 2027 wizard — form <-> contract mapping and validation for steps 1 and 2.
 *
 * The UI keeps plain string form state (easy to edit on mobile) and these
 * pure builders turn it into contract-valid payloads. All validation errors
 * are keyed by form field name so the components can render inline messages
 * and an accessible error summary. Contract schemas remain the source of
 * truth: every builder ends with a `safeParse` against the shared contract
 * and maps any remaining issue back to its field.
 */
import {
  budgetSchema,
  businessProfileSchema,
  diagnosticsSchema,
  MAX_BUDGET_MINOR,
  publicHttpUrlSchema,
  readinessLevelSchema,
  type Budget,
  type BusinessProfile,
  type Diagnostics,
  type ReadinessInputs,
  type ReadinessLevel,
  type Volume,
} from "@/lib/contracts";
import { issuesFromZod, type FormErrors } from "./errors";
import { formatBudget } from "./format";
import { clip } from "./util";

// ---------------------------------------------------------------------------
// Shared parsing helpers
// ---------------------------------------------------------------------------

/** Split a textarea into trimmed, non-empty, de-duplicated lines. */
export function parseLines(text: string): string[] {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const item = raw.trim();
    if (item === "" || seen.has(item)) continue;
    seen.add(item);
    items.push(item);
  }
  return items;
}

export function formatLines(items: ReadonlyArray<string>): string {
  return items.join("\n");
}

function parseNonNegativeIntText(text: string): { value?: number; error?: string } {
  const trimmed = text.trim();
  if (trimmed === "") return {};
  if (!/^\d+$/.test(trimmed)) return { error: "Enter a whole number, or leave blank if unknown." };
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value > 1_000_000) {
    return { error: "Enter a whole number up to 1,000,000." };
  }
  return { value };
}

/** Parse a whole/major-unit amount with up to two decimals into minor units. */
export function parseBudgetMajorText(text: string): { value?: number | null; error?: string } {
  const trimmed = text.replace(/,/g, "").trim();
  if (trimmed === "") return { value: null };
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    return { error: "Enter an amount in whole dollars (up to 2 decimals), or leave blank if unknown." };
  }
  const minor = Math.round(Number(trimmed) * 100);
  if (!Number.isSafeInteger(minor) || minor > MAX_BUDGET_MINOR) {
    return { error: "That budget is larger than the supported range." };
  }
  return { value: minor };
}

// ---------------------------------------------------------------------------
// Step 1 — Business context
// ---------------------------------------------------------------------------

export interface BusinessContextFormValues {
  companyName: string;
  industry: string;
  website: string;
  description: string;
  offerings: string;
  segments: string;
  geography: string;
  objectives: string;
}

/** Deterministic real-estate demo agency used to prefill a fresh draft. */
export const DEMO_BUSINESS_CONTEXT: BusinessContextFormValues = {
  companyName: "Harbourview Realty",
  industry: "Residential real estate agency",
  website: "https://harbourview.example.com",
  description:
    "Independent residential real-estate agency serving buyers and sellers across Dartmouth and Halifax.",
  offerings: "Home sales\nBuyer representation\nProperty management",
  segments: "First-time buyers\nRelocation clients",
  geography: "Dartmouth, Nova Scotia\nHalifax, Nova Scotia",
  objectives:
    "Respond to every WhatsApp enquiry within an hour\nQualify leads before booking viewings",
};

export function businessContextToForm(profile: BusinessProfile): BusinessContextFormValues {
  return {
    companyName: profile.company.name ?? "",
    industry: profile.industry ?? "",
    website: profile.company.website ?? "",
    description: profile.company.description ?? "",
    offerings: formatLines(profile.offerings),
    segments: formatLines(profile.segments),
    geography: formatLines(profile.geography),
    objectives: formatLines(profile.objectives),
  };
}

const PROFILE_PATH_TO_FIELD: Record<string, keyof BusinessContextFormValues> = {
  "company.name": "companyName",
  "company.website": "website",
  "company.description": "description",
  industry: "industry",
  offerings: "offerings",
  segments: "segments",
  geography: "geography",
  objectives: "objectives",
  unknowns: "companyName",
  evidence: "website",
  "fieldConfirmation.companyName": "companyName",
  "fieldConfirmation.industry": "industry",
  "fieldConfirmation.offerings": "offerings",
  "fieldConfirmation.segments": "segments",
  "fieldConfirmation.geography": "geography",
  "fieldConfirmation.objectives": "objectives",
};

function profileFieldForPath(path: string): keyof BusinessContextFormValues | null {
  if (PROFILE_PATH_TO_FIELD[path]) return PROFILE_PATH_TO_FIELD[path];
  const first = path.split(".")[0];
  if (first === "offerings") return "offerings";
  if (first === "segments") return "segments";
  if (first === "geography") return "geography";
  if (first === "objectives") return "objectives";
  return null;
}

export interface BusinessContextValidation {
  profile?: BusinessProfile;
  errors: FormErrors;
}

/**
 * Validate the step 1 form and build a contract-valid business profile.
 *
 * Field confirmation is explicit: a filled field is `confirmed`, a blank
 * optional field is `unknown` with an empty value. Agencies must name their
 * agency (the confirmed-review contract requires a confirmed company name),
 * but every other field may stay open. No website research is performed in
 * the demo, so `evidence` stays empty and nothing is marked `suggested`.
 */
export function validateBusinessContext(values: BusinessContextFormValues): BusinessContextValidation {
  const errors: FormErrors = {};
  const companyName = values.companyName.trim();
  if (companyName === "") errors.companyName = "Enter the agency name.";

  const websiteText = values.website.trim();
  let website: string | null = null;
  if (websiteText !== "") {
    const parsedUrl = publicHttpUrlSchema.safeParse(websiteText);
    if (parsedUrl.success) website = parsedUrl.data;
    else errors.website = "Enter a public web address, for example https://youragency.com (no localhost or private addresses).";
  }

  const industry = values.industry.trim();
  const description = values.description.trim();
  const offerings = parseLines(values.offerings);
  const segments = parseLines(values.segments);
  const geography = parseLines(values.geography);
  const objectives = parseLines(values.objectives);

  const unknowns: string[] = [];
  if (industry === "") unknowns.push("Industry not yet confirmed");
  if (offerings.length === 0) unknowns.push("Services offered not yet listed");
  if (segments.length === 0) unknowns.push("Client segments not yet listed");
  if (geography.length === 0) unknowns.push("Service areas not yet listed");
  if (objectives.length === 0) unknowns.push("Goals for the next 12 months not yet confirmed");

  const candidate = {
    schemaVersion: 1 as const,
    company: {
      name: companyName === "" ? null : companyName,
      website,
      ...(description === "" ? {} : { description }),
    },
    industry: industry === "" ? null : industry,
    offerings,
    segments,
    geography,
    objectives,
    unknowns,
    evidence: [],
    fieldConfirmation: {
      companyName: companyName === "" ? ("unknown" as const) : ("confirmed" as const),
      industry: industry === "" ? ("unknown" as const) : ("confirmed" as const),
      offerings: offerings.length === 0 ? ("unknown" as const) : ("confirmed" as const),
      segments: segments.length === 0 ? ("unknown" as const) : ("confirmed" as const),
      geography: geography.length === 0 ? ("unknown" as const) : ("confirmed" as const),
      objectives: objectives.length === 0 ? ("unknown" as const) : ("confirmed" as const),
    },
  };

  const parsed = businessProfileSchema.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of issuesFromZod(parsed.error)) {
      const field = profileFieldForPath(issue.path);
      if (field && !errors[field]) {
        errors[field] = issue.message;
      } else if (!errors._form) {
        errors._form = issue.message;
      }
    }
  }

  if (Object.keys(errors).length > 0) return { errors };
  return { profile: parsed.success ? parsed.data : undefined, errors };
}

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

export function diagnosticsToForm(diagnostics: Diagnostics): DiagnosticsFormValues {
  const { volume, budget, readiness } = diagnostics;
  return {
    goals: formatLines(diagnostics.goals),
    painPoints: formatLines(diagnostics.painPoints),
    currentTools: formatLines(diagnostics.currentTools),
    volumeNote: volume?.description ?? "",
    monthlyEnquiries: volume?.monthlyEnquiries === undefined ? "" : String(volume.monthlyEnquiries),
    monthlyTransactions:
      volume?.monthlyTransactions === undefined ? "" : String(volume.monthlyTransactions),
    budgetCurrency: budget.currency,
    budgetMin: budget.minMinor === null ? "" : String(budget.minMinor / 100),
    budgetMax: budget.maxMinor === null ? "" : String(budget.maxMinor / 100),
    constraints: formatLines(diagnostics.constraints),
    readinessLevel: readiness.level,
    dataMaturity: readiness.dataMaturity ?? "",
    teamCapacity: readiness.teamCapacity ?? "",
    processClarity: readiness.processClarity ?? "",
    budgetConfirmed: readiness.budgetConfirmed ?? false,
    readinessNotes: readiness.notes ?? "",
    unknowns: formatLines(diagnostics.unknowns),
  };
}

const DIAGNOSTICS_PATH_TO_FIELD: Record<string, keyof DiagnosticsFormValues> = {
  goals: "goals",
  painPoints: "painPoints",
  currentTools: "currentTools",
  "volume.description": "volumeNote",
  "volume.monthlyEnquiries": "monthlyEnquiries",
  "volume.monthlyTransactions": "monthlyTransactions",
  "budget.currency": "budgetCurrency",
  "budget.minMinor": "budgetMin",
  "budget.maxMinor": "budgetMax",
  constraints: "constraints",
  "readiness.level": "readinessLevel",
  "readiness.dataMaturity": "dataMaturity",
  "readiness.teamCapacity": "teamCapacity",
  "readiness.processClarity": "processClarity",
  "readiness.budgetConfirmed": "budgetConfirmed",
  "readiness.notes": "readinessNotes",
  unknowns: "unknowns",
};

function diagnosticsFieldForPath(path: string): keyof DiagnosticsFormValues | null {
  if (DIAGNOSTICS_PATH_TO_FIELD[path]) return DIAGNOSTICS_PATH_TO_FIELD[path];
  const first = path.split(".")[0];
  if (first === "budget") return "budgetMin";
  if (first === "readiness") return "readinessLevel";
  if (first === "volume") return "volumeNote";
  return null;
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
export function validateDiagnostics(values: DiagnosticsFormValues): DiagnosticsValidation {
  const errors: FormErrors = {};

  const goals = parseLines(values.goals);
  const painPoints = parseLines(values.painPoints);
  const currentTools = parseLines(values.currentTools);
  const constraints = parseLines(values.constraints);
  const unknowns = parseLines(values.unknowns);
  if (goals.length === 0) errors.goals = "Add at least one goal for the next 12 months.";
  if (painPoints.length === 0) errors.painPoints = "Add at least one pain point or missed opportunity.";

  // Volume: optional. Any figure or note opts into a volume record.
  const enquiries = parseNonNegativeIntText(values.monthlyEnquiries);
  const transactions = parseNonNegativeIntText(values.monthlyTransactions);
  if (enquiries.error) errors.monthlyEnquiries = enquiries.error;
  if (transactions.error) errors.monthlyTransactions = transactions.error;
  const volumeNote = values.volumeNote.trim();
  let volume: Volume | null = null;
  if (volumeNote !== "" || enquiries.value !== undefined || transactions.value !== undefined) {
    volume = {
      description:
        volumeNote !== ""
          ? volumeNote
          : clip(derivedVolumeDescription(enquiries.value, transactions.value), 200),
      ...(enquiries.value === undefined ? {} : { monthlyEnquiries: enquiries.value }),
      ...(transactions.value === undefined ? {} : { monthlyTransactions: transactions.value }),
    };
  }

  // Budget: always present; both endpoints null means unknown.
  const currency = values.budgetCurrency.trim().toUpperCase();
  const min = parseBudgetMajorText(values.budgetMin);
  const max = parseBudgetMajorText(values.budgetMax);
  if (min.error) errors.budgetMin = min.error;
  if (max.error) errors.budgetMax = max.error;
  if (min.value !== undefined && max.value !== undefined && min.value !== null && max.value !== null && max.value < min.value) {
    errors.budgetMax = "Maximum budget must be at least the minimum.";
  }
  const budget: Budget = {
    currency,
    minMinor: min.value ?? null,
    maxMinor: max.value ?? null,
  };
  // Surface the contract's currency/range rules under the right field.
  const budgetCheck = budgetSchema.safeParse(budget);
  if (!budgetCheck.success && !errors.budgetMin && !errors.budgetMax) {
    for (const issue of issuesFromZod(budgetCheck.error)) {
      const path = issue.path;
      if (path === "currency") errors.budgetCurrency = "Choose a three-letter currency code.";
      else if (path === "maxMinor") errors.budgetMax = issue.message;
      else errors.budgetMin = issue.message;
    }
  }

  // Readiness: level is required; the rest is optional and stays explicit.
  let readinessLevel: ReadinessLevel | null = null;
  if (values.readinessLevel === "") {
    errors.readinessLevel = "Choose how ready the agency is to start.";
  } else {
    const levelCheck = readinessLevelSchema.safeParse(values.readinessLevel);
    if (levelCheck.success) readinessLevel = levelCheck.data;
    else errors.readinessLevel = "Choose a readiness level.";
  }
  const optionalLevel = (value: string): ReadinessLevel | undefined => {
    const check = readinessLevelSchema.safeParse(value);
    return check.success ? check.data : undefined;
  };
  const notes = values.readinessNotes.trim();
  const readiness: ReadinessInputs = {
    level: readinessLevel ?? "low",
    budgetConfirmed: values.budgetConfirmed,
    ...(optionalLevel(values.dataMaturity) ? { dataMaturity: optionalLevel(values.dataMaturity) } : {}),
    ...(optionalLevel(values.teamCapacity) ? { teamCapacity: optionalLevel(values.teamCapacity) } : {}),
    ...(optionalLevel(values.processClarity) ? { processClarity: optionalLevel(values.processClarity) } : {}),
    ...(notes === "" ? {} : { notes }),
  };

  const candidate = {
    schemaVersion: 1 as const,
    goals,
    painPoints,
    currentTools,
    volume,
    budget,
    constraints,
    readiness,
    unknowns,
  };

  const parsed = diagnosticsSchema.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of issuesFromZod(parsed.error)) {
      const field = diagnosticsFieldForPath(issue.path);
      if (field && !errors[field]) {
        errors[field] = issue.message;
      } else if (!errors._form) {
        errors._form = issue.message;
      }
    }
  }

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
