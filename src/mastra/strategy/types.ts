/**
 * AMO 2027 — shared types for the deterministic strategy catalog.
 *
 * Kept separate from the catalog data and the ranking/planning logic so each
 * module stays small and focused.
 */
import type { EffortLevel, ImpactLevel, ReadinessLevel } from "@/lib/contracts";

/** Roadmap phases are 1–3; a service is first delivered in one of them. */
export type ServicePhase = 1 | 2 | 3;

export type SignalField =
  | "goals"
  | "painPoints"
  | "constraints"
  | "currentTools"
  | "unknowns"
  | "volume"
  | "industry"
  | "offerings"
  | "segments"
  | "objectives"
  | "website";

export interface ServiceSignal {
  weight: number;
  fields: readonly SignalField[];
  /**
   * Lowercase keywords matched at word boundaries (a trailing `*` allows a
   * word prefix), so "miss" does not match "commission", "book" does not match
   * "Facebook" and "web" does not match "webinar". An empty list means a
   * presence check: a public website exists, or a counted volume is known.
   */
  keywords: readonly string[];
  /** Human-readable reason shown in the recommendation rationale. */
  reason: string;
}

export interface CatalogService {
  id: string;
  name: string;
  summary: string;
  capabilities: readonly string[];
  phase: ServicePhase;
  impact: ImpactLevel;
  effort: EffortLevel;
  /** Baseline readiness for the service; capped by the diagnostics readiness. */
  readiness: ReadinessLevel;
  prerequisites: readonly string[];
  assumptions: readonly string[];
  setupTasks: readonly string[];
  launchTasks: readonly string[];
  successCriteria: readonly { description: string; metric: string; target: string }[];
  signals: readonly ServiceSignal[];
}

/** Tool/JSON-friendly catalog entry (no scoring signals or internal weights). */
export interface CatalogSummaryEntry {
  id: string;
  name: string;
  summary: string;
  capabilities: string[];
  phase: ServicePhase;
  impact: ImpactLevel;
  effort: EffortLevel;
  readiness: ReadinessLevel;
  prerequisites: string[];
}
