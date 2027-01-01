/**
 * AMO 2027 wizard -> durable AI workspace synchronization.
 *
 * The wizard draft is the source of truth for confirmed answers and approval.
 * Saving steps 1/2 also aligns the strategy agent's workspace so recommendations
 * and briefs are derived from the customer-confirmed facts. Steps 3/4 are only
 * written when their service ids are present in the workspace's current
 * approved-catalog recommendations; the deterministic wizard fallback never
 * pollutes the agent's catalog state.
 *
 * All writes use the workspace store's compare-and-set seam. On a concurrent
 * edit the whole step is retried (read -> apply -> set); after bounded retries
 * the conflict is surfaced instead of overwriting the other writer.
 */
import {
  emptyStrategyWorkspaceState,
  type BusinessProfile,
  type Diagnostics,
  type RecommendationSet,
  type StrategyBrief,
  type StrategyWorkspaceState,
} from "@/lib/contracts";
import { StrategyWorkspaceConflictError } from "@/mastra/strategy/errors";
import type { StrategyWorkspaceStore } from "@/mastra/strategy/state";
import type { StepAnswerInput } from "./state";
import { jsonEqual } from "./util";

/** Accepted service ids in saved recommendation order. */
export function acceptedServiceIds(set: RecommendationSet): string[] {
  const seen = new Set<string>();
  const accepted: string[] = [];
  for (const recommendation of set.recommendations) {
    if (recommendation.decision !== "accepted" || seen.has(recommendation.serviceId)) continue;
    seen.add(recommendation.serviceId);
    accepted.push(recommendation.serviceId);
  }
  return accepted;
}

/** Order-independent service-id set equality (duplicate ids are ignored). */
export function sameServiceIdSet(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  const left = new Set(a);
  const right = new Set(b);
  if (left.size !== right.size) return false;
  for (const id of left) {
    if (!right.has(id)) return false;
  }
  return true;
}

function allProposed(state: StrategyWorkspaceState, ids: ReadonlyArray<string>): boolean {
  if (state.recommendations.length === 0) return false;
  const proposed = new Set(state.recommendations.map((item) => item.serviceId));
  return ids.every((id) => proposed.has(id));
}

/**
 * Apply one confirmed wizard step to a workspace state. Returns the same
 * object when nothing needs to change; callers use identity to avoid a write.
 */
function applyProfileStep(
  current: StrategyWorkspaceState,
  profile: BusinessProfile,
): StrategyWorkspaceState {
  if (jsonEqual(current.profile, profile)) return current;
  return {
    ...current,
    profile,
    diagnostics: null,
    recommendations: [],
    selectedServiceIds: [],
    strategyBrief: null,
  };
}

function applyDiagnosticsStep(
  current: StrategyWorkspaceState,
  diagnostics: Diagnostics,
): StrategyWorkspaceState {
  if (jsonEqual(current.diagnostics, diagnostics)) return current;
  return {
    ...current,
    diagnostics,
    recommendations: [],
    selectedServiceIds: [],
    strategyBrief: null,
  };
}

function applySelectionStep(
  current: StrategyWorkspaceState,
  set: RecommendationSet,
): StrategyWorkspaceState {
  const accepted = acceptedServiceIds(set);
  if (!allProposed(current, accepted)) return current;
  const selectionChanged = !sameServiceIdSet(current.selectedServiceIds, accepted);
  const briefMismatch =
    current.strategyBrief !== null &&
    !sameServiceIdSet(current.strategyBrief.selectedServiceIds, accepted);
  if (!selectionChanged && !briefMismatch) return current;
  return {
    ...current,
    selectedServiceIds: accepted,
    strategyBrief: null,
  };
}

function applyBriefStep(
  current: StrategyWorkspaceState,
  brief: StrategyBrief,
): StrategyWorkspaceState {
  const selected = brief.selectedServiceIds;
  if (!allProposed(current, selected)) return current;
  if (
    jsonEqual(current.strategyBrief, brief) &&
    sameServiceIdSet(current.selectedServiceIds, selected)
  ) {
    return current;
  }
  return {
    ...current,
    selectedServiceIds: selected,
    strategyBrief: brief,
  };
}

export function applyWorkspaceStep(
  current: StrategyWorkspaceState,
  input: StepAnswerInput,
): StrategyWorkspaceState {
  switch (input.step) {
    case 1:
      return applyProfileStep(current, input.answers);
    case 2:
      return applyDiagnosticsStep(current, input.answers);
    case 3:
      return applySelectionStep(current, input.answers);
    case 4:
      return applyBriefStep(current, input.answers);
  }
}

export interface AiWorkspaceSyncOptions {
  now?: () => string;
  maxAttempts?: number;
}

/**
 * Read-modify-write one confirmed wizard step into the owner's workspace.
 * Returns the saved state, the unchanged current state, or null when there is
 * no workspace and the step has nothing to sync.
 */
export async function syncAiWorkspaceStep(
  store: StrategyWorkspaceStore,
  userId: string,
  input: StepAnswerInput,
  options: AiWorkspaceSyncOptions = {},
): Promise<StrategyWorkspaceState | null> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const now = options.now ?? (() => new Date().toISOString());

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const existing = await store.get(userId);
      const base = existing ?? emptyStrategyWorkspaceState();
      const next = applyWorkspaceStep(base, input);
      if (next === base) return existing ?? null;

      const saved: StrategyWorkspaceState = {
        ...next,
        revision: base.revision + 1,
        updatedAt: now(),
      };
      await store.set(userId, saved, base.revision);
      return saved;
    } catch (error) {
      if (error instanceof StrategyWorkspaceConflictError && attempt < maxAttempts - 1) {
        continue;
      }
      throw error;
    }
  }

  throw new Error("The strategy workspace could not be synchronized.");
}
