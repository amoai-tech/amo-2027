/**
 * AMO 2027 shared contracts — business profile (wizard step 1) and the shared
 * primitives used by every other contract module.
 *
 * This file is the root of the contracts dependency graph: it holds the small
 * cross-cutting primitives (version literal, ids, timestamps, bounded text,
 * public URLs, evidence, JSON byte limits) so the other contract modules can
 * import them without creating cycles or duplicate types.
 *
 * Security / ownership:
 * - Contracts are *client* payloads. They never carry owner/auth fields
 *   (`ownerId`, `owner_id`, `userId`, `user_id`, `auth`, ...). Ownership is
 *   derived server-side from verified Supabase claims (`auth.uid()`), never
 *   from a request body. Every object below is strict, so unknown keys —
 *   including forged owner fields — are rejected at the boundary.
 * - Evidence URLs are restricted to public http(s) URLs without credentials.
 *   This is defence in depth only; the full SSRF policy (redirects, DNS
 *   rebinding, fetch bounds) lives in the AMO-50 research URL policy.
 * - Every string, array and JSON payload is bounded so an oversized request
 *   cannot exhaust memory or storage.
 *
 * Zod version note (AMO-74): this branch is based on main `a72a68e` with root
 * `zod ^3.25` (3.25.76 installed), because AMO-35 (Zod 4.6.7) has not merged
 * yet. The schemas deliberately use APIs available in both majors, without
 * Zod 3-only deprecated patterns. When AMO-35 lands, migrate the primitives
 * in this file (see the table in `index.ts`) and re-run
 * `tests/contracts.test.mts`.
 */
import { z } from "zod";

/** Current shared contract version. Bump only with a migration/compat plan. */
export const SCHEMA_VERSION = 1 as const;

/** Every persisted/versioned contract carries this literal (DB `schema_version`). */
export const schemaVersionSchema = z.literal(SCHEMA_VERSION);

/** Bounded-value limits shared by all contracts (documented for DB/UI/AI owners). */
export const LIMITS = {
  shortText: 200,
  mediumText: 1000,
  quote: 1000,
  url: 2048,
  serviceId: 80,
  evidenceItems: 20,
  listItems: 30,
  smallListItems: 20,
} as const;

/** Non-empty trimmed short text (names, titles, labels). */
export const shortTextSchema = z.string().trim().min(1).max(LIMITS.shortText);

/** Non-empty trimmed medium text (descriptions, rationales, assumptions). */
export const mediumTextSchema = z.string().trim().min(1).max(LIMITS.mediumText);

/** UUID id for persisted rows and snapshot entities. */
export const uuidSchema = z.string().uuid();

/** UTC/offset-aware ISO-8601 timestamp (Postgres `timestamptz`). */
export const isoDateTimeSchema = z.string().datetime({ offset: true });

/** Calendar date in `YYYY-MM-DD` form (Postgres `date`). */
export const isoDateSchema = z.string().date();

/** Non-negative integer count (positions, volumes, progress totals). */
export const nonNegativeIntSchema = z.number().int().min(0).max(1_000_000);

/** Positive integer count/position. */
export const positiveIntSchema = z.number().int().min(1).max(1_000_000);

/** Lowercase kebab-case identifier for a catalog service (`whatsapp-inquiry-triage`). */
export const serviceIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.serviceId)
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, "Expected a lowercase kebab-case service id");

/**
 * Public http(s) URL check used for evidence and business websites.
 * Rejects non-http(s) schemes, embedded credentials, localhost, single-label
 * hosts, and loopback/private/link-local/CGNAT/multicast IP literals.
 */
export function isPublicHttpUrl(value: string): boolean {
  const url = parseHttpUrl(value);
  if (url === null) return false;
  const host = normalizeHostname(url);
  if (isBlockedHostname(host)) return false;
  if (host.includes(":")) return !isBlockedIpv6(host);
  return isPublicHostname(host);
}

function parseHttpUrl(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  return url;
}

function normalizeHostname(url: URL): string {
  return url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
}

function isBlockedHostname(host: string): boolean {
  if (host === "" || host === "localhost") return true;
  return host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal");
}

function isBlockedIpv6(host: string): boolean {
  // Reject loopback, unspecified, mapped IPv4, unique-local, link-local and
  // multicast ranges. (DNS-based SSRF checks live in AMO-50.)
  const blockedExact = ["::", "::1", "0:0:0:0:0:0:0:0", "0:0:0:0:0:0:0:1"];
  if (blockedExact.includes(host)) return true;
  // Reject the whole ::/96 IPv4-compatible and ::ffff:0:0/96 IPv4-mapped
  // ranges (WHATWG normalizes [::127.0.0.1] to ::7f00:1), plus NAT64
  // (64:ff9b::/96, and the local-use 64:ff9b:1::/48 range).
  if (host.startsWith("::") || host.startsWith("64:ff9b:")) return true;
  if (host.startsWith("fc") || host.startsWith("fd")) return true;
  return /^fe[89ab]/.test(host) || host.startsWith("ff");
}

function isPublicHostname(host: string): boolean {
  const labels = host.split(".");
  if (labels.some((label) => label === "")) return false;
  const numericLabels = labels.every((label) => /^\d{1,3}$/.test(label));
  if (!numericLabels) return labels.length >= 2;
  if (labels.length !== 4) return false;
  const octets = labels.map(Number);
  if (octets.some((octet) => octet > 255)) return false;
  return !isPrivateIpv4(octets);
}

function isPrivateIpv4(octets: number[]): boolean {
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return a === 100 && b >= 64 && b <= 127;
}

/** Bounded public http(s) URL (evidence source or company website). */
export const publicHttpUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.url)
  .url()
  .refine(isPublicHttpUrl, "Expected a public http(s) URL without credentials");

/** Per-field confirmation state for the business profile. */
export const confirmationStateSchema = z.enum(["confirmed", "suggested", "unknown"]);
export type ConfirmationState = z.infer<typeof confirmationStateSchema>;

/** Profile fields that require a confirmation state and (when not unknown) a value. */
export const profileFieldKeySchema = z.enum([
  "companyName",
  "industry",
  "offerings",
  "segments",
  "geography",
  "objectives",
]);
export type ProfileFieldKey = z.infer<typeof profileFieldKeySchema>;
export const PROFILE_FIELD_KEYS: readonly ProfileFieldKey[] = profileFieldKeySchema.options;

/** Per-field confirmation map (every profile field must be explicitly resolved). */
export const fieldConfirmationSchema = z
  .object({
    companyName: confirmationStateSchema,
    industry: confirmationStateSchema,
    offerings: confirmationStateSchema,
    segments: confirmationStateSchema,
    geography: confirmationStateSchema,
    objectives: confirmationStateSchema,
  })
  .strict();
export type FieldConfirmation = z.infer<typeof fieldConfirmationSchema>;

/** Whether an evidence item was directly observed or inferred from the source. */
export const evidenceClassificationSchema = z.enum(["observed", "inferred"]);
export type EvidenceClassification = z.infer<typeof evidenceClassificationSchema>;

/**
 * Traceable evidence for a profile field or claim.
 * `field` is required for profile evidence (validated against the profile
 * field keys) and optional for recommendation evidence.
 */
export const evidenceSchema = z
  .object({
    field: z.string().trim().min(1).max(80).optional(),
    sourceUrl: publicHttpUrlSchema,
    retrievedAt: isoDateTimeSchema,
    classification: evidenceClassificationSchema,
    quote: z.string().trim().min(1).max(LIMITS.quote).optional(),
  })
  .strict();
export type Evidence = z.infer<typeof evidenceSchema>;

const companySchema = z
  .object({
    name: shortTextSchema.nullable(),
    website: publicHttpUrlSchema.nullable(),
    description: mediumTextSchema.optional(),
  })
  .strict();

const businessProfileObjectSchema = z
  .object({
    schemaVersion: schemaVersionSchema,
    company: companySchema,
    industry: shortTextSchema.nullable(),
    offerings: z.array(shortTextSchema).max(LIMITS.listItems),
    segments: z.array(shortTextSchema).max(LIMITS.smallListItems),
    geography: z.array(shortTextSchema).max(LIMITS.smallListItems),
    objectives: z.array(mediumTextSchema).max(LIMITS.smallListItems),
    unknowns: z.array(mediumTextSchema).max(LIMITS.listItems),
    evidence: z.array(evidenceSchema).max(LIMITS.evidenceItems),
    fieldConfirmation: fieldConfirmationSchema,
  })
  .strict();

type ProfileMode = "any" | "confirmed" | "suggested";

function addContractIssue(ctx: z.RefinementCtx, path: (string | number)[], message: string): void {
  ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
}

type Profile = z.infer<typeof businessProfileObjectSchema>;

/**
 * "unknown" means no value: null scalar or empty list. A known/suggested
 * field must carry a value. This keeps "unknown" unambiguous for UI/DB/AI.
 */
function validateProfileScalar(
  value: string | null,
  isUnknown: boolean,
  path: (string | number)[],
  fieldName: string,
  label: string,
  ctx: z.RefinementCtx,
): void {
  if (isUnknown) {
    if (value !== null) addContractIssue(ctx, path, `${label} must be null when ${fieldName} is unknown`);
  } else if (value === null) {
    addContractIssue(ctx, path, `${label} is required unless ${fieldName} is unknown`);
  }
}

function validateProfileScalars(profile: Profile, ctx: z.RefinementCtx): void {
  const confirmation = profile.fieldConfirmation;
  validateProfileScalar(
    profile.company.name,
    confirmation.companyName === "unknown",
    ["company", "name"],
    "companyName",
    "company.name",
    ctx,
  );
  validateProfileScalar(
    profile.industry,
    confirmation.industry === "unknown",
    ["industry"],
    "industry",
    "industry",
    ctx,
  );
}

const PROFILE_LIST_FIELDS = ["offerings", "segments", "geography", "objectives"] as const;

function validateProfileListField(
  field: string,
  values: readonly string[],
  confirmationState: ConfirmationState,
  ctx: z.RefinementCtx,
): void {
  if (confirmationState === "unknown") {
    if (values.length > 0) addContractIssue(ctx, [field], `${field} must be empty when ${field} is unknown`);
  } else if (values.length === 0) {
    addContractIssue(ctx, [field], `${field} requires at least one value unless marked unknown`);
  }
}

function validateProfileLists(profile: Profile, ctx: z.RefinementCtx): void {
  for (const field of PROFILE_LIST_FIELDS) {
    validateProfileListField(field, profile[field], profile.fieldConfirmation[field], ctx);
  }
}

/** Profile evidence is per-field: every item must name one of the profile fields. */
function validateProfileEvidence(profile: Profile, ctx: z.RefinementCtx): void {
  const profileFields = PROFILE_FIELD_KEYS as readonly string[];
  profile.evidence.forEach((item, index) => {
    if (!item.field) {
      addContractIssue(ctx, ["evidence", index, "field"], "Profile evidence requires a profile field");
    } else if (!profileFields.includes(item.field)) {
      addContractIssue(ctx, ["evidence", index, "field"], `Unknown profile field "${item.field}"`);
    }
  });
}

function validateConfirmedProfile(confirmation: FieldConfirmation, ctx: z.RefinementCtx): void {
  for (const key of PROFILE_FIELD_KEYS) {
    if (confirmation[key] === "suggested") {
      addContractIssue(
        ctx,
        ["fieldConfirmation", key],
        "A confirmed profile cannot contain suggested fields; resolve each field to confirmed or unknown",
      );
    }
  }
  if (confirmation.companyName !== "confirmed") {
    addContractIssue(ctx, ["fieldConfirmation", "companyName"], "A confirmed profile requires companyName to be confirmed");
  }
}

function validateSuggestedProfile(confirmation: FieldConfirmation, ctx: z.RefinementCtx): void {
  for (const key of PROFILE_FIELD_KEYS) {
    if (confirmation[key] === "confirmed") {
      addContractIssue(
        ctx,
        ["fieldConfirmation", key],
        "An AI profile suggestion cannot mark a field confirmed; only the client confirms answers",
      );
    }
  }
}

function validateProfile(profile: Profile, ctx: z.RefinementCtx, mode: ProfileMode): void {
  validateProfileScalars(profile, ctx);
  validateProfileLists(profile, ctx);
  validateProfileEvidence(profile, ctx);
  if (mode === "confirmed") validateConfirmedProfile(profile.fieldConfirmation, ctx);
  if (mode === "suggested") validateSuggestedProfile(profile.fieldConfirmation, ctx);
}

/**
 * Business profile (step 1 answer). Allows confirmed, suggested and unknown
 * fields so a draft can be saved while some fields remain unconfirmed.
 */
export const businessProfileSchema = businessProfileObjectSchema.superRefine((profile, ctx) => {
  validateProfile(profile, ctx, "any");
});
export type BusinessProfile = z.infer<typeof businessProfileSchema>;

/**
 * Confirmed business profile used by the review snapshot and approved project.
 * No field may remain `suggested`, and the company name must be confirmed.
 * Unknown fields are still allowed and stay explicit.
 */
export const confirmedBusinessProfileSchema = businessProfileObjectSchema.superRefine((profile, ctx) => {
  validateProfile(profile, ctx, "confirmed");
});

/**
 * AI-proposed profile (step 1 suggestion). No field may be marked `confirmed`;
 * suggestions stay separate from accepted answers until the client confirms.
 */
export const suggestedBusinessProfileSchema = businessProfileObjectSchema.superRefine((profile, ctx) => {
  validateProfile(profile, ctx, "suggested");
});

/** Byte caps enforced on persisted JSON payloads (documented for DB/API owners). */
export const MAX_STEP_JSON_BYTES = 256 * 1024;
export const MAX_SUGGESTION_JSON_BYTES = 256 * 1024;
export const MAX_SNAPSHOT_JSON_BYTES = 512 * 1024;

/** UTF-8 byte length of a JSON payload, used by contract size bounds. */
export function jsonByteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

export { addContractIssue };
