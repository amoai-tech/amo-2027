/**
 * AMO 2027 — request identity and per-user strategy workspace state.
 *
 * Security model:
 * - The signed-in user is read ONLY from Mastra's server-side
 *   `RequestContext` (`"user"` key), which the route/auth layer fills from a
 *   verified Supabase session. No tool accepts an owner id, user id or auth
 *   field from the model/client; strict input schemas reject them.
 * - All state is keyed by the verified user id, so one user's tools can never
 *   read or write another user's profile, diagnostics, proposals or brief.
 * - Recommendations are UNDECIDED `RecommendationDraft` proposals. This store
 *   deliberately has no accepted/rejected/approved fields: acceptance and
 *   approval stay with the wizard review/approval RPCs (AMO-41), never the
 *   agent.
 *
 * Persistence seam: the store interface is Promise-friendly, so a Supabase (or
 * any other async) implementation can be injected on the request context under
 * `STRATEGY_STORE_KEY`. Writes use compare-and-set (`set(userId, state,
 * expectedRevision)`): a store must reject the write with
 * `StrategyWorkspaceConflictError` when the persisted revision differs, so two
 * concurrent read-modify-write turns cannot overwrite each other. The default
 * in-memory store is only used in development/test; outside those environments
 * a missing injected store fails closed with `INTERNAL` instead of silently
 * writing process-local data.
 */
import {
  MASTRA_RESOURCE_ID_KEY,
  MASTRA_THREAD_ID_KEY,
  RequestContext,
} from "@mastra/core/request-context";
import { z } from "zod";
import {
  businessProfileSchema,
  diagnosticsSchema,
  isoDateTimeSchema,
  recommendationDraftListSchema,
  revisionSchema,
  serviceIdSchema,
  strategyBriefSchema,
} from "@/lib/contracts";
import { StrategyWorkspaceConflictError, toolError, type StrategyToolError } from "./errors";

/** RequestContext key holding the server-verified user. */
export const STRATEGY_USER_KEY = "user" as const;
/** RequestContext key holding the workspace store (required outside dev/test). */
export const STRATEGY_STORE_KEY = "amo.strategyStore" as const;

/**
 * Minimal verified-user shape the strategy tools rely on. Extra properties from
 * a Supabase user object are stripped, not trusted; only `id` scopes state.
 */
export const strategyRequestUserSchema = z.object({
  id: z.string().trim().min(1).max(200),
  email: z.string().trim().max(320).optional(),
  name: z.string().trim().min(1).max(200).optional(),
});
export type StrategyRequestUser = z.infer<typeof strategyRequestUserSchema>;

/**
 * Per-user strategy draft. No ownership, decision or approval fields exist:
 * contracts reject forged owner ids, and approval lives in the wizard.
 */
export const strategyWorkspaceStateSchema = z
  .object({
    /** Monotonic optimistic-concurrency revision; incremented on every write. */
    revision: revisionSchema,
    profile: businessProfileSchema.nullable(),
    diagnostics: diagnosticsSchema.nullable(),
    /** Undecided proposals only (never `Recommendation` with a decision). */
    recommendations: recommendationDraftListSchema,
    /** Services the customer explicitly chose for the draft brief. */
    selectedServiceIds: z.array(serviceIdSchema),
    /** Draft strategy brief (a proposal, not an approved plan). */
    strategyBrief: strategyBriefSchema.nullable(),
    updatedAt: isoDateTimeSchema.nullable(),
  })
  .strict();
export type StrategyWorkspaceState = z.infer<typeof strategyWorkspaceStateSchema>;

export function emptyStrategyWorkspaceState(): StrategyWorkspaceState {
  return {
    revision: 0,
    profile: null,
    diagnostics: null,
    recommendations: [],
    selectedServiceIds: [],
    strategyBrief: null,
    updatedAt: null,
  };
}

export interface StrategyWorkspaceStore {
  /**
   * Read the user's workspace (first argument: verified user id); `undefined`
   * means nothing is saved yet. Always Promise-based so a Supabase-backed store
   * can implement the same interface as the in-memory one.
   */
  get: (userId: string) => Promise<StrategyWorkspaceState | undefined>;
  /**
   * Compare-and-set replace of the user's workspace (arguments: verified user
   * id, next state, expected revision = the revision the writer read). A store
   * must reject with `StrategyWorkspaceConflictError` when the persisted
   * revision differs from `expectedRevision`; a durable store should do this
   * atomically (for example `UPDATE ... WHERE revision = expectedRevision`).
   */
  set: (userId: string, next: StrategyWorkspaceState, expectedRevision: number) => Promise<void>;
}

function cloneState(state: StrategyWorkspaceState): StrategyWorkspaceState {
  return structuredClone(state);
}

/**
 * Process-local store keyed by verified user id. Suitable for offline tests and
 * local development; Preview/Production must inject a durable store. Its
 * Promise-returning methods match the async store contract without any I/O.
 */
export class InMemoryStrategyWorkspaceStore implements StrategyWorkspaceStore {
  private readonly states = new Map<string, StrategyWorkspaceState>();

  get(userId: string): Promise<StrategyWorkspaceState | undefined> {
    const state = this.states.get(userId);
    return Promise.resolve(state === undefined ? undefined : cloneState(state));
  }

  set(userId: string, state: StrategyWorkspaceState, expectedRevision: number): Promise<void> {
    const current = this.states.get(userId);
    if ((current?.revision ?? 0) !== expectedRevision) {
      throw new StrategyWorkspaceConflictError();
    }
    // Same contract schemas as the tools: invalid state never enters the store,
    // and the stored revision always advances by exactly one.
    const next = strategyWorkspaceStateSchema.parse({
      ...state,
      revision: expectedRevision + 1,
    });
    this.states.set(userId, cloneState(next));
    return Promise.resolve();
  }
}

export function createInMemoryStrategyWorkspaceStore(): InMemoryStrategyWorkspaceStore {
  return new InMemoryStrategyWorkspaceStore();
}

/** Default store for local development/test when no store is injected. */
export const defaultStrategyWorkspaceStore = createInMemoryStrategyWorkspaceStore();

/**
 * Whether a missing injected store may fall back to process-local memory.
 * Preview/Production must inject a durable store, so they fail closed instead.
 */
function ephemeralStoreAllowed(): boolean {
  const environment = process.env.NODE_ENV;
  return environment === "development" || environment === "test";
}

function isStrategyWorkspaceStore(value: unknown): value is StrategyWorkspaceStore {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<StrategyWorkspaceStore>;
  return typeof candidate.get === "function" && typeof candidate.set === "function";
}

export interface StrategyToolContext {
  user: StrategyRequestUser;
  store: StrategyWorkspaceStore;
}

export type StrategyContextResult =
  | { ok: true; context: StrategyToolContext }
  | { ok: false; error: StrategyToolError };

/**
 * Resolve the verified user and workspace store from server request context.
 * Fails closed: no user, a malformed user, a broken injected store, or a
 * missing store outside development/test never falls back to a shared identity
 * or process-local data.
 */
export function resolveStrategyRequestContext(
  requestContext?: RequestContext,
): StrategyContextResult {
  const rawUser = requestContext?.get(STRATEGY_USER_KEY);
  const parsedUser = strategyRequestUserSchema.safeParse(rawUser);
  if (!parsedUser.success) {
    return {
      ok: false,
      error: toolError(
        "UNAUTHENTICATED",
        "No verified user session is attached to this request. Sign in again and retry.",
      ),
    };
  }

  const candidateStore = requestContext?.get(STRATEGY_STORE_KEY);
  if (candidateStore !== undefined && !isStrategyWorkspaceStore(candidateStore)) {
    return {
      ok: false,
      error: toolError("INTERNAL", "The strategy workspace store is not configured correctly."),
    };
  }
  const store = candidateStore ?? (ephemeralStoreAllowed() ? defaultStrategyWorkspaceStore : undefined);
  if (store === undefined) {
    return {
      ok: false,
      error: toolError(
        "INTERNAL",
        "No strategy workspace store is configured for this request. The server must attach a durable store.",
      ),
    };
  }

  return { ok: true, context: { user: parsedUser.data, store } };
}

/**
 * Build a server-side RequestContext for one verified user. The route must call
 * this per request from the verified session, never from client-supplied ids.
 *
 * `MASTRA_RESOURCE_ID_KEY` pins Mastra memory to the same verified user id, so
 * the AG-UI bridge cannot be steered to another user's resource by a client.
 * In Preview/Production pass a durable `store`; only development/test may omit
 * it and use the process-local default.
 */
export function createStrategyRequestContext(input: {
  user: StrategyRequestUser;
  store?: StrategyWorkspaceStore;
  threadId?: string;
}): RequestContext {
  const user = strategyRequestUserSchema.parse(input.user);
  const requestContext = new RequestContext();
  requestContext.set(STRATEGY_USER_KEY, user);
  const store = input.store ?? (ephemeralStoreAllowed() ? defaultStrategyWorkspaceStore : undefined);
  if (store !== undefined) {
    requestContext.set(STRATEGY_STORE_KEY, store);
  }
  requestContext.set(MASTRA_RESOURCE_ID_KEY, user.id);
  if (input.threadId !== undefined) {
    requestContext.set(MASTRA_THREAD_ID_KEY, input.threadId);
  }
  return requestContext;
}
