/**
 * Shared offline helpers for the AMO strategy agent tests.
 *
 * Lives under `tests/fixtures/` so the `tests/*.test.mts` glob does not run it.
 * Models are mocks, the workspace store is in-memory (or an injected fake), and
 * `globalThis.fetch` is replaced with a guard that fails any outbound request.
 */
import assert from "node:assert/strict";
import type { RequestContext } from "@mastra/core/request-context";
import {
  businessProfileSchema,
  diagnosticsSchema,
} from "../../../src/lib/contracts/index.ts";
import {
  createInMemoryStrategyWorkspaceStore,
  createStrategyRequestContext,
  type InMemoryStrategyWorkspaceStore,
  type StrategyWorkspaceStore,
} from "../../../src/mastra/strategy/index.ts";
import { strategyTools } from "../../../src/mastra/tools/strategy-tools.ts";
import { makeRealEstateDiagnostics, makeRealEstateProfile } from "../contracts/profiles.mts";

export type Loose = Record<string, any>;

export const USER_A = "00000000-0000-4000-8000-000000000901";
export const USER_B = "00000000-0000-4000-8000-000000000902";
export const OTHER_OWNER = "00000000-0000-4000-8000-000000000903";

export const REAL_ESTATE_SERVICE_ORDER = [
  "whatsapp-lead-qualification",
  "appointment-scheduling",
  "ai-website-assistant",
  "crm-integration",
  "performance-dashboard",
];

export const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

// Fail loudly if anything in the strategy tests tries to reach the network.
globalThis.fetch = (async () => {
  throw new Error("Network access is disabled in strategy-agent tests");
}) as typeof fetch;

export function textResult(text: string) {
  return {
    content: [{ type: "text" as const, text }],
    finishReason: { unified: "stop" as const, raw: "stop" },
    usage: USAGE,
    warnings: [],
  };
}

export function toolCallResult(toolName: string, input: unknown, toolCallId = "call-1") {
  return {
    content: [
      {
        type: "tool-call" as const,
        toolCallId,
        toolName,
        input: JSON.stringify(input),
      },
    ],
    finishReason: { unified: "tool-calls" as const, raw: "tool_calls" },
    usage: USAGE,
    warnings: [],
  };
}

export function realEstateInputs() {
  return {
    profile: businessProfileSchema.parse(makeRealEstateProfile()),
    diagnostics: diagnosticsSchema.parse(makeRealEstateDiagnostics()),
  };
}

export function sparseProfile(overrides: Loose = {}) {
  return businessProfileSchema.parse({
    schemaVersion: 1,
    company: { name: "Grey Rock Realty", website: null, description: "Independent real-estate agency." },
    industry: "Residential real estate agency",
    offerings: ["Home sales"],
    segments: ["First-time buyers"],
    geography: ["Halifax, Nova Scotia"],
    objectives: ["Grow listings"],
    unknowns: [],
    evidence: [],
    fieldConfirmation: {
      companyName: "confirmed",
      industry: "confirmed",
      offerings: "confirmed",
      segments: "confirmed",
      geography: "confirmed",
      objectives: "confirmed",
    },
    ...overrides,
  });
}

export function sparseDiagnostics(overrides: Loose = {}) {
  return diagnosticsSchema.parse({
    schemaVersion: 1,
    goals: ["Respond to WhatsApp leads faster"],
    painPoints: ["Agents qualify leads manually"],
    currentTools: ["WhatsApp Business"],
    volume: null,
    budget: { currency: "CAD", minMinor: null, maxMinor: null },
    constraints: [],
    readiness: { level: "medium" },
    unknowns: [],
    ...overrides,
  });
}

export function newStore(): InMemoryStrategyWorkspaceStore {
  return createInMemoryStrategyWorkspaceStore();
}

export function contextFor(store: StrategyWorkspaceStore, userId = USER_A): RequestContext {
  return createStrategyRequestContext({
    user: { id: userId, email: "owner@harbourview.example.com", name: "Avery Chen" },
    store,
  });
}

/** Read state through the async-capable store interface. */
export async function readState(
  store: StrategyWorkspaceStore,
  userId = USER_A,
): Promise<Record<string, any> | undefined> {
  return await store.get(userId);
}

export async function execTool(
  tool: { execute?: (input: any, context: any) => Promise<any> },
  input: unknown,
  requestContext?: RequestContext,
): Promise<Loose> {
  assert.ok(tool.execute, "tool.execute must be defined");
  return await tool.execute(input, { requestContext } as never);
}

/** Seed profile + diagnostics for a user through the real tools. */
export async function seedWorkspace(
  store: StrategyWorkspaceStore,
  userId = USER_A,
  inputs: { profile: Loose; diagnostics: Loose } = realEstateInputs(),
): Promise<RequestContext> {
  const requestContext = contextFor(store, userId);
  const profileResult = await execTool(strategyTools.updateBusinessProfile, { profile: inputs.profile }, requestContext);
  assert.equal(profileResult.ok, true, `profile seed failed: ${JSON.stringify(profileResult)}`);
  const diagnosticsResult = await execTool(
    strategyTools.saveDiagnostics,
    { diagnostics: inputs.diagnostics },
    requestContext,
  );
  assert.equal(diagnosticsResult.ok, true, `diagnostics seed failed: ${JSON.stringify(diagnosticsResult)}`);
  return requestContext;
}

export function collectKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
  } else if (value !== null && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      keys.add(key);
      collectKeys(nested, keys);
    }
  }
  return keys;
}

/** Assert no decision/approval/ownership keys exist anywhere in a payload. */
export function assertNoDecisionOrOwnerKeys(value: unknown, label: string): void {
  const keys = collectKeys(value);
  for (const key of [
    "decision",
    "accepted",
    "approved",
    "approvedAt",
    "reviewSnapshot",
    "reviewedRevision",
    "ownerId",
    "owner_id",
    "userId",
    "user_id",
  ]) {
    assert.equal(keys.has(key), false, `${label} must not contain ${key}`);
  }
}
