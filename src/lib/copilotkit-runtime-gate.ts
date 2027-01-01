import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/lib/supabase/database.types";

/**
 * AMO 2027 — CopilotKit runtime discovery and paid-inference gate.
 *
 * Authenticated agent discovery (`GET /api/copilotkit/info`) is allowed in
 * Preview/Production even while paid inference is disabled: the runtime
 * metadata does not call a model and the console must not fail just because a
 * customer opens the wizard/dashboard. Actual agent execution remains
 * fail-closed unless the owner explicitly approves it and the durable
 * per-user/minute/daily/cost reservation succeeds.
 *
 * Limits live in private.ai_inference_limits and are enforced by the
 * SECURITY DEFINER RPC private.reserve_ai_inference() (owned by the
 * NOLOGIN/NOBYPASSRLS writer). The route passes a reservation callback backed
 * by the verified Supabase session; the RPC derives the owner from the JWT
 * claim, so a client-supplied user id/limit can never influence the decision.
 */

const RUNTIME_DISCOVERY_PATH = "/api/copilotkit/info";
const RUNTIME_BASE_PATH = "/api/copilotkit";

export type RuntimeGateEnv = {
  NODE_ENV?: string;
  AMO_ENABLE_PAID_INFERENCE?: string;
};

export type AiInferenceReservation =
  | {
      allowed: true;
      remainingMinute: number;
      remainingDailyRequests: number;
      remainingDailyCostMicrousd: number;
    }
  | {
      allowed: false;
      reason:
        | "rate_limit"
        | "daily_request_limit"
        | "daily_cost_limit"
        | "not_configured"
        | "unavailable";
      retryAfterSeconds?: number;
    };

const allowedReservationSchema = z
  .object({
    allowed: z.literal(true),
    remaining_minute: z.number().int().nonnegative(),
    remaining_daily_requests: z.number().int().nonnegative(),
    remaining_daily_cost_microusd: z.number().int().nonnegative(),
  })
  .strict();

const deniedReservationSchema = z
  .object({
    allowed: z.literal(false),
    reason: z.enum([
      "rate_limit",
      "daily_request_limit",
      "daily_cost_limit",
      "not_configured",
    ]),
    retry_after_seconds: z.number().int().positive().optional(),
  })
  .strict();

/** Development and tests may run the local demo; every built environment is gated. */
export function isLocalRuntime(env: RuntimeGateEnv = process.env): boolean {
  return env.NODE_ENV === "development" || env.NODE_ENV === "test";
}

/**
 * The flag is deliberately exact: only the literal string `true` approves
 * paid inference. Missing, `false`, `1`, etc. all keep the deployed gate shut.
 */
export function isPaidInferenceApproved(
  env: RuntimeGateEnv = process.env,
): boolean {
  return env.AMO_ENABLE_PAID_INFERENCE === "true";
}

/**
 * The CopilotKit provider fetches this endpoint on every page that mounts the
 * provider. It is metadata-only discovery, not an agent run. Only a GET on the
 * exact discovery path is exempt from the paid-inference gate.
 */
export function isRuntimeDiscoveryRequest(request: Request): boolean {
  if (request.method.toUpperCase() !== "GET") return false;
  try {
    const pathname = new URL(request.url).pathname.replace(/\/+$/, "");
    return pathname === RUNTIME_DISCOVERY_PATH;
  } catch {
    return false;
  }
}

/**
 * Only runtime routes that can invoke a paid model (or transcription service)
 * consume a paid-inference request reservation. AG-UI `connect` (sent when a
 * chat mounts), `stop`, discovery, thread/memory/inspector routes and other
 * control traffic must never burn the customer's minute/daily quota.
 *
 * This is intentionally an allowlist: a future model-calling route must be
 * added here or it will not be metered. The CopilotKit v2 endpoint parser
 * currently exposes model execution through `agent/run`, `agent/suggest` and
 * (when a transcription service is configured) `transcribe`.
 */
export function isRuntimeMeteredRequest(request: Request): boolean {
  if (request.method.toUpperCase() !== "POST") return false;
  try {
    const pathname = new URL(request.url).pathname.replace(/\/+$/, "");
    if (pathname === `${RUNTIME_BASE_PATH}/transcribe`) return true;
    if (!pathname.startsWith(`${RUNTIME_BASE_PATH}/agent/`)) return false;
    const rest = pathname.slice(`${RUNTIME_BASE_PATH}/agent/`.length).split("/");
    return rest.length === 2 && (rest[1] === "run" || rest[1] === "suggest");
  } catch {
    return false;
  }
}

/** Parse the JSON returned by public.reserve_ai_inference(); invalid = fail closed. */
export function parseAiInferenceReservation(
  value: unknown,
): AiInferenceReservation {
  const allowed = allowedReservationSchema.safeParse(value);
  if (allowed.success) {
    return {
      allowed: true,
      remainingMinute: allowed.data.remaining_minute,
      remainingDailyRequests: allowed.data.remaining_daily_requests,
      remainingDailyCostMicrousd: allowed.data.remaining_daily_cost_microusd,
    };
  }

  const denied = deniedReservationSchema.safeParse(value);
  if (denied.success) {
    return {
      allowed: false,
      reason: denied.data.reason,
      ...(denied.data.retry_after_seconds !== undefined
        ? { retryAfterSeconds: denied.data.retry_after_seconds }
        : {}),
    };
  }

  return { allowed: false, reason: "unavailable" };
}

/**
 * Reserve one paid-inference request for the verified session through the
 * durable Supabase ledger. A missing RPC/migration, RLS failure or malformed
 * response all fail closed.
 */
export async function reserveAiInference(
  client: SupabaseClient<Database>,
): Promise<AiInferenceReservation> {
  try {
    const { data, error } = await client.rpc("reserve_ai_inference");
    if (error) return { allowed: false, reason: "unavailable" };
    return parseAiInferenceReservation(data);
  } catch {
    return { allowed: false, reason: "unavailable" };
  }
}

function disabledResponse(): Response {
  return Response.json(
    { error: "Paid AI inference is disabled in this environment" },
    { status: 503, headers: { "cache-control": "no-store" } },
  );
}

export function aiInferenceControlsUnavailableResponse(): Response {
  return Response.json(
    { error: "AI inference controls are unavailable" },
    { status: 503, headers: { "cache-control": "no-store" } },
  );
}

function quotaResponse(
  code: "rate_limit" | "daily_request_limit" | "daily_cost_limit",
  retryAfterSeconds: number,
): Response {
  const messages = {
    rate_limit: "AI inference rate limit exceeded",
    daily_request_limit: "Daily AI inference request limit exceeded",
    daily_cost_limit: "Daily AI inference spending limit exceeded",
  } as const;
  return Response.json(
    { error: messages[code], code },
    {
      status: 429,
      headers: {
        "cache-control": "no-store",
        "retry-after": String(Math.max(1, retryAfterSeconds)),
      },
    },
  );
}

export type PaidInferenceGateOptions = {
  env?: RuntimeGateEnv;
  /** Durable reservation; omitted means the controls are not wired up. */
  reserve?: () => Promise<AiInferenceReservation>;
};

/**
 * Gate actual agent execution. Discovery is filtered by the route before this
 * function is called. Returns a response when execution must stop, or
 * `undefined` when the reservation allowed it.
 */
export async function paidInferenceGate(
  options: PaidInferenceGateOptions = {},
): Promise<Response | undefined> {
  const env = options.env ?? process.env;
  if (isLocalRuntime(env)) return undefined;
  if (!isPaidInferenceApproved(env)) return disabledResponse();
  if (!options.reserve) return aiInferenceControlsUnavailableResponse();

  let reservation: AiInferenceReservation;
  try {
    reservation = await options.reserve();
  } catch {
    return aiInferenceControlsUnavailableResponse();
  }

  if (reservation.allowed) return undefined;

  switch (reservation.reason) {
    case "rate_limit":
    case "daily_request_limit":
    case "daily_cost_limit":
      return quotaResponse(
        reservation.reason,
        reservation.retryAfterSeconds ?? 60,
      );
    case "not_configured":
    case "unavailable":
      return aiInferenceControlsUnavailableResponse();
  }
}
