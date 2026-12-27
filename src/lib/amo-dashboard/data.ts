/**
 * AMO 2027 dashboard — data source boundary (localStorage MOCK).
 *
 * The dashboard never reads localStorage directly. It asks a
 * `DashboardDataSource` for the committed project and handles loading, empty
 * and error states. Today `createLocalDashboardSource(userId)` reads the demo
 * project committed by the mock approval boundary under the signed-in user's
 * storage key (`amo-2027:dashboard:project:v1:<userId>`); another account on
 * the same browser sees its own (empty) state. When the backend lands, replace
 * it with an owner-scoped server query that rehydrates
 * `approvedProjectSnapshotSchema` from `projects`, `roadmap_phases` and
 * `project_tasks` (RLS-protected; ownership is derived from verified claims,
 * never from the client):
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
 * The UI's hook takes the signed-in user id and an optional source, so this
 * swap stays a one-line change.
 */
import { approvedProjectSnapshotSchema, reviewSnapshotSchema } from "@/lib/contracts";
import { createClient } from "@/lib/supabase/client";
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
 * Read the current user's committed demo project from the mock store. Returns
 * `null` when this account has no approved project yet (including when only a
 * different account has one in the same browser); throws
 * `DashboardDataError` for blocked storage or corrupt/unsupported saved data
 * (the UI shows an error state with retry / reset instead of crashing).
 */
export async function loadDashboardProject(
  userId: string,
  storage?: StorageLike,
): Promise<ApprovedProjectSnapshot | null> {
  const resolved = resolveStorage(storage);
  let read: ReturnType<typeof readStoredProject>;
  try {
    read = readStoredProject(resolved, userId);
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

/**
 * Clear the current user's demo project and draft so a corrupt local demo can
 * recover. Other accounts' keys in the same browser are left untouched.
 */
export function resetDemoData(userId: string, storage?: StorageLike): void {
  const resolved = resolveStorage(storage);
  try {
    clearDemoData(resolved, userId);
  } catch (error) {
    if (isAmoWizardError(error)) throw new DashboardDataError("STORAGE_UNAVAILABLE", error.message);
    throw error;
  }
}

/** Local mock source for one signed-in user (default for the demo). */
export function createLocalDashboardSource(
  userId: string,
  storage?: StorageLike,
): DashboardDataSource {
  return {
    loadProject: () => loadDashboardProject(userId, storage),
  };
}

/** Authenticated read; database RLS determines ownership, never a client user ID. */
export function createSupabaseDashboardSource(client = createClient()): DashboardDataSource {
  return createDashboardSource(async () => {
    const { data: row, error } = await client.from("projects")
      .select("id, source_session_id, source_revision, name, status, approved_at, approved_brief, roadmap_phases(id, position, title, target_date, status, project_tasks(id, position, title, status, due_date, completed_at))")
      .order("approved_at", { ascending: false }).order("id", { ascending: false })
      .limit(1).maybeSingle();
    if (error) throw new DashboardDataError("SERVER", "Unable to load your project.");
    if (!row) return null;
    const brief = reviewSnapshotSchema.safeParse(row.approved_brief);
    if (!brief.success) throw new DashboardDataError("CORRUPT_PROJECT", "The saved project could not be validated.");
    const parsed = approvedProjectSnapshotSchema.safeParse({
      schemaVersion: 1, id: row.id, sourceSessionId: row.source_session_id,
      sourceRevision: row.source_revision, name: row.name, status: row.status,
      approvedAt: row.approved_at, approvedBrief: brief.data,
      phases: [...row.roadmap_phases].sort((a, b) => a.position - b.position).map(phase => ({
        id: phase.id, position: phase.position, title: phase.title,
        targetDate: phase.target_date, status: phase.status,
        serviceIds: brief.data.strategyBrief.roadmap.phases.find(p => p.position === phase.position)?.serviceIds,
        tasks: [...phase.project_tasks].sort((a, b) => a.position - b.position).map(task => ({
          id: task.id, position: task.position, title: task.title, status: task.status,
          dueDate: task.due_date, completedAt: task.completed_at,
        })),
      })),
    });
    if (!parsed.success) throw new DashboardDataError("CORRUPT_PROJECT", "The saved project could not be validated.");
    return parsed.data;
  });
}

const defaultSources = new Map<string, DashboardDataSource>();

/** Per-user dashboard source used by the UI; replace with the server source when ready. */
export function getDashboardSource(userId: string): DashboardDataSource {
  const existing = defaultSources.get(userId);
  if (existing) return existing;
  const created = createSupabaseDashboardSource();
  defaultSources.set(userId, created);
  return created;
}
