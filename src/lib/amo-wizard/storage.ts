/**
 * AMO 2027 — mock persistence adapter (localStorage) for the wizard draft and
 * the committed demo project.
 *
 * MOCK ONLY. Nothing here is a security boundary: the browser owns the data
 * and a user can edit it. The lead replaces these reads/writes with the
 * authorized Supabase RPCs (`save_wizard_step`, `prepare_review`,
 * `approve_wizard`, `start_wizard`) and the owner-scoped project query once
 * auth + RLS land. The storage keys are namespaced and versioned, and every
 * read/write is validated against the shared contracts (fail closed).
 *
 * Keys:
 * - `amo-2027:wizard:draft:v1`   -> `{ namespace, version, savedAt, data: WizardDraft }`
 * - `amo-2027:dashboard:project:v1` -> `{ namespace, version, savedAt, data: ApprovedProjectSnapshot }`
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

export const WIZARD_DRAFT_STORAGE_KEY = "amo-2027:wizard:draft:v1";
export const DASHBOARD_PROJECT_STORAGE_KEY = "amo-2027:dashboard:project:v1";

/** Minimal subset of the Web Storage API used by the mock (easy to fake in tests). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StoredEnvelope {
  namespace: typeof STORAGE_NAMESPACE;
  version: typeof STORAGE_VERSION;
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

function writeEnvelope(storage: StorageLike, key: string, data: unknown, savedAt: string): void {
  const envelope: StoredEnvelope = {
    namespace: STORAGE_NAMESPACE,
    version: STORAGE_VERSION,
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

function parseEnvelope(raw: string): EnvelopeRead {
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
  if (!("data" in envelope) || envelope.data === undefined) {
    return corruptEnvelope("The saved demo data is missing its payload.");
  }
  return { status: "ok", data: envelope.data };
}

export function readEnvelope(storage: StorageLike, key: string): EnvelopeRead {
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
  return parseEnvelope(raw);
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
// Wizard draft
// ---------------------------------------------------------------------------

/** Read and validate the saved draft. Corrupt/unsupported data is reported, never parsed. */
export function readStoredDraft(storage: StorageLike): DraftRead {
  const envelope = readEnvelope(storage, WIZARD_DRAFT_STORAGE_KEY);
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

/** Validate then persist the draft. Refuses to write an invalid draft. */
export function writeStoredDraft(storage: StorageLike, draft: WizardDraft, savedAt: string): void {
  const parsed = wizardDraftSchema.safeParse(draft);
  if (!parsed.success) {
    throw new AmoWizardError(
      "INVALID_STATE",
      "Refusing to save a draft that does not match the current contract.",
      issuesFromZod(parsed.error),
    );
  }
  writeEnvelope(storage, WIZARD_DRAFT_STORAGE_KEY, parsed.data, savedAt);
}

export function clearStoredDraft(storage: StorageLike): void {
  clearKey(storage, WIZARD_DRAFT_STORAGE_KEY);
}

// ---------------------------------------------------------------------------
// Committed demo project
// ---------------------------------------------------------------------------

/** Read and validate the committed demo project. */
export function readStoredProject(storage: StorageLike): ProjectRead {
  const envelope = readEnvelope(storage, DASHBOARD_PROJECT_STORAGE_KEY);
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

/** Validate then persist the committed demo project. */
export function writeStoredProject(
  storage: StorageLike,
  project: ApprovedProjectSnapshot,
  savedAt: string,
): void {
  const parsed = approvedProjectSnapshotSchema.safeParse(project);
  if (!parsed.success) {
    throw new AmoWizardError(
      "INVALID_STATE",
      "Refusing to save a project that does not match the current contract.",
      issuesFromZod(parsed.error),
    );
  }
  writeEnvelope(storage, DASHBOARD_PROJECT_STORAGE_KEY, parsed.data, savedAt);
}

export function clearStoredProject(storage: StorageLike): void {
  clearKey(storage, DASHBOARD_PROJECT_STORAGE_KEY);
}

/** Clear both the draft and the committed demo project (demo reset / recovery). */
export function clearDemoData(storage: StorageLike): void {
  clearStoredDraft(storage);
  clearStoredProject(storage);
}
