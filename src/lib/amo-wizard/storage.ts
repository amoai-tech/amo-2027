/**
 * AMO 2027 — mock persistence adapter (localStorage) for the wizard draft and
 * the committed demo project.
 *
 * MOCK ONLY. Nothing here is a security boundary: the browser owns the data
 * and a user can edit it. The lead replaces these reads/writes with the
 * authorized Supabase RPCs (`save_wizard_step`, `prepare_review`,
 * `approve_wizard`, `start_wizard`) and the owner-scoped project query once
 * auth + RLS land. The storage keys are namespaced, versioned and scoped to
 * the signed-in user, and every read/write is validated against the shared
 * contracts (fail closed).
 *
 * Keys (per signed-in account; `userId` is the verified Supabase user id):
 * - `amo-2027:wizard:draft:v1:<userId>`   -> draft envelope
 * - `amo-2027:dashboard:project:v1:<userId>` -> committed project envelope
 *
 * The envelope also repeats `userId`, and reads verify it matches the caller:
 * a value copied under another account's key fails closed as corrupt. Signing
 * in as user B on the same browser therefore never exposes or mutates user A's
 * draft or project, and clear/demo-reset only removes the current user's keys.
 * Legacy unscoped keys from earlier builds are ignored (never read).
 */
import {
  approvedProjectSnapshotSchema,
  wizardDraftSchema,
  type ApprovedProjectSnapshot,
  type WizardDraft,
} from "@/lib/contracts";
import { AmoWizardError, issuesFromZod } from "./errors";

export const STORAGE_NAMESPACE = "amo-2027" as const;
export const STORAGE_VERSION = 1 as const;

export const WIZARD_DRAFT_STORAGE_PREFIX = "amo-2027:wizard:draft:v1";
export const DASHBOARD_PROJECT_STORAGE_PREFIX = "amo-2027:dashboard:project:v1";

/** Build the per-account storage key for a namespaced, versioned prefix. */
export function scopedStorageKey(prefix: string, userId: string): string {
  return `${prefix}:${encodeURIComponent(userId)}`;
}

export function wizardDraftStorageKey(userId: string): string {
  return scopedStorageKey(WIZARD_DRAFT_STORAGE_PREFIX, userId);
}

export function dashboardProjectStorageKey(userId: string): string {
  return scopedStorageKey(DASHBOARD_PROJECT_STORAGE_PREFIX, userId);
}

/** Minimal subset of the Web Storage API used by the mock (easy to fake in tests). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StoredEnvelope {
  namespace: typeof STORAGE_NAMESPACE;
  version: typeof STORAGE_VERSION;
  /** Verified Supabase user id that owns this value. */
  userId: string;
  savedAt: string;
  data: unknown;
}

export type EnvelopeRead =
  | { status: "missing" }
  | { status: "corrupt"; reason: string }
  | { status: "ok"; data: unknown };

export type DraftRead =
  | { status: "missing" }
  | { status: "corrupt"; reason: string }
  | { status: "ok"; draft: WizardDraft };

export type ProjectRead =
  | { status: "missing" }
  | { status: "corrupt"; reason: string }
  | { status: "ok"; project: ApprovedProjectSnapshot };

/** In-memory storage for tests and non-browser environments. */
export function createMemoryStorage(seed?: Record<string, string>): StorageLike & {
  dump(): Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(seed ?? {}));
  return {
    getItem(key) {
      return map.has(key) ? (map.get(key) as string) : null;
    },
    setItem(key, value) {
      map.set(key, value);
    },
    removeItem(key) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

/** Resolve browser localStorage, or `null` when unavailable/blocked. */
export function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function writeEnvelope(
  storage: StorageLike,
  key: string,
  data: unknown,
  savedAt: string,
  userId: string,
): void {
  const envelope: StoredEnvelope = {
    namespace: STORAGE_NAMESPACE,
    version: STORAGE_VERSION,
    userId,
    savedAt,
    data,
  };
  try {
    storage.setItem(key, JSON.stringify(envelope));
  } catch {
    throw new AmoWizardError(
      "STORAGE_UNAVAILABLE",
      "This browser could not save the demo data. Check that local storage is available and try again.",
    );
  }
}

function corruptEnvelope(reason: string): EnvelopeRead {
  return { status: "corrupt", reason };
}

function parseEnvelope(raw: string, userId: string): EnvelopeRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return corruptEnvelope("The saved demo data is not valid JSON.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return corruptEnvelope("The saved demo data has an unexpected shape.");
  }
  const envelope = parsed as Partial<StoredEnvelope>;
  if (envelope.namespace !== STORAGE_NAMESPACE || envelope.version !== STORAGE_VERSION) {
    return corruptEnvelope(
      "The saved demo data uses an unsupported storage version. Reset the demo data to continue.",
    );
  }
  if (envelope.userId !== userId) {
    return corruptEnvelope(
      "The saved demo data belongs to a different account. Sign in with that account or reset the demo data for this account.",
    );
  }
  if (!("data" in envelope) || envelope.data === undefined) {
    return corruptEnvelope("The saved demo data is missing its payload.");
  }
  return { status: "ok", data: envelope.data };
}

export function readEnvelope(storage: StorageLike, key: string, userId: string): EnvelopeRead {
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    throw new AmoWizardError(
      "STORAGE_UNAVAILABLE",
      "This browser blocked access to local storage, so the demo data could not be read.",
    );
  }
  if (raw === null) return { status: "missing" };
  return parseEnvelope(raw, userId);
}

function clearKey(storage: StorageLike, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    throw new AmoWizardError(
      "STORAGE_UNAVAILABLE",
      "This browser blocked access to local storage, so the demo data could not be cleared.",
    );
  }
}

// ---------------------------------------------------------------------------
// Wizard draft (scoped to the signed-in user)
// ---------------------------------------------------------------------------

/** Read and validate the current user's saved draft. Corrupt/foreign data is never parsed. */
export function readStoredDraft(storage: StorageLike, userId: string): DraftRead {
  const envelope = readEnvelope(storage, wizardDraftStorageKey(userId), userId);
  if (envelope.status !== "ok") return envelope;
  const parsed = wizardDraftSchema.safeParse(envelope.data);
  if (!parsed.success) {
    return {
      status: "corrupt",
      reason: `The saved draft does not match the current contract: ${
        issuesFromZod(parsed.error)[0]?.message ?? "invalid draft"
      }`,
    };
  }
  return { status: "ok", draft: parsed.data };
}

/** Validate then persist the current user's draft. Refuses to write an invalid draft. */
export function writeStoredDraft(
  storage: StorageLike,
  draft: WizardDraft,
  savedAt: string,
  userId: string,
): void {
  const parsed = wizardDraftSchema.safeParse(draft);
  if (!parsed.success) {
    throw new AmoWizardError(
      "INVALID_STATE",
      "Refusing to save a draft that does not match the current contract.",
      issuesFromZod(parsed.error),
    );
  }
  writeEnvelope(storage, wizardDraftStorageKey(userId), parsed.data, savedAt, userId);
}

/** Remove only the current user's draft. */
export function clearStoredDraft(storage: StorageLike, userId: string): void {
  clearKey(storage, wizardDraftStorageKey(userId));
}

// ---------------------------------------------------------------------------
// Committed demo project (scoped to the signed-in user)
// ---------------------------------------------------------------------------

/** Read and validate the current user's committed demo project. */
export function readStoredProject(storage: StorageLike, userId: string): ProjectRead {
  const envelope = readEnvelope(storage, dashboardProjectStorageKey(userId), userId);
  if (envelope.status !== "ok") return envelope;
  const parsed = approvedProjectSnapshotSchema.safeParse(envelope.data);
  if (!parsed.success) {
    return {
      status: "corrupt",
      reason: `The saved project does not match the current contract: ${
        issuesFromZod(parsed.error)[0]?.message ?? "invalid project"
      }`,
    };
  }
  return { status: "ok", project: parsed.data };
}

/** Validate then persist the current user's committed demo project. */
export function writeStoredProject(
  storage: StorageLike,
  project: ApprovedProjectSnapshot,
  savedAt: string,
  userId: string,
): void {
  const parsed = approvedProjectSnapshotSchema.safeParse(project);
  if (!parsed.success) {
    throw new AmoWizardError(
      "INVALID_STATE",
      "Refusing to save a project that does not match the current contract.",
      issuesFromZod(parsed.error),
    );
  }
  writeEnvelope(storage, dashboardProjectStorageKey(userId), parsed.data, savedAt, userId);
}

/** Remove only the current user's committed demo project. */
export function clearStoredProject(storage: StorageLike, userId: string): void {
  clearKey(storage, dashboardProjectStorageKey(userId));
}

/**
 * Clear the current user's draft and committed demo project (demo reset /
 * recovery). Other accounts' data in the same browser is left untouched.
 */
export function clearDemoData(storage: StorageLike, userId: string): void {
  clearStoredDraft(storage, userId);
  clearStoredProject(storage, userId);
}
