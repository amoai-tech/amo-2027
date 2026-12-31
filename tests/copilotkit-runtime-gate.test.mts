import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isLocalRuntime,
  isPaidInferenceApproved,
  paidInferenceGate,
  parsePaidInferenceRateLimit,
  resetPaidInferenceRateLimitForTests,
} from "../src/lib/copilotkit-runtime-gate.ts";

test("local development and test runtimes keep the demo path open", () => {
  assert.equal(isLocalRuntime({ NODE_ENV: "development" }), true);
  assert.equal(isLocalRuntime({ NODE_ENV: "test" }), true);
  assert.equal(isLocalRuntime({ NODE_ENV: "production" }), false);
  assert.equal(isLocalRuntime({}), false);

  resetPaidInferenceRateLimitForTests();
  assert.equal(paidInferenceGate("local-user", { NODE_ENV: "development" }), undefined);
  assert.equal(paidInferenceGate("test-user", { NODE_ENV: "test" }), undefined);
});

test("built environments fail closed without the explicit approval flag", async () => {
  resetPaidInferenceRateLimitForTests();
  for (const env of [
    { NODE_ENV: "production" },
    { NODE_ENV: "production", AMO_ENABLE_PAID_INFERENCE: "false" },
    { NODE_ENV: "production", AMO_ENABLE_PAID_INFERENCE: "1" },
    { NODE_ENV: "production", AMO_ENABLE_PAID_INFERENCE: "TRUE" },
  ]) {
    const response = paidInferenceGate("gated-user", env);
    assert.equal(response?.status, 503, JSON.stringify(env));
    assert.equal(response?.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response?.json(), {
      error: "Paid AI inference is disabled in this environment",
    });
  }
});

test("the approval flag without a valid per-user rate limit fails closed", async () => {
  resetPaidInferenceRateLimitForTests();
  for (const rateLimit of [undefined, "", "0", "-1", "1.5", "many"]) {
    const response = paidInferenceGate("limited-user", {
      NODE_ENV: "production",
      AMO_ENABLE_PAID_INFERENCE: "true",
      ...(rateLimit === undefined
        ? {}
        : { AMO_PAID_INFERENCE_RATE_LIMIT_PER_MINUTE: rateLimit }),
    });
    assert.equal(response?.status, 503, String(rateLimit));
    assert.deepEqual(await response?.json(), {
      error: "Paid AI inference rate limit is not configured",
    });
  }
  assert.equal(isPaidInferenceApproved({ AMO_ENABLE_PAID_INFERENCE: "true" }), true);
  assert.equal(parsePaidInferenceRateLimit({ AMO_PAID_INFERENCE_RATE_LIMIT_PER_MINUTE: "2" }), 2);
});

test("approved paid inference enforces a separate per-user request limit", async () => {
  resetPaidInferenceRateLimitForTests();
  const env = {
    NODE_ENV: "production",
    AMO_ENABLE_PAID_INFERENCE: "true",
    AMO_PAID_INFERENCE_RATE_LIMIT_PER_MINUTE: "2",
  };

  assert.equal(paidInferenceGate("rate-user-a", env, 1_000), undefined);
  assert.equal(paidInferenceGate("rate-user-a", env, 1_001), undefined);
  const limited = paidInferenceGate("rate-user-a", env, 1_002);
  assert.equal(limited?.status, 429);
  assert.equal(limited?.headers.get("cache-control"), "no-store");
  assert.equal(limited?.headers.get("retry-after"), "60");
  assert.deepEqual(await limited?.json(), { error: "AI inference rate limit exceeded" });

  // A different verified user has an independent bucket.
  assert.equal(paidInferenceGate("rate-user-b", env, 1_002), undefined);

  // The window resets once its 60 seconds have elapsed.
  assert.equal(paidInferenceGate("rate-user-a", env, 61_000), undefined);
});
