/**
 * AMO 2027 — offline tests for the `amo-strategy-agent` itself: identity,
 * instructions, Mastra registration, mock-model tool execution and rejection
 * of invalid AI output.
 *
 * No network, paid inference or database: models are mock models, the store is
 * in-memory and `globalThis.fetch` is replaced with a throwing guard by the
 * helpers.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { MockLanguageModelV3 } from "ai/test";
import { createMockModel } from "@mastra/core/test-utils/llm-mock";
import { roadmapSchema, strategyBriefSchema } from "../src/lib/contracts/index.ts";
import {
  STRATEGY_AGENT_ID,
  STRATEGY_AGENT_NAME,
  createStrategyAgent,
  strategyAgent,
} from "../src/mastra/agents/strategy-agent.ts";
import { CATALOG_SERVICE_IDS } from "../src/mastra/strategy/index.ts";
import { mastra } from "../src/mastra/index.ts";
import { STRATEGY_TOOL_NAMES, strategyTools } from "../src/mastra/tools/strategy-tools.ts";
import { createLocalAgents } from "../src/agent.ts";
import {
  OTHER_OWNER,
  REAL_ESTATE_SERVICE_ORDER,
  USER_A,
  USER_B,
  assertNoDecisionOrOwnerKeys,
  collectKeys,
  contextFor,
  execTool,
  newStore,
  readState,
  seedWorkspace,
  textResult,
  toolCallResult,
} from "./fixtures/strategy/helpers.mts";

test("agent is one catalog-grounded AMO Strategy Agent with the full validated tool set", async () => {
  assert.equal(STRATEGY_AGENT_ID, "amo-strategy-agent");
  assert.equal(strategyAgent.id, "amo-strategy-agent");
  assert.equal(STRATEGY_AGENT_NAME, "AMO AI Strategy Agent");
  assert.equal(strategyAgent.name, "AMO AI Strategy Agent");

  const exposed = Object.keys(await strategyAgent.listTools()).sort();
  assert.deepEqual(exposed, [...STRATEGY_TOOL_NAMES].sort());
  assert.deepEqual(exposed, [
    "generateStrategyBrief",
    "getBusinessProfile",
    "getServiceCatalog",
    "recommendServices",
    "saveDiagnostics",
    "updateBusinessProfile",
  ]);

  // Catalog is exactly the five approved services; no specialist agents exist.
  assert.deepEqual([...CATALOG_SERVICE_IDS], REAL_ESTATE_SERVICE_ORDER);
  assert.equal(CATALOG_SERVICE_IDS.length, 5);

  const requestContext = contextFor(newStore());
  const instructions = await strategyAgent.getInstructions({ requestContext });
  const prompt = typeof instructions === "string" ? instructions : JSON.stringify(instructions);
  // Real-estate journey + all five services are in the prompt.
  assert.match(prompt, /real-estate/i);
  for (const serviceId of REAL_ESTATE_SERVICE_ORDER) {
    assert.ok(prompt.includes(serviceId), `instructions should name catalog service ${serviceId}`);
  }
  // Core safety rules are explicit.
  assert.match(prompt, /Never approve, accept or reject a service/i);
  assert.match(prompt, /Never invent services, prices/i);
  assert.match(prompt, /Never invent evidence/i);
  assert.match(prompt, /Never ask for, accept, repeat or invent owner ids/i);
  assert.match(prompt, /server-verified user session is attached/i);
  assert.match(prompt, /capture goals, pain points/i);
  // No identity or owner id is leaked into instructions.
  assert.equal(prompt.includes(USER_A), false);

  // Without a verified user the prompt says tools will refuse; AG-UI page context is appended.
  const anonymous = await strategyAgent.getInstructions({});
  const anonymousPrompt = typeof anonymous === "string" ? anonymous : JSON.stringify(anonymous);
  assert.match(anonymousPrompt, /No verified user session is attached/i);

  const withPage = contextFor(newStore());
  withPage.set("ag-ui", {
    context: [{ description: "Current wizard step", value: "Step 2: diagnostics" }],
  });
  const pagePrompt = await strategyAgent.getInstructions({ requestContext: withPage });
  assert.ok((typeof pagePrompt === "string" ? pagePrompt : JSON.stringify(pagePrompt)).includes("Step 2: diagnostics"));
});

test("mastra registers both agents + the strategy workflow; the demo stays the default and the strategy agent is selectable", async () => {
  // Chosen default: `default` remains the weather demo; the Strategy Agent is
  // opt-in under its own id, so the existing page/Channel keep working.
  assert.equal(mastra.getAgent("default").id, "weather-agent");
  assert.equal(mastra.getAgent("amo-strategy-agent").id, "amo-strategy-agent");
  assert.equal(mastra.getWorkflow("amo-strategy-plan").id, "amo-strategy-plan");

  // The AG-UI local-agent registry exposes both and accepts a per-request
  // RequestContext + verified resource id (the lead's route wiring seam).
  const agents = createLocalAgents({
    requestContext: contextFor(newStore()),
    resourceId: USER_A,
  });
  assert.ok("default" in agents);
  assert.ok("amo-strategy-agent" in agents);
  assert.equal(Object.keys(agents).length, 2);
});

test("agent uses the verified RequestContext user when it calls tools (mock model, offline)", async () => {
  const store = newStore();
  const requestContext = await seedWorkspace(store, USER_A);
  const seenToolNames = new Set<string>();
  let calls = 0;
  const model = new MockLanguageModelV3({
    doGenerate: async (options) => {
      calls += 1;
      for (const tool of (options.tools ?? []) as Array<{ name: string }>) seenToolNames.add(tool.name);
      if (calls === 1) return toolCallResult("getBusinessProfile", {});
      return textResult("The saved profile belongs to Harbourview Realty.");
    },
  });
  const agent = createStrategyAgent({ model });
  const response = await agent.generate("Read my saved business profile.", { requestContext });
  assert.equal(response.text, "The saved profile belongs to Harbourview Realty.");
  assert.equal(calls, 2);
  assert.deepEqual([...seenToolNames].sort(), [...STRATEGY_TOOL_NAMES].sort());
  // The tool ran with the RequestContext user: the second model call receives
  // that user's saved profile as the tool result.
  const secondPrompt = JSON.stringify(model.doGenerateCalls[1]?.prompt);
  assert.ok(secondPrompt.includes("Harbourview Realty"), "tool result should contain the verified user's profile");
  assert.equal(secondPrompt.includes(USER_B), false);

  // The same flow for a user with no saved data must not see user A's profile.
  const storeB = newStore();
  const requestContextB = contextFor(storeB, USER_B);
  let callsB = 0;
  const modelB = new MockLanguageModelV3({
    doGenerate: async () => {
      callsB += 1;
      if (callsB === 1) return toolCallResult("getBusinessProfile", {});
      return textResult("No profile is saved yet.");
    },
  });
  const agentB = createStrategyAgent({ model: modelB });
  const responseB = await agentB.generate("Read my saved business profile.", { requestContext: requestContextB });
  assert.equal(responseB.text, "No profile is saved yet.");
  const promptB = JSON.stringify(modelB.doGenerateCalls[1]?.prompt);
  assert.equal(promptB.includes("Harbourview Realty"), false, "user B must never receive user A's data");
});

test("agent also runs offline with Mastra's createMockModel V2 (text-only, no tools needed)", async () => {
  const store = newStore();
  const requestContext = contextFor(store);
  const model = createMockModel({ version: "v2", mockText: "Ready to plan your strategy." });
  const agent = createStrategyAgent({ model: model as never });
  const response = await agent.generate("Hello", { requestContext });
  assert.match(response.text, /Ready to plan your strategy/);
  assert.equal(await readState(store, USER_A), undefined, "a text-only turn must not touch the workspace");
});

test("agent rejects invalid AI structured output through the shared contract schema", async () => {
  const store = newStore();
  const requestContext = contextFor(store);
  const invalid = { schemaVersion: 1, executiveSummary: "A brief the model made up" };
  const model = new MockLanguageModelV3({
    doGenerate: async () => textResult(JSON.stringify(invalid)),
  });
  const agent = createStrategyAgent({ model });

  await assert.rejects(
    async () =>
      await agent.generate("Create a strategy brief.", {
        requestContext,
        structuredOutput: { schema: strategyBriefSchema, jsonPromptInjection: true },
      }),
    (error: unknown) => {
      const message = String((error as Error)?.message ?? error);
      assert.match(message, /Structured output validation failed/i);
      assert.match(message, /selectedServiceIds/);
      return true;
    },
  );

  // Nothing was persisted by a rejected model response.
  assert.equal(await readState(store, USER_A), undefined);
});

test("invalid AI tool arguments are rejected safely and never create an accepted recommendation or brief", async () => {
  const store = newStore();
  const requestContext = await seedWorkspace(store);
  // Seed proposals so generateStrategyBrief could run if the forged input passed.
  assert.equal((await execTool(strategyTools.recommendServices, {}, requestContext)).ok, true);

  let calls = 0;
  const model = new MockLanguageModelV3({
    doGenerate: async () => {
      calls += 1;
      if (calls === 1) {
        // The model tries to select a service that is not in the catalog and
        // to smuggle an owner/approval field into the tool input.
        return toolCallResult("generateStrategyBrief", {
          selectedServiceIds: ["not-a-service"],
          ownerId: OTHER_OWNER,
          approved: true,
        });
      }
      return textResult("That selection was rejected; please choose from the proposed services.");
    },
  });
  const agent = createStrategyAgent({ model });
  const response = await agent.generate("Approve not-a-service and build the roadmap.", { requestContext });

  assert.equal(response.text, "That selection was rejected; please choose from the proposed services.");
  assert.equal(calls, 2, "the agent should call the model again after the tool error");
  const secondPrompt = JSON.stringify(model.doGenerateCalls[1]?.prompt);
  assert.match(secondPrompt, /Tool input validation failed|Unrecognized key|ownerId/i);

  const state = await readState(store, USER_A);
  assert.equal(state?.strategyBrief ?? null, null, "a rejected tool call must not persist a brief");
  assert.deepEqual(
    (state?.recommendations ?? []).map((recommendation: Record<string, any>) => recommendation.serviceId),
    REAL_ESTATE_SERVICE_ORDER,
  );
  for (const recommendation of state?.recommendations ?? []) {
    assert.equal("decision" in recommendation, false, "no recommendation may become accepted");
  }
  assertNoDecisionOrOwnerKeys(state, "workspace state");
});

test("same valid tool call without forged fields still cannot auto-approve and returns a draft only", async () => {
  const store = newStore();
  const requestContext = await seedWorkspace(store);
  await execTool(strategyTools.recommendServices, {}, requestContext);

  let calls = 0;
  const model = new MockLanguageModelV3({
    doGenerate: async () => {
      calls += 1;
      if (calls === 1) {
        return toolCallResult("generateStrategyBrief", {
          selectedServiceIds: ["whatsapp-lead-qualification"],
        });
      }
      return textResult("Draft roadmap ready for your review.");
    },
  });
  const agent = createStrategyAgent({ model });
  const response = await agent.generate("Generate the draft roadmap for WhatsApp qualification.", { requestContext });
  assert.equal(response.text, "Draft roadmap ready for your review.");
  assert.equal(calls, 2);

  const state = await readState(store, USER_A);
  assert.notEqual(state?.strategyBrief ?? null, null);
  assert.equal(strategyBriefSchema.safeParse(state?.strategyBrief).success, true);
  assert.equal(roadmapSchema.safeParse(state?.strategyBrief?.roadmap).success, true);
  assert.deepEqual(state?.selectedServiceIds, ["whatsapp-lead-qualification"]);
  for (const recommendation of state?.recommendations ?? []) {
    assert.equal("decision" in recommendation, false);
  }
  const keys = collectKeys(state);
  for (const key of ["decision", "accepted", "approved", "approvedAt", "reviewSnapshot"]) {
    assert.equal(keys.has(key), false, `workspace must not contain ${key}`);
  }
  // The tool result told the model approval is still required.
  const secondPrompt = JSON.stringify(model.doGenerateCalls[1]?.prompt);
  assert.match(secondPrompt, /approvalRequired/);
  assert.match(secondPrompt, /draft/);
});
