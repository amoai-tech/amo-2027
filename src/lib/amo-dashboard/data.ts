/**
 * AMO 2027 dashboard — data source boundary (localStorage MOCK).
 *
 * The dashboard never reads localStorage directly. It asks a
 * `DashboardDataSource` for the committed project and handles loading, empty
 * and error states. Today `createLocalDashboardSource()` reads the demo
 * project committed by the mock approval boundary; when the backend lands,
 * replace it with an owner-scoped server query that rehydrates
 * `approvedProjectSnapshotSchema` from `projects`, `roadmap_phases` and
 * `project_tasks` (RLS-protected; the client never supplies an owner id):
 *
 * ```ts
 * const source = createDashboardSource(async () => {
 *   const res = await fetch("/api/projects/current", { credentials: "include" });
 *   if (res.status === 404) return null;
 *   if (!res.ok) throw new Error("Could not load your project.");
 *   return approvedProjectSnapshotSchema.parse(await res.json());
 * });
 * ```
 *
 * The UI's hook accepts an optional source so this swap is a one-line change.
 */
import { approvedProjectSnapshotSchema } from "@/lib/contracts";
import type { ApprovedProjectSnapshot } from "@/lib/contracts";
import { isAmoWizardError } from "@/lib/amo-wizard/errors";
import {
  clearDemoData,
  getBrowserStorage,
  readStoredProject,
  type StorageLike,
} from "@/lib/amo-wizard/storage";

export type DashboardDataErrorCode = "STORAGE_UNAVAILABLE" | "CORRUPT_PROJECT" | "SERVER";

export class DashboardDataError extends Error {
  readonly code: DashboardDataErrorCode;

  constructor(code: DashboardDataErrorCode, message: string) {
    super(message);
    this.name = "DashboardDataError";
    this.code = code;
  }
}

export interface DashboardDataSource {
  /** Resolve the committed project for the signed-in customer, or `null` when none exists. */
  loadProject(): Promise<ApprovedProjectSnapshot | null>;
}

/** Wrap any loader (mock or server) as a dashboard data source. */
export function createDashboardSource(
  loadProject: () => Promise<ApprovedProjectSnapshot | null>,
): DashboardDataSource {
  return { loadProject };
}

function resolveStorage(storage?: StorageLike): StorageLike {
  const resolved = storage ?? getBrowserStorage();
  if (!resolved) {
    throw new DashboardDataError(
      "STORAGE_UNAVAILABLE",
      "This browser blocked local storage, so the demo project could not be loaded.",
    );
  }
  return resolved;
}

/**
 * Read the committed demo project from the mock store. Returns `null` when no
 * project has been approved yet; throws `DashboardDataError` for blocked
 * storage or corrupt/unsupported saved data (the UI shows an error state with
 * retry / reset instead of crashing).
 */
export async function loadDashboardProject(storage?: StorageLike): Promise<ApprovedProjectSnapshot | null> {
  const resolved = resolveStorage(storage);
  let read: ReturnType<typeof readStoredProject>;
  try {
    read = readStoredProject(resolved);
  } catch (error) {
    if (isAmoWizardError(error)) throw new DashboardDataError("STORAGE_UNAVAILABLE", error.message);
    throw error;
  }
  if (read.status === "missing") return null;
  if (read.status === "corrupt") throw new DashboardDataError("CORRUPT_PROJECT", read.reason);
  // Re-validate at the data boundary so a future server loader has the same
  // fail-closed guarantee as the mock.
  const parsed = approvedProjectSnapshotSchema.safeParse(read.project);
  if (!parsed.success) {
    throw new DashboardDataError(
      "CORRUPT_PROJECT",
      "The saved project does not match the current contract. Reset the demo data and approve the plan again.",
    );
  }
  return parsed.data;
}

/** Clear the demo project and draft so a corrupt local demo can recover. */
export function resetDemoData(storage?: StorageLike): void {
  const resolved = resolveStorage(storage);
  try {
    clearDemoData(resolved);
  } catch (error) {
    if (isAmoWizardError(error)) throw new DashboardDataError("STORAGE_UNAVAILABLE", error.message);
    throw error;
  }
}

/** Local mock source (default for the demo). Swap for a server source later. */
export function createLocalDashboardSource(storage?: StorageLike): DashboardDataSource {
  return {
    loadProject: () => loadDashboardProject(storage),
  };
}

let defaultSource: DashboardDataSource | null = null;

/** Process-wide dashboard source used by the UI; replace with the server source when ready. */
export function getDashboardSource(): DashboardDataSource {
  defaultSource ??= createLocalDashboardSource();
  return defaultSource;
}
