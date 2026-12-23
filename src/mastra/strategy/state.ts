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
 * Persistence seam: the default store is in-memory and process-local, which is
 * enough to exercise the agent offline. The route/auth integration can inject a
 * Supabase-backed `StrategyWorkspaceStore` on the request context under
 * `STRATEGY_STORE_KEY`; the tools and workflow need no other change.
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
  serviceIdSchema,
  strategyBriefSchema,
  type BusinessProfile,
  type Diagnostics,
  type RecommendationDraft,
  type StrategyBrief,
} from "@/lib/contracts";
import { toolError, type StrategyToolError } from "./errors";

/** RequestContext key holding the server-verified user. */
export const STRATEGY_USER_KEY = "user" as const;
/** RequestContext key holding the workspace store (optional override). */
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
    profile: null,
    diagnostics: null,
    recommendations: [],
    selectedServiceIds: [],
    strategyBrief: null,
    updatedAt: null,
  };
}

export interface StrategyWorkspaceStore {
  /** Read the user's workspace; `undefined` means nothing is saved yet. */
  get(userId: string): StrategyWorkspaceState | undefined;
  /** Replace the user's workspace. Implementations validate before storing. */
  set(userId: string, state: StrategyWorkspaceState): void;
}

function cloneState(state: StrategyWorkspaceState): StrategyWorkspaceState {
  return structuredClone(state);
}

/**
 * Process-local store keyed by verified user id. Suitable for offline tests and
 * a single local process; the lead's auth integration should inject a durable
 * Supabase-backed implementation on the request context for Preview/Production.
 */
export class InMemoryStrategyWorkspaceStore implements StrategyWorkspaceStore {
  private readonly states = new Map<string, StrategyWorkspaceState>();

  get(userId: string): StrategyWorkspaceState | undefined {
    const state = this.states.get(userId);
    return state === undefined ? undefined : cloneState(state);
  }

  set(userId: string, state: StrategyWorkspaceState): void {
    // Same contract schemas as the tools: invalid state never enters the store.
    this.states.set(userId, cloneState(strategyWorkspaceStateSchema.parse(state)));
  }
}

export function createInMemoryStrategyWorkspaceStore(): InMemoryStrategyWorkspaceStore {
  return new InMemoryStrategyWorkspaceStore();
}

/** Default store used when the route does not inject one. */
export const defaultStrategyWorkspaceStore = createInMemoryStrategyWorkspaceStore();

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
 * Fails closed: no user, a malformed user, or a broken injected store never
 * falls back to a shared/default identity.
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

  return {
    ok: true,
    context: {
      user: parsedUser.data,
      store: candidateStore ?? defaultStrategyWorkspaceStore,
    },
  };
}

/**
 * Build a server-side RequestContext for one verified user. The route must call
 * this per request from the verified session, never from client-supplied ids.
 *
 * `MASTRA_RESOURCE_ID_KEY` pins Mastra memory to the same verified user id, so
 * the AG-UI bridge cannot be steered to another user's resource by a client.
 */
export function createStrategyRequestContext(input: {
  user: StrategyRequestUser;
  store?: StrategyWorkspaceStore;
  threadId?: string;
}): RequestContext {
  const user = strategyRequestUserSchema.parse(input.user);
  const requestContext = new RequestContext();
  requestContext.set(STRATEGY_USER_KEY, user);
  requestContext.set(STRATEGY_STORE_KEY, input.store ?? defaultStrategyWorkspaceStore);
  requestContext.set(MASTRA_RESOURCE_ID_KEY, user.id);
  if (input.threadId !== undefined) {
    requestContext.set(MASTRA_THREAD_ID_KEY, input.threadId);
  }
  return requestContext;
}

/** Convenience shape for tests and docs: the saved artifacts, no internals. */
export interface StrategyArtifacts {
  profile: BusinessProfile | null;
  diagnostics: Diagnostics | null;
  recommendations: RecommendationDraft[];
  strategyBrief: StrategyBrief | null;
}

export function readStrategyArtifacts(state: StrategyWorkspaceState | undefined): StrategyArtifacts {
  const current = state ?? emptyStrategyWorkspaceState();
  return {
    profile: current.profile,
    diagnostics: current.diagnostics,
    recommendations: current.recommendations,
    strategyBrief: current.strategyBrief,
  };
}
