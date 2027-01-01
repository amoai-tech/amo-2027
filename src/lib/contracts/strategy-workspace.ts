import { z } from "zod";
import {
  businessProfileSchema,
  isoDateTimeSchema,
  serviceIdSchema,
} from "./business-profile";
import { diagnosticsSchema } from "./diagnostics";
import {
  recommendationDraftListSchema,
  strategyBriefSchema,
} from "./strategy";
import { revisionSchema } from "./wizard";

/**
 * AMO 2027 — durable AI strategy workspace state.
 *
 * This is the agent's collaboration draft, separate from the wizard's
 * confirmed answers and approval. It carries only undecided recommendation
 * proposals; the user's accept/reject decisions and the approved project stay
 * in the wizard's own revision-checked RPCs.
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
