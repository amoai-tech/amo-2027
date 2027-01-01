import assert from "node:assert/strict";
import { test } from "node:test";
import { APICallError, generateText } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import {
  AiModelBudgetError,
  createSupabaseModelBudget,
  extractModelUsage,
  runWithModelBudget,
  withModelCallBudget,
  type ModelBudget,
} from "../src/lib/ai-inference/model-budget.ts";

const allowedBudget = (options?: {
  maxPromptChars?: number;
  maxOutputTokens?: number;
  onReserve?: (input: { model: string; promptChars: number }) => void;
  onSettle?: (callId: number, usage: { inputTokens: number; outputTokens: number }) => void;
}): ModelBudget => ({
    async reserveModelCall(input) {
      options?.onReserve?.(input);
      return {
        allowed: true,
        callId: 7,
        maxPromptChars: options?.maxPromptChars ?? 100_000,
        maxOutputTokens: options?.maxOutputTokens ?? 2048,
        reservedCostMicrousd: 150_000,
      };
    },
    async settleModelCall(callId, usage) {
      options?.onSettle?.(callId, usage);
    },
  });

const fakeGenerateModel = (usage: unknown) => {
  const state = { calls: 0, options: undefined as unknown };
  return {
    specificationVersion: "v2",
    provider: "test",
    modelId: "test-model",
    supportedUrls: {},
    state,
    async doGenerate(options: unknown) {
      state.calls += 1;
      state.options = options;
      return { usage };
    },
    async doStream(options: unknown) {
      state.calls += 1;
      state.options = options;
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "text-start", id: "t1" });
            controller.enqueue({ type: "text-delta", id: "t1", delta: "hello" });
            controller.enqueue({ type: "finish", usage });
            controller.close();
          },
        }),
      };
    },
  };
};

test("generation reserves one call, clamps output tokens and settles actual usage", async () => {
  let reserved: { model: string; promptChars: number } | undefined;
  let settled: { callId: number; usage: { inputTokens: number; outputTokens: number } } | undefined;
  const model = fakeGenerateModel({ inputTokens: 120, outputTokens: 45 });
  const wrapped = withModelCallBudget(model, "google:gemini-helium");

  await runWithModelBudget(
    allowedBudget({
      onReserve: (input) => { reserved = input; },
      onSettle: (callId, usage) => { settled = { callId, usage }; },
    }),
    async () => {
      await wrapped.doGenerate({
        prompt: [{ role: "user", content: [{ type: "text", text: "hello" }] }],
        tools: [],
        maxOutputTokens: 99_999,
      });
    },
  );

  assert.equal(model.state.calls, 1);
  assert.equal(reserved?.model, "google:gemini-helium");
  assert.ok((reserved?.promptChars ?? 0) > 0);
  assert.equal((model.state.options as { maxOutputTokens: number }).maxOutputTokens, 2048);
  assert.deepEqual(settled, {
    callId: 7,
    usage: { inputTokens: 120, outputTokens: 45 },
  });
});

test("streaming settles from the finish part and preserves all chunks", async () => {
  let settled: { callId: number; usage: { inputTokens: number; outputTokens: number } } | undefined;
  const model = fakeGenerateModel({ inputTokens: 50, outputTokens: 20 });
  const wrapped = withModelCallBudget(model, "google:gemini-helium");

  await runWithModelBudget(
    allowedBudget({
      onSettle: (callId, usage) => { settled = { callId, usage }; },
    }),
    async () => {
      const result = await wrapped.doStream({ prompt: [], maxOutputTokens: 4096 });
      const reader = result.stream.getReader();
      const chunks: unknown[] = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
      assert.deepEqual(
        chunks.map((chunk) => (chunk as { type: string }).type),
        ["text-start", "text-delta", "finish"],
      );
    },
  );

  assert.equal((model.state.options as { maxOutputTokens: number }).maxOutputTokens, 2048);
  assert.deepEqual(settled, {
    callId: 7,
    usage: { inputTokens: 50, outputTokens: 20 },
  });
});

test("a denied reservation never calls the provider and throws a safe code", async () => {
  const model = fakeGenerateModel({ inputTokens: 1, outputTokens: 1 });
  const wrapped = withModelCallBudget(model, "google:gemini-helium");
  const budget: ModelBudget = {
    async reserveModelCall() {
      return { allowed: false, reason: "global_budget_exhausted" };
    },
    async settleModelCall() {},
  };

  await assert.rejects(
    () => runWithModelBudget(budget, () => wrapped.doGenerate({ prompt: [] })),
    (error: unknown) =>
      error instanceof AiModelBudgetError &&
      error.code === "global_budget_exhausted" &&
      error.message.includes("budget is exhausted"),
  );
  assert.equal(model.state.calls, 0);
});

test("prompt safety cap and missing usage fail conservatively", async () => {
  const model = fakeGenerateModel({ inputTokens: 10, outputTokens: 2 });
  const wrapped = withModelCallBudget(model, "google:gemini-helium");

  await assert.rejects(
    () =>
      runWithModelBudget(
        allowedBudget({ maxPromptChars: 5 }),
        () => wrapped.doGenerate({ prompt: [{ role: "user", content: "too long" }] }),
      ),
    (error: unknown) => error instanceof AiModelBudgetError && error.code === "prompt_too_large",
  );
  assert.equal(model.state.calls, 0);

  let settleCalls = 0;
  const noUsageModel = fakeGenerateModel({});
  const noUsageWrapped = withModelCallBudget(noUsageModel, "google:gemini-helium");
  await runWithModelBudget(
    allowedBudget({ onSettle: () => { settleCalls += 1; } }),
    () => noUsageWrapped.doGenerate({ prompt: [] }),
  );
  assert.equal(settleCalls, 0, "a missing usage report leaves the reservation in force");
});

test("test/development may run without a budget; production fails closed", async () => {
  const model = fakeGenerateModel({ inputTokens: 1, outputTokens: 1 });
  const wrapped = withModelCallBudget(model, "google:gemini-helium");

  await wrapped.doGenerate({ prompt: [] });
  assert.equal(model.state.calls, 1);

  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    await assert.rejects(
      () => wrapped.doGenerate({ prompt: [] }),
      (error: unknown) => error instanceof AiModelBudgetError && error.code === "unavailable",
    );
  } finally {
    process.env.NODE_ENV = previous;
  }
});

test("usage extraction handles AI SDK V2 and V3 shapes", () => {
  assert.deepEqual(extractModelUsage({ inputTokens: 4, outputTokens: 5 }), {
    inputTokens: 4,
    outputTokens: 5,
  });
  assert.deepEqual(
    extractModelUsage({
      inputTokens: { total: 40, noCache: 40 },
      outputTokens: { total: 15, text: 12, reasoning: 3 },
    }),
    { inputTokens: 40, outputTokens: 15 },
  );
  assert.deepEqual(
    extractModelUsage({
      inputTokens: 10,
      outputTokens: 2,
      reasoningTokens: 3,
      totalTokens: 15,
    }, "google"),
    { inputTokens: 10, outputTokens: 5 },
  );
  assert.deepEqual(
    extractModelUsage({
      inputTokens: 10,
      outputTokens: 2,
      reasoningTokens: 3,
      totalTokens: 15,
    }, "openai"),
    { inputTokens: 10, outputTokens: 2 },
  );
  assert.equal(extractModelUsage({ inputTokens: 0, outputTokens: 0 }), null);
  assert.equal(extractModelUsage({}), null);
});

test("Supabase budget adapter parses allowed, denied and unavailable RPC results", async () => {
  const allowed = {
    rpc: async () => ({
      data: {
        allowed: true,
        call_id: 9,
        max_prompt_chars: 100000,
        max_output_limit: 2048,
        reserved_cost_microusd: 150000,
      },
      error: null,
    }),
  } as unknown as Parameters<typeof createSupabaseModelBudget>[0];
  assert.deepEqual(await createSupabaseModelBudget(allowed, "owner-1").reserveModelCall({
    model: "google:gemini-helium",
    promptChars: 10,
  }), {
    allowed: true,
    callId: 9,
    maxPromptChars: 100000,
    maxOutputTokens: 2048,
    reservedCostMicrousd: 150000,
  });

  const denied = {
    rpc: async () => ({ data: { allowed: false, reason: "global_budget_exhausted" }, error: null }),
  } as unknown as Parameters<typeof createSupabaseModelBudget>[0];
  assert.deepEqual(await createSupabaseModelBudget(denied, "owner-1").reserveModelCall({
    model: "google:gemini-helium",
    promptChars: 10,
  }), { allowed: false, reason: "global_budget_exhausted" });

  const unpriced = {
    rpc: async () => ({ data: { allowed: false, reason: "model_not_priced" }, error: null }),
  } as unknown as Parameters<typeof createSupabaseModelBudget>[0];
  assert.deepEqual(await createSupabaseModelBudget(unpriced, "owner-1").reserveModelCall({
    model: "openai:gpt-6-luna",
    promptChars: 10,
  }), { allowed: false, reason: "model_not_priced" });

  const missing = {
    rpc: async () => ({ data: null, error: { message: "rpc missing" } }),
  } as unknown as Parameters<typeof createSupabaseModelBudget>[0];
  assert.deepEqual(await createSupabaseModelBudget(missing, "owner-1").reserveModelCall({
    model: "google:gemini-helium",
    promptChars: 10,
  }), { allowed: false, reason: "unavailable" });
});

test("the server-only budget adapter sends the verified owner id", async () => {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      if (fn === "reserve_ai_model_call") {
        return {
          data: {
            allowed: true,
            call_id: 11,
            max_prompt_chars: 100000,
            max_output_limit: 2048,
            reserved_cost_microusd: 150000,
          },
          error: null,
        };
      }
      return { data: { ok: true }, error: null };
    },
  } as unknown as Parameters<typeof createSupabaseModelBudget>[0];
  const budget = createSupabaseModelBudget(client, "owner-from-session");
  const usage = { inputTokens: 3, outputTokens: 4 };
  await budget.reserveModelCall({ model: "google:gemini-helium", promptChars: 10 });
  await budget.settleModelCall(11, usage);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], {
    fn: "reserve_ai_model_call",
    args: {
      p_owner_id: "owner-from-session",
      p_model: "google:gemini-helium",
      p_prompt_chars: 10,
    },
  });
  const settle = calls[1];
  assert.equal(settle?.fn, "settle_ai_model_call");
  assert.equal(settle?.args.p_owner_id, "owner-from-session");
  assert.equal(settle?.args.p_call_id, 11);
  assert.equal(settle?.args.p_input_tokens, usage.inputTokens);
  assert.equal(settle?.args.p_output_tokens, usage.outputTokens);
});

test("AI SDK retries each reserve a new provider-call budget", async () => {
  let attempts = 0;
  let reserves = 0;
  const model = new MockLanguageModelV3({
    doGenerate: async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new APICallError({
          message: "transient provider failure",
          url: "https://example.invalid/gemini",
          requestBodyValues: {},
          isRetryable: true,
        });
      }
      return {
        content: [{ type: "text", text: "retry succeeded" }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 8, noCache: 8, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 3, text: 3, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });
  const wrapped = withModelCallBudget(model, "google:gemini-helium");
  const budget: ModelBudget = {
    async reserveModelCall() {
      reserves += 1;
      return {
        allowed: true,
        callId: reserves,
        maxPromptChars: 100_000,
        maxOutputTokens: 2048,
        reservedCostMicrousd: 150_000,
      };
    },
    async settleModelCall() {},
  };

  const result = await runWithModelBudget(budget, () =>
    generateText({ model: wrapped, prompt: "hello", maxRetries: 1 }),
  );
  assert.equal(result.text, "retry succeeded");
  assert.equal(attempts, 2);
  assert.equal(reserves, 2, "the failed attempt and its retry both reserve budget");
});
