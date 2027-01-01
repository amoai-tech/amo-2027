import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createTool } from "@mastra/core/tools";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { RequestContext } from "@mastra/core/request-context";
import { Agent } from "@mastra/core/agent";
import { Memory } from "@mastra/memory";
import { LibSQLStore } from "@mastra/libsql";
import { MockLanguageModelV3, simulateReadableStream } from "ai/test";
import { createMockModel } from "@mastra/core/test-utils/llm-mock";
import { AgentState } from "../src/mastra/agents/index";
import { createLanguageModel, parseAgentModel } from "../src/mastra/model";
import {
  runWithModelBudget,
  withModelCallBudget,
  type ModelBudget,
} from "../src/lib/ai-inference/model-budget";
import { z } from "zod";

function pkg(name: string) {
  return JSON.parse(
    readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), "utf8"),
  ) as { version: string };
}

test("AMO-35 pins the Mastra 1.91 family and root Zod 4.6.7", () => {
  assert.equal(pkg("@mastra/core").version, "1.91.0");
  assert.equal(pkg("@mastra/memory").version, "1.45.0");
  assert.equal(pkg("@mastra/libsql").version, "1.35.1");
  assert.equal(pkg("@mastra/client-js").version, "1.66.1");
  assert.equal(pkg("mastra").version, "1.44.1");
  assert.equal(pkg("zod").version, "4.6.7");
});

test("Mastra tool receives server requestContext and validates Zod 4 schemas", async () => {
  const userTool = createTool({
    id: "who-am-i",
    description: "Return the authenticated user from server request context.",
    inputSchema: z.object({}),
    outputSchema: z.object({ userId: z.string() }),
    execute: async (_input, { requestContext }) => ({
      userId: String(requestContext?.get("user")?.id ?? "missing"),
    }),
  });
  const rc = new RequestContext();
  rc.set("user", { id: "user-123" });
  const result = await userTool.execute!({}, { requestContext: rc } as never);
  assert.deepEqual(result, { userId: "user-123" });
});

test("Mastra workflow executes a typed step with Zod 4", async () => {
  const step = createStep({
    id: "greet",
    inputSchema: z.object({ name: z.string() }),
    outputSchema: z.object({ message: z.string() }),
    execute: async ({ inputData }) => ({ message: `hello ${inputData.name}` }),
  });
  const workflow = createWorkflow({
    id: "amo-compat-workflow",
    inputSchema: z.object({ name: z.string() }),
    outputSchema: z.object({ message: z.string() }),
  })
    .then(step)
    .commit();
  const run = await workflow.createRun();
  const result = await run.start({ inputData: { name: "AMO" } });
  assert.equal(result.status, "success");
  assert.deepEqual(result.result, { message: "hello AMO" });
});

test("Mastra memory persists thread working memory with Zod 4 schema", async () => {
  const memory = new Memory({
    storage: new LibSQLStore({ id: "amo-compat-memory", url: "file::memory:" }),
    options: {
      workingMemory: {
        enabled: true,
        scope: "thread",
        schema: z.object({
          profile: z.object({ name: z.string(), tone: z.string().optional() }),
        }),
      },
    },
  });
  const now = new Date();
  await memory.saveThread({
    thread: { id: "compat-thread", resourceId: "compat-user", title: "Compat", createdAt: now, updatedAt: now },
  });
  await memory.updateWorkingMemory({
    threadId: "compat-thread",
    resourceId: "compat-user",
    workingMemory: JSON.stringify({ profile: { name: "Ana", tone: "direct" } }),
  });
  const wm = await memory.getWorkingMemory({ threadId: "compat-thread", resourceId: "compat-user" });
  assert.match(wm ?? "", /Ana/);
  assert.match(wm ?? "", /direct/);
});

test("Mastra resource working memory works before the thread exists (production AgentState)", async () => {
  const memory = new Memory({
    storage: new LibSQLStore({ id: "amo-resource-memory", url: "file::memory:" }),
    options: {
      workingMemory: {
        enabled: true,
        scope: "resource",
        schema: AgentState,
      },
    },
  });
  await memory.updateWorkingMemory({
    threadId: "not-yet-created-thread",
    resourceId: "resource-user",
    workingMemory: JSON.stringify({ proverbs: ["Resource memory works before the thread"] }),
  });
  const wm = await memory.getWorkingMemory({
    threadId: "not-yet-created-thread",
    resourceId: "resource-user",
  });
  assert.match(wm ?? "", /Resource memory works before the thread/);
});

test("Mastra structured output works with a V2 mock model and Zod 4 (offline)", async () => {
  const model = createMockModel({
    version: "v2",
    mockText: JSON.stringify({ name: "Ana", score: 7 }),
  });
  const agent = new Agent({
    id: "amo-compat-agent-v2",
    name: "AMO compatibility V2 agent",
    instructions: "Return the requested JSON object.",
    model: model as never,
  });
  const response = await agent.generate("hi", {
    structuredOutput: {
      schema: z.object({ name: z.string(), score: z.number() }),
      jsonPromptInjection: true,
    },
  });
  assert.equal((model as { specificationVersion?: string }).specificationVersion, "v2");
  assert.deepEqual(response.object, { name: "Ana", score: 7 });
});

test("Mastra structured output works with a mock model and Zod 4 (offline)", async () => {
  const model = new MockLanguageModelV3({
    doGenerate: async () => ({
      content: [{ type: "text", text: JSON.stringify({ name: "Ana", score: 7 }) }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    }),
  });
  const agent = new Agent({
    id: "amo-compat-agent",
    name: "AMO compatibility agent",
    instructions: "Return the requested JSON object.",
    model,
  });
  const response = await agent.generate("hi", {
    structuredOutput: {
      schema: z.object({ name: z.string(), score: z.number() }),
      jsonPromptInjection: true,
    },
  });
  assert.deepEqual(response.object, { name: "Ana", score: 7 });
});

test("Gemini Helium model id is accepted by the configured Google provider (offline)", () => {
  assert.deepEqual(parseAgentModel("google:gemini-helium"), {
    provider: "google",
    model: "gemini-helium",
  });
  assert.deepEqual(parseAgentModel("gemini-helium"), {
    provider: "google",
    model: "gemini-helium",
  });
  assert.deepEqual(parseAgentModel("gemini-4-neon"), {
    provider: "google",
    model: "gemini-4-neon",
  });

  const previous = {
    model: process.env.COPILOTKIT_AGENT_MODEL,
    google: process.env.GOOGLE_API_KEY,
    googleGen: process.env.GOOGLE_GENERATIVE_AI_API_KEY,
  };
  try {
    // The deployed environment uses the bare Gemini id; construction must not
    // require the `google:` prefix.
    process.env.COPILOTKIT_AGENT_MODEL = "gemini-helium";
    process.env.GOOGLE_API_KEY = "offline-test-key-not-used";
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;

    const model = createLanguageModel("openai:gpt-6-luna") as {
      modelId?: string;
      specificationVersion?: string;
    };
    assert.equal(model.modelId, "gemini-helium");
    assert.equal(model.specificationVersion, "v2");
  } finally {
    if (previous.model === undefined) delete process.env.COPILOTKIT_AGENT_MODEL;
    else process.env.COPILOTKIT_AGENT_MODEL = previous.model;
    if (previous.google === undefined) delete process.env.GOOGLE_API_KEY;
    else process.env.GOOGLE_API_KEY = previous.google;
    if (previous.googleGen === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    else process.env.GOOGLE_GENERATIVE_AI_API_KEY = previous.googleGen;
  }
});

test("Mastra agent execution reserves and settles through the ambient per-call budget", async () => {
  const model = new MockLanguageModelV3({
    doGenerate: async () => ({
      content: [{ type: "text", text: "budgeted reply" }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 12, noCache: 12, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 4, text: 4, reasoning: 0 },
      },
      warnings: [],
    }),
  });
  const wrapped = withModelCallBudget(model, "google:gemini-helium");
  const calls: Array<{ model: string; promptChars: number }> = [];
  const settled: Array<{ inputTokens: number; outputTokens: number }> = [];
  const budget: ModelBudget = {
    async reserveModelCall(input) {
      calls.push(input);
      return {
        allowed: true,
        callId: 1,
        maxPromptChars: 100_000,
        maxOutputTokens: 2048,
        reservedCostMicrousd: 150_000,
      };
    },
    async settleModelCall(_callId, usage) {
      settled.push(usage);
    },
  };
  const agent = new Agent({
    id: "amo-budget-agent",
    name: "AMO budget agent",
    instructions: "Reply briefly.",
    model: wrapped,
  });

  const response = await runWithModelBudget(budget, () => agent.generate("Say hello."));
  assert.equal(response.text, "budgeted reply");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.model, "google:gemini-helium");
  assert.ok((calls[0]?.promptChars ?? 0) > 0);
  assert.deepEqual(settled, [{ inputTokens: 12, outputTokens: 4 }]);
});


test("Mastra agent streaming settles the per-call budget from the finish chunk", async () => {
  const model = new MockLanguageModelV3({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "text-start", id: "text-1" },
          { type: "text-delta", id: "text-1", delta: "streamed " },
          { type: "text-delta", id: "text-1", delta: "reply" },
          { type: "text-end", id: "text-1" },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: "stop" },
            usage: {
              inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 3, text: 3, reasoning: 0 },
            },
          },
        ],
      }),
    }),
  });
  const wrapped = withModelCallBudget(model, "google:gemini-helium");
  let reserves = 0;
  const settled: Array<{ inputTokens: number; outputTokens: number }> = [];
  const budget: ModelBudget = {
    async reserveModelCall() {
      reserves += 1;
      return {
        allowed: true,
        callId: 22,
        maxPromptChars: 100_000,
        maxOutputTokens: 2048,
        reservedCostMicrousd: 150_000,
      };
    },
    async settleModelCall(_callId, usage) {
      settled.push(usage);
    },
  };
  const agent = new Agent({
    id: "amo-stream-budget-agent",
    name: "AMO stream budget agent",
    instructions: "Reply briefly.",
    model: wrapped,
  });

  const text = await runWithModelBudget(budget, async () => {
    const output = await agent.stream("Say hello.");
    const reader = output.textStream.getReader();
    let collected = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      collected += value;
    }
    return collected;
  });
  assert.equal(text, "streamed reply");
  assert.equal(reserves, 1);
  assert.deepEqual(settled, [{ inputTokens: 10, outputTokens: 3 }]);
});
