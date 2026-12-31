/**
 * AMO 2027 — paid-inference gate for the CopilotKit runtime.
 *
 * Preview and Production must fail closed with 503 unless the owner has
 * explicitly approved paid model inference for that environment. Even with
 * approval, a per-user rate limit must be configured; a missing or invalid
 * limit fails closed.
 *
 * The limiter below is a per-instance fixed window. It is a safety net for a
 * single deployment instance, not a durable production limiter. Do not set
 * AMO_ENABLE_PAID_INFERENCE in a shared environment until a durable limiter,
 * spend budget and operational approval are in place.
 */

const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_BUCKETS = 10_000;

type RateLimitBucket = {
  count: number;
  resetAt: number;
};

const buckets = new Map<string, RateLimitBucket>();

export type RuntimeGateEnv = {
  NODE_ENV?: string;
  AMO_ENABLE_PAID_INFERENCE?: string;
  AMO_PAID_INFERENCE_RATE_LIMIT_PER_MINUTE?: string;
};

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

export function parsePaidInferenceRateLimit(
  env: RuntimeGateEnv = process.env,
): number | null {
  const raw = env.AMO_PAID_INFERENCE_RATE_LIMIT_PER_MINUTE?.trim();
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) return null;
  return value;
}

function pruneExpiredBuckets(now: number): void {
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

function checkUserRateLimit(
  userId: string,
  limit: number,
  now: number,
): number | null {
  let bucket = buckets.get(userId);
  if (!bucket || bucket.resetAt <= now) {
    if (!bucket && buckets.size >= MAX_BUCKETS) {
      pruneExpiredBuckets(now);
      if (buckets.size >= MAX_BUCKETS) {
        // Fail closed instead of clearing every bucket and resetting limits.
        return RATE_LIMIT_WINDOW_MS / 1000;
      }
    }
    bucket = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
    buckets.set(userId, bucket);
  }

  if (bucket.count >= limit) {
    return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  }

  bucket.count += 1;
  return null;
}

/**
 * Returns a response when the request must be stopped, or `undefined` when
 * the verified user may reach the runtime. Call this after authenticating the
 * request and before constructing agents or a runtime.
 */
export function paidInferenceGate(
  userId: string,
  env: RuntimeGateEnv = process.env,
  now: number = Date.now(),
): Response | undefined {
  if (isLocalRuntime(env)) return undefined;

  if (!isPaidInferenceApproved(env)) {
    return Response.json(
      { error: "Paid AI inference is disabled in this environment" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  const limit = parsePaidInferenceRateLimit(env);
  if (limit === null) {
    return Response.json(
      { error: "Paid AI inference rate limit is not configured" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  const retryAfter = checkUserRateLimit(userId, limit, now);
  if (retryAfter !== null) {
    return Response.json(
      { error: "AI inference rate limit exceeded" },
      {
        status: 429,
        headers: {
          "cache-control": "no-store",
          "retry-after": String(retryAfter),
        },
      },
    );
  }

  return undefined;
}

/** Test hook only; production code never needs to reset the limiter. */
export function resetPaidInferenceRateLimitForTests(): void {
  buckets.clear();
}
