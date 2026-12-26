import { MastraAgent } from "@ag-ui/mastra";
import type { AbstractAgent } from "@ag-ui/client";
import type { RequestContext } from "@mastra/core/request-context";
import { mastra } from "@/mastra";

/** Per-request identity the route may attach to the local AG-UI agents. */
export interface LocalAgentRequestOptions {
  /**
   * Server-built request context carrying the verified user. Build it per
   * request from the verified session (`createStrategyRequestContext`) — never
   * from client-supplied ids and never once at module scope.
   */
  requestContext?: RequestContext;
  /** Verified user id used as the Mastra memory resource (never client input). */
  resourceId?: string;
}

/**
 * Every local Mastra agent, keyed by name — what the web route mounts.
 *
 * Unlike the HTTP-backed starters there is no agent server here: the agents run
 * in this process. With no options this preserves the demo behavior; passing a
 * per-request `requestContext`/`resourceId` lets the route scope the Strategy
 * Agent's tools and memory to the verified user. Security wiring (auth check,
 * `identifyUser`, per-request agent construction) is integrated by the lead.
 */
export function createLocalAgents(
  options: LocalAgentRequestOptions = {},
): Record<string, AbstractAgent> {
  // @ts-expect-error - ignore for now, typing error
  return MastraAgent.getLocalAgents({
    mastra,
    ...(options.requestContext ? { requestContext: options.requestContext } : {}),
    ...(options.resourceId ? { resourceId: options.resourceId } : {}),
  }) as Record<string, AbstractAgent>;
}

/**
 * The single agent the Channel drives.
 *
 * A Channel is one conversation surface, so it takes one agent. The first local
 * agent is the deliberate choice, and an empty registry is a configuration error
 * worth failing loudly on rather than starting a Channel that answers nothing.
 */
export function createDefaultAgent(): AbstractAgent {
  const agents = createLocalAgents();
  const first = Object.values(agents)[0];
  if (!first) {
    throw new Error(
      "No local Mastra agents found — check src/mastra registers at least one.",
    );
  }
  return first;
}
