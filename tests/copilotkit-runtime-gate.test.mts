import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isLocalRuntime,
  isPaidInferenceApproved,
  isRuntimeDiscoveryRequest,
  isRuntimeMeteredRequest,
  paidInferenceGate,
  parseAiInferenceReservation,
  reserveAiInference,
} from "../src/lib/copilotkit-runtime-gate.ts";

const APPROVED_ENV = {
  NODE_ENV: "production",
  AMO_ENABLE_PAID_INFERENCE: "true",
} as const;

function reservation(value: unknown) {
  return parseAiInferenceReservation(value);
}

test("local development and test runtimes keep the demo path open", async () => {
  assert.equal(isLocalRuntime({ NODE_ENV: "development" }), true);
  assert.equal(isLocalRuntime({ NODE_ENV: "test" }), true);
  assert.equal(isLocalRuntime({ NODE_ENV: "production" }), false);
  assert.equal(isLocalRuntime({}), false);

  assert.equal(await paidInferenceGate({ env: { NODE_ENV: "development" } }), undefined);
  assert.equal(await paidInferenceGate({ env: { NODE_ENV: "test" } }), undefined);
});

test("built environments fail closed without the explicit approval flag", async () => {
  for (const env of [
    { NODE_ENV: "production" },
    { NODE_ENV: "production", AMO_ENABLE_PAID_INFERENCE: "false" },
    { NODE_ENV: "production", AMO_ENABLE_PAID_INFERENCE: "1" },
    { NODE_ENV: "production", AMO_ENABLE_PAID_INFERENCE: "TRUE" },
  ]) {
    let reserveCalled = false;
    const response = await paidInferenceGate({
      env,
      reserve: async () => {
        reserveCalled = true;
        return { allowed: true, remainingMinute: 1, remainingDailyRequests: 1, remainingDailyCostMicrousd: 1 };
      },
    });
    assert.equal(response?.status, 503, JSON.stringify(env));
    assert.equal(response?.headers.get("cache-control"), "no-store");
    assert.equal(reserveCalled, false, "disabled inference must not reserve quota");
    assert.deepEqual(await response?.json(), {
      error: "Paid AI inference is disabled in this environment",
    });
  }
});

test("approved inference requires a durable reservation and fails closed if it is unavailable", async () => {
  const missing = await paidInferenceGate({ env: APPROVED_ENV });
  assert.equal(missing?.status, 503);
  assert.deepEqual(await missing?.json(), { error: "AI inference controls are unavailable" });

  const thrown = await paidInferenceGate({
    env: APPROVED_ENV,
    reserve: async () => {
      throw new Error("database down");
    },
  });
  assert.equal(thrown?.status, 503);

  const notConfigured = await paidInferenceGate({
    env: APPROVED_ENV,
    reserve: async () => reservation({ allowed: false, reason: "not_configured" }),
  });
  assert.equal(notConfigured?.status, 503);

  const malformed = await paidInferenceGate({
    env: APPROVED_ENV,
    reserve: async () => reservation({ allowed: true }),
  });
  assert.equal(malformed?.status, 503);

  const allowed = await paidInferenceGate({
    env: APPROVED_ENV,
    reserve: async () =>
      reservation({
        allowed: true,
        remaining_minute: 4,
        remaining_daily_requests: 49,
        remaining_daily_cost_microusd: 4_750_000,
      }),
  });
  assert.equal(allowed, undefined);
});

test("durable rate-limit and daily spend denials become 429 responses", async () => {
  for (const [reason, message] of [
    ["rate_limit", "AI inference rate limit exceeded"],
    ["daily_request_limit", "Daily AI inference request limit exceeded"],
    ["daily_cost_limit", "Daily AI inference spending limit exceeded"],
  ] as const) {
    const response = await paidInferenceGate({
      env: APPROVED_ENV,
      reserve: async () =>
        reservation({
          allowed: false,
          reason,
          retry_after_seconds: 42,
        }),
    });
    assert.equal(response?.status, 429, reason);
    assert.equal(response?.headers.get("cache-control"), "no-store");
    assert.equal(response?.headers.get("retry-after"), "42");
    assert.deepEqual(await response?.json(), { error: message, code: reason });
  }
});

test("durable reservation errors and malformed RPC payloads fail closed", async () => {
  const fake = {
    rpc: async () => ({ data: null, error: { message: "missing function" } }),
  } as unknown as Parameters<typeof reserveAiInference>[0];
  assert.deepEqual(await reserveAiInference(fake), {
    allowed: false,
    reason: "unavailable",
  });

  const malformed = {
    rpc: async () => ({ data: { allowed: true, nope: 1 }, error: null }),
  } as unknown as Parameters<typeof reserveAiInference>[0];
  assert.deepEqual(await reserveAiInference(malformed), {
    allowed: false,
    reason: "unavailable",
  });

  const allowed = {
    rpc: async () => ({
      data: {
        allowed: true,
        remaining_minute: 2,
        remaining_daily_requests: 7,
        remaining_daily_cost_microusd: 9,
      },
      error: null,
    }),
  } as unknown as Parameters<typeof reserveAiInference>[0];
  assert.deepEqual(await reserveAiInference(allowed), {
    allowed: true,
    remainingMinute: 2,
    remainingDailyRequests: 7,
    remainingDailyCostMicrousd: 9,
  });
});

test("only GET on the exact runtime info path is treated as discovery", () => {
  const request = (method: string, path: string) =>
    new Request(`https://amo.example${path}`, { method });

  assert.equal(isRuntimeDiscoveryRequest(request("GET", "/api/copilotkit/info")), true);
  assert.equal(isRuntimeDiscoveryRequest(request("GET", "/api/copilotkit/info/")), true);
  assert.equal(isRuntimeDiscoveryRequest(request("GET", "/api/copilotkit/info?x=1")), true);
  assert.equal(isRuntimeDiscoveryRequest(request("POST", "/api/copilotkit/info")), false);
  assert.equal(isRuntimeDiscoveryRequest(request("GET", "/api/copilotkit")), false);
  assert.equal(
    isRuntimeDiscoveryRequest(request("GET", "/api/copilotkit/agent/default/run")),
    false,
  );
  assert.equal(
    isRuntimeDiscoveryRequest(request("GET", "/api/copilotkit/info/extra")),
    false,
  );
});

test("only model-calling runtime routes consume a paid request reservation", () => {
  const request = (method: string, path: string) =>
    new Request(`https://amo.example${path}`, { method });

  assert.equal(
    isRuntimeMeteredRequest(request("POST", "/api/copilotkit/agent/default/run")),
    true,
  );
  assert.equal(
    isRuntimeMeteredRequest(request("POST", "/api/copilotkit/agent/default/suggest")),
    true,
  );
  assert.equal(
    isRuntimeMeteredRequest(request("POST", "/api/copilotkit/transcribe")),
    true,
  );

  // These routes are control/stream plumbing and must never burn quota.
  assert.equal(
    isRuntimeMeteredRequest(request("POST", "/api/copilotkit/agent/default/connect")),
    false,
  );
  assert.equal(
    isRuntimeMeteredRequest(request("POST", "/api/copilotkit/agent/default/stop/thread-1")),
    false,
  );
  assert.equal(
    isRuntimeMeteredRequest(request("GET", "/api/copilotkit/info")),
    false,
  );
  assert.equal(
    isRuntimeMeteredRequest(request("POST", "/api/copilotkit/info")),
    false,
  );
  assert.equal(
    isRuntimeMeteredRequest(request("GET", "/api/copilotkit/agent/default/run")),
    false,
  );
  assert.equal(
    isRuntimeMeteredRequest(request("POST", "/api/copilotkit/threads")),
    false,
  );
  assert.equal(
    isRuntimeMeteredRequest(request("POST", "/api/copilotkit/agent/default/run/extra")),
    false,
  );
});

test("the approval flag is exact and never accepts loose truthy strings", () => {
  assert.equal(isPaidInferenceApproved({ AMO_ENABLE_PAID_INFERENCE: "true" }), true);
  assert.equal(isPaidInferenceApproved({ AMO_ENABLE_PAID_INFERENCE: "TRUE" }), false);
  assert.equal(isPaidInferenceApproved({ AMO_ENABLE_PAID_INFERENCE: "1" }), false);
  assert.equal(isPaidInferenceApproved({}), false);
});
