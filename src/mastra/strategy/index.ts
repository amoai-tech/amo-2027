/**
 * AMO 2027 — strategy domain barrel.
 *
 * `catalog.ts` holds the five-service data; `ranking.ts`, `plan.ts` and
 * `brief.ts` hold the deterministic ranking/roadmap/brief logic; `state.ts`
 * holds identity + the workspace store; `errors.ts` holds the safe error
 * contract. External callers (tools, workflow, agent, tests) import here.
 *
 * Explicit re-exports (not `export *`) keep Node's ESM named-export analysis
 * working under `tsx --test` on Node 22, matching `src/lib/contracts`.
 */
export {
  CATALOG,
  CATALOG_BY_ID,
  CATALOG_SERVICE_IDS,
  catalogSummary,
} from "./catalog";
export type { CatalogService, CatalogSummaryEntry, ServicePhase, ServiceSignal, SignalField } from "./types";
export { MIN_RECOMMENDATION_SCORE, keywordMatches, rankServices, validateSelection } from "./ranking";
export { buildRoadmap, generateStrategyPlan } from "./plan";
export type { BuildRoadmapInput, GenerateStrategyPlanInput, StrategyPlan } from "./plan";
export { assembleStrategyBrief } from "./brief";
export type { AssembleBriefInput } from "./brief";
export {
  InMemoryStrategyWorkspaceStore,
  STRATEGY_STORE_KEY,
  STRATEGY_USER_KEY,
  createInMemoryStrategyWorkspaceStore,
  createStrategyRequestContext,
  defaultStrategyWorkspaceStore,
  emptyStrategyWorkspaceState,
  resolveStrategyRequestContext,
  strategyRequestUserSchema,
  strategyWorkspaceStateSchema,
} from "./state";
export { createSupabaseStrategyWorkspaceStore } from "./supabase-workspace-store";
export type {
  StrategyContextResult,
  StrategyRequestUser,
  StrategyToolContext,
  StrategyWorkspaceState,
  StrategyWorkspaceStore,
} from "./state";
export {
  StrategyPlanError,
  StrategyWorkspaceConflictError,
  strategyErrorCodeSchema,
  strategyToolErrorSchema,
  toolError,
} from "./errors";
export type { StrategyErrorCode, StrategyToolError } from "./errors";
