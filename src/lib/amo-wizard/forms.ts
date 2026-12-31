/**
 * AMO 2027 wizard — step 1 business-context form and the shared form import
 * surface. Step 2 diagnostics live in `diagnostics-forms.ts`; shared parsing
 * helpers live in `form-primitives.ts`; both are re-exported here.
 */
import {
  businessProfileSchema,
  publicHttpUrlSchema,
  type BusinessProfile,
} from "@/lib/contracts";
import { issuesFromZod, type AmoIssue, type FormErrors } from "./errors";
import { formatLines, parseLines } from "./form-primitives";

export { formatLines, parseBudgetMajorText, parseLines } from "./form-primitives";
export {
  BUDGET_CURRENCIES,
  DEMO_DIAGNOSTICS_FORM,
  OPTIONAL_READINESS_OPTIONS,
  READINESS_LEVEL_OPTIONS,
  budgetPreview,
  createDemoDiagnosticsForm,
  diagnosticsToForm,
  validateDiagnostics,
} from "./diagnostics-forms";
export type { DiagnosticsFormValues, DiagnosticsValidation } from "./diagnostics-forms";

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

function scalarProfileField(path: string): keyof BusinessContextFormValues | null {
  switch (path) {
    case "company.name":
      return "companyName";
    case "company.website":
    case "evidence":
      return "website";
    case "company.description":
      return "description";
    case "industry":
      return "industry";
    case "unknowns":
      return "companyName";
    default:
      return null;
  }
}

function confirmationProfileField(path: string): keyof BusinessContextFormValues | null {
  switch (path) {
    case "fieldConfirmation.companyName":
      return "companyName";
    case "fieldConfirmation.industry":
      return "industry";
    case "fieldConfirmation.offerings":
      return "offerings";
    case "fieldConfirmation.segments":
      return "segments";
    case "fieldConfirmation.geography":
      return "geography";
    case "fieldConfirmation.objectives":
      return "objectives";
    default:
      return null;
  }
}

function listFieldForPath(path: string): keyof BusinessContextFormValues | null {
  switch (path.split(".")[0]) {
    case "offerings":
      return "offerings";
    case "segments":
      return "segments";
    case "geography":
      return "geography";
    case "objectives":
      return "objectives";
    default:
      return null;
  }
}

function profileFieldForPath(path: string): keyof BusinessContextFormValues | null {
  return scalarProfileField(path) ?? confirmationProfileField(path) ?? listFieldForPath(path);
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
function parsePublicWebsite(text: string, errors: FormErrors): string | null {
  const websiteText = text.trim();
  if (websiteText === "") return null;
  const parsedUrl = publicHttpUrlSchema.safeParse(websiteText);
  if (parsedUrl.success) return parsedUrl.data;
  errors.website =
    "Enter a public web address, for example https://youragency.com (no localhost or private addresses).";
  return null;
}

function confirmationFor(known: boolean): "confirmed" | "unknown" {
  return known ? "confirmed" : "unknown";
}

function buildProfileUnknowns(fields: {
  industry: string;
  offerings: ReadonlyArray<string>;
  segments: ReadonlyArray<string>;
  geography: ReadonlyArray<string>;
  objectives: ReadonlyArray<string>;
}): string[] {
  const unknowns: string[] = [];
  if (fields.industry === "") unknowns.push("Industry not yet confirmed");
  if (fields.offerings.length === 0) unknowns.push("Services offered not yet listed");
  if (fields.segments.length === 0) unknowns.push("Client segments not yet listed");
  if (fields.geography.length === 0) unknowns.push("Service areas not yet listed");
  if (fields.objectives.length === 0) unknowns.push("Goals for the next 12 months not yet confirmed");
  return unknowns;
}

function buildFieldConfirmation(fields: {
  companyName: string;
  industry: string;
  offerings: ReadonlyArray<string>;
  segments: ReadonlyArray<string>;
  geography: ReadonlyArray<string>;
  objectives: ReadonlyArray<string>;
}) {
  return {
    companyName: confirmationFor(fields.companyName !== ""),
    industry: confirmationFor(fields.industry !== ""),
    offerings: confirmationFor(fields.offerings.length > 0),
    segments: confirmationFor(fields.segments.length > 0),
    geography: confirmationFor(fields.geography.length > 0),
    objectives: confirmationFor(fields.objectives.length > 0),
  };
}

/** True when a field-keyed error map already holds an entry for `key`. */
function hasError(errors: FormErrors, key: string): boolean {
  return Object.keys(errors).some((entryKey) => entryKey === key);
}

function mapProfileIssues(issues: ReadonlyArray<AmoIssue>, errors: FormErrors): void {
  for (const issue of issues) {
    const field = profileFieldForPath(issue.path);
    if (field && !hasError(errors, field)) {
      errors[field] = issue.message;
    } else if (!errors._form) {
      errors._form = issue.message;
    }
  }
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
  const website = parsePublicWebsite(values.website, errors);
  const industry = values.industry.trim();
  const description = values.description.trim();
  const offerings = parseLines(values.offerings);
  const segments = parseLines(values.segments);
  const geography = parseLines(values.geography);
  const objectives = parseLines(values.objectives);
  const lists = { offerings, segments, geography, objectives };

  const candidate = {
    schemaVersion: 1 as const,
    company: {
      name: companyName === "" ? null : companyName,
      website,
      ...(description === "" ? {} : { description }),
    },
    industry: industry === "" ? null : industry,
    ...lists,
    unknowns: buildProfileUnknowns({ industry, ...lists }),
    evidence: [],
    fieldConfirmation: buildFieldConfirmation({ companyName, industry, ...lists }),
  };

  const parsed = businessProfileSchema.safeParse(candidate);
  if (!parsed.success) mapProfileIssues(issuesFromZod(parsed.error), errors);

  if (Object.keys(errors).length > 0) return { errors };
  return { profile: parsed.success ? parsed.data : undefined, errors };
}

