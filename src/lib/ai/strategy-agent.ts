/**
 * Browser-safe identifiers for the AMO Strategy Agent. The Mastra agent module
 * re-exports these values; UI code must import this file rather than pulling
 * the server agent/tools into the browser bundle.
 */
export const STRATEGY_AGENT_ID = "amo-strategy-agent" as const;
export const STRATEGY_AGENT_NAME = "AMO AI Strategy Agent" as const;
