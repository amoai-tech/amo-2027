/**
 * AMO 2027 — strategy tool error contract.
 *
 * Strategy tools never throw raw errors at the model and never return stack
 * traces, SQL, auth internals or other user data. Every failure is a small,
 * typed, model-safe value that still validates against the tool's output
 * schema, so Mastra's output validation never turns an expected failure (for
 * example "no profile saved yet") into an opaque tool error.
 */
import { z } from "zod";

export const strategyErrorCodeSchema = z.enum([
  "UNAUTHENTICATED",
  "PROFILE_REQUIRED",
  "DIAGNOSTICS_REQUIRED",
  "RECOMMENDATIONS_REQUIRED",
  "NO_RECOMMENDATION",
  "INVALID_SELECTION",
  "UNKNOWN_SERVICE",
  "SERVICE_NOT_RECOMMENDED",
  "STALE_WORKSPACE",
  "INTERNAL",
]);
export type StrategyErrorCode = z.infer<typeof strategyErrorCodeSchema>;

/** Safe error envelope returned by every `amo-strategy-*` tool. */
export const strategyToolErrorSchema = z.strictObject({
  ok: z.literal(false),
  error: z.strictObject({
    code: strategyErrorCodeSchema,
    message: z.string().trim().min(1).max(500),
  }),
});
export type StrategyToolError = z.infer<typeof strategyToolErrorSchema>;

/** Build a bounded, model-safe tool error. */
export function toolError(code: StrategyErrorCode, message: string): StrategyToolError {
  const clipped = message.trim().slice(0, 500);
  return {
    ok: false,
    error: {
      code,
      message: clipped.length > 0 ? clipped : "The request could not be completed.",
    },
  };
}

/**
 * Thrown by a workspace store when a compare-and-set write loses a race: the
 * persisted revision no longer matches the revision the writer read. The tool
 * layer maps it to the safe `STALE_WORKSPACE` error instead of overwriting
 * newer state.
 */
export class StrategyWorkspaceConflictError extends Error {
  constructor(message = "The strategy workspace changed while it was being saved.") {
    super(message);
    this.name = "StrategyWorkspaceConflictError";
  }
}

/**
 * Domain error raised by the deterministic catalog functions. The tool layer
 * maps it to `toolError`; the workflow step lets it fail the run so a bad
 * selection can never produce a persisted brief.
 */
export class StrategyPlanError extends Error {
  readonly code: StrategyErrorCode;

  constructor(code: StrategyErrorCode, message: string) {
    super(message);
    this.name = "StrategyPlanError";
    this.code = code;
  }
}
