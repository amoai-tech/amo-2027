import { AsyncLocalStorage } from "node:async_hooks";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/lib/supabase/database.types";

/**
 * AMO-2027 — per-provider-call budget for paid model inference.
 *
 * The 0004 request ledger protects per-user request rate limits and cannot see
 * retries or multiple model calls inside one agent run. This module gives every
 * provider attempt its own durable reservation through the 0005 RPCs:
 *   reserve_ai_model_call -> pre-authorize one provider call
 *   settle_ai_model_call  -> replace the reservation with actual token cost
 *
 * The route installs a Supabase-backed ModelBudget in AsyncLocalStorage for
 * every metered request. The model wrapper reads that ambient budget at call
 * time, so all Mastra agents (including the default and strategy agents) are
 * covered without passing a client through every tool or model factory.
 *
 * The budget RPCs are server-only. The route uses the dedicated service-role
 * admin client and passes the owner id from the verified session explicitly;
 * the database helper binds transaction-local claims before applying RLS.
 *
 * A missing budget in a built runtime fails closed. Development/test may call
 * models without a budget for offline work and Mastra Studio.
 */

const BUDGET_MODEL_CAP = 2048;

export type ModelBudgetDenyReason =
  | "invalid_request"
  | "not_configured"
  | "budget_disabled"
  | "prompt_too_large"
  | "model_not_priced"
  | "global_budget_exhausted"
  | "global_call_limit"
  | "per_user_budget_exhausted"
  | "unavailable";

export type ModelBudgetReservation =
  | {
      allowed: true;
      callId: number;
      maxPromptChars: number;
      maxOutputTokens: number;
      reservedCostMicrousd: number;
    }
  | { allowed: false; reason: ModelBudgetDenyReason };

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface ModelBudget {
  reserveModelCall(input: { model: string; promptChars: number }): Promise<ModelBudgetReservation>;
  settleModelCall(callId: number, usage: ModelUsage): Promise<void>;
}

const allowedReservationSchema = z
  .object({
    allowed: z.literal(true),
    call_id: z.union([z.number(), z.string().regex(/^\d+$/)]).transform((value) => Number(value)),
    max_prompt_chars: z.number().int().positive(),
    max_output_limit: z.number().int().positive(),
    reserved_cost_microusd: z.number().int().nonnegative(),
  })
  .passthrough();

const deniedReservationSchema = z
  .object({
    allowed: z.literal(false),
    reason: z.enum([
      "invalid_request",
      "not_configured",
      "budget_disabled",
      "prompt_too_large",
      "model_not_priced",
      "global_budget_exhausted",
      "global_call_limit",
      "per_user_budget_exhausted",
    ]),
  })
  .passthrough();

function parseReservation(value: unknown): ModelBudgetReservation {
  const allowed = allowedReservationSchema.safeParse(value);
  if (allowed.success) {
    return {
      allowed: true,
      callId: allowed.data.call_id,
      maxPromptChars: allowed.data.max_prompt_chars,
      maxOutputTokens: allowed.data.max_output_limit,
      reservedCostMicrousd: allowed.data.reserved_cost_microusd,
    };
  }
  const denied = deniedReservationSchema.safeParse(value);
  if (denied.success) return { allowed: false, reason: denied.data.reason };
  return { allowed: false, reason: "unavailable" };
}

export function createSupabaseModelBudget(
  client: SupabaseClient<Database>,
  ownerId: string,
): ModelBudget {
  return {
    async reserveModelCall(input) {
      try {
        const { data, error } = await client.rpc("reserve_ai_model_call", {
          p_owner_id: ownerId,
          p_model: input.model,
          p_prompt_chars: input.promptChars,
        });
        if (error) return { allowed: false, reason: "unavailable" };
        return parseReservation(data);
      } catch {
        return { allowed: false, reason: "unavailable" };
      }
    },
    async settleModelCall(callId, usage) {
      try {
        await client.rpc("settle_ai_model_call", {
          p_owner_id: ownerId,
          p_call_id: callId,
          p_input_tokens: Math.max(0, Math.trunc(usage.inputTokens)),
          p_output_tokens: Math.max(0, Math.trunc(usage.outputTokens)),
        });
      } catch {
        // No exception reaches the stream: an unsettled call keeps its larger
        // reservation, which is the conservative choice for the global budget.
      }
    },
  };
}

const budgetStorage = new AsyncLocalStorage<ModelBudget>();

export function runWithModelBudget<T>(budget: ModelBudget, fn: () => T): T {
  return budgetStorage.run(budget, fn);
}

export function getAmbientModelBudget(): ModelBudget | undefined {
  return budgetStorage.getStore();
}

const budgetErrorMessages: Record<ModelBudgetDenyReason, string> = {
  invalid_request: "AI inference budget request is invalid.",
  not_configured: "AI inference budget controls are unavailable.",
  budget_disabled: "AI inference budget controls are disabled.",
  prompt_too_large: "This request is too large for the approved AI testing budget.",
  model_not_priced:
    "This model is not configured for the approved AI testing budget.",
  global_budget_exhausted: "The approved AI testing budget is exhausted.",
  global_call_limit: "The approved AI testing model-call limit has been reached.",
  per_user_budget_exhausted: "The daily AI inference budget for this account is exhausted.",
  unavailable: "AI inference budget controls are unavailable.",
};

export class AiModelBudgetError extends Error {
  readonly code: ModelBudgetDenyReason;

  constructor(code: ModelBudgetDenyReason) {
    super(budgetErrorMessages[code]);
    this.name = "AiModelBudgetError";
    this.code = code;
  }
}

/**
 * Only the fields the model wrapper needs. The provider model passes these
 * through unchanged; clamping maxOutputTokens is deliberate and mandatory when
 * a budget is active.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type BudgetedModelLike = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  doGenerate(options: any): PromiseLike<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  doStream(options: any): PromiseLike<{ stream: ReadableStream<any> }>;
};

function tokenNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.trunc(value));
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    if ("total" in record) return tokenNumber(record.total);
  }
  return null;
}

export function extractModelUsage(
  usage: unknown,
  provider?: string,
): ModelUsage | null {
  if (typeof usage !== "object" || usage === null) return null;
  const record = usage as Record<string, unknown>;
  const inputTokens =
    tokenNumber(record.inputTokens) ?? tokenNumber(record.promptTokens);
  const rawOutput = record.outputTokens ?? record.completionTokens;
  const outputTokens = tokenNumber(rawOutput);
  if (inputTokens === null || outputTokens === null) return null;
  // A zero/zero result usually means the provider did not report usage; leave
  // the reservation in force instead of prematurely releasing it.
  if (inputTokens === 0 && outputTokens === 0) return null;
  // AI SDK V2 Google reports reasoning/thinking tokens separately from
  // outputTokens, while totalTokens includes them; they are billed at the
  // output rate. V2 OpenAI already includes reasoning in outputTokens, so do
  // not add it again. V3 nested output objects carry `reasoning` inside
  // `total`, so do not add it there either.
  const reasoningTokens =
    provider?.toLowerCase() === "google" &&
    typeof rawOutput !== "object"
      ? (tokenNumber(record.reasoningTokens) ?? 0)
      : 0;
  return { inputTokens, outputTokens: outputTokens + reasoningTokens };
}

function countPromptChars(options: unknown): number {
  if (typeof options !== "object" || options === null) return 0;
  const record = options as Record<string, unknown>;
  const serialized = JSON.stringify({
    prompt: record.prompt,
    tools: record.tools ?? [],
  });
  if (serialized === undefined) return 0;
  return serialized.length;
}

async function prepareCall(
  options: unknown,
  modelLabel: string,
): Promise<{
  options: unknown;
  budget?: ModelBudget;
  callId?: number;
}> {
  const budget = getAmbientModelBudget();
  if (!budget) {
    if (process.env.NODE_ENV === "production") {
      throw new AiModelBudgetError("unavailable");
    }
    return { options };
  }

  let promptChars: number;
  try {
    promptChars = countPromptChars(options);
  } catch {
    throw new AiModelBudgetError("unavailable");
  }

  const reservation = await budget.reserveModelCall({
    model: modelLabel,
    promptChars,
  });
  if (!reservation.allowed) throw new AiModelBudgetError(reservation.reason);
  if (promptChars > reservation.maxPromptChars) {
    throw new AiModelBudgetError("prompt_too_large");
  }

  const record =
    typeof options === "object" && options !== null
      ? (options as Record<string, unknown>)
      : {};
  const requested = record.maxOutputTokens;
  const requestedTokens =
    typeof requested === "number" && Number.isFinite(requested) && requested > 0
      ? Math.trunc(requested)
      : reservation.maxOutputTokens;
  const maxOutputTokens = Math.min(requestedTokens, reservation.maxOutputTokens);

  return {
    options: { ...record, maxOutputTokens },
    budget,
    callId: reservation.callId,
  };
}

async function settleIfUsage(
  budget: ModelBudget | undefined,
  callId: number | undefined,
  usage: unknown,
  provider?: string,
): Promise<void> {
  if (!budget || callId === undefined) return;
  const tokens = extractModelUsage(usage, provider);
  if (!tokens) return;
  try {
    await budget.settleModelCall(callId, tokens);
  } catch {
    // The reservation remains in force if settlement fails.
  }
}

/**
 * Wrap an AI SDK provider model so every doGenerate/doStream attempt reserves
 * budget first. The wrapper is transparent when no budget is installed in
 * development/test and fails closed when one is required in a built runtime.
 */
export function withModelCallBudget<T extends BudgetedModelLike>(
  base: T,
  modelLabel: string,
): T {
  const provider = modelLabel.includes(":")
    ? modelLabel.slice(0, modelLabel.indexOf(":")).toLowerCase()
    : undefined;
  return new Proxy(base, {
    get(target, property, receiver) {
      if (property === "doGenerate") {
        return async (options: unknown) => {
          const prepared = await prepareCall(options, modelLabel);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const result = await target.doGenerate(prepared.options as any);
          await settleIfUsage(
            prepared.budget,
            prepared.callId,
            result?.usage,
            provider,
          );
          return result;
        };
      }
      if (property === "doStream") {
        return async (options: unknown) => {
          const prepared = await prepareCall(options, modelLabel);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const result = await target.doStream(prepared.options as any);
          let settled = false;
          const stream = result.stream.pipeThrough(
            new TransformStream({
              async transform(chunk, controller) {
                if (
                  !settled &&
                  typeof chunk === "object" &&
                  chunk !== null &&
                  (chunk as { type?: unknown }).type === "finish"
                ) {
                  settled = true;
                  await settleIfUsage(
                    prepared.budget,
                    prepared.callId,
                    (chunk as { usage?: unknown }).usage,
                    provider,
                  );
                }
                controller.enqueue(chunk);
              },
            }),
          );
          return { ...result, stream };
        };
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** Kept exported for tests/diagnostics; not used by the runtime. */
export const MODEL_BUDGET_MAX_OUTPUT_TOKENS = BUDGET_MODEL_CAP;
