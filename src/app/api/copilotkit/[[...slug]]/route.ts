import {
  CopilotRuntime,
  CopilotKitIntelligence,
  createCopilotEndpoint,
  InMemoryAgentRunner,
} from "@copilotkit/runtime/v2";
import { createLocalAgents } from "@/agent";
import { handle } from "hono/vercel";

// AMO-30 must replace the demo identity with a verified server session.
const managedKey = process.env.CPK_INTELLIGENCE_API_KEY;
const localDemo = process.env.NODE_ENV === "development";

const runtime = new CopilotRuntime({
  agents: createLocalAgents(),
  // --- copilotkit:intelligence (remove this block to opt out) ---
  ...(managedKey && localDemo
    ? {
        intelligence: new CopilotKitIntelligence({
          apiKey: managedKey,
          ...(process.env.INTELLIGENCE_API_URL
            ? { apiUrl: process.env.INTELLIGENCE_API_URL }
            : {}),
          ...(process.env.INTELLIGENCE_GATEWAY_WS_URL
            ? { wsUrl: process.env.INTELLIGENCE_GATEWAY_WS_URL }
            : {}),
        }),
        // Demo stub — replace with your real auth-derived user identity before any
        // multi-user deployment, or all users share one thread history. The id
        // must correspond to a user that exists in CopilotKit Intelligence;
        // an unknown id (like this literal) can make thread operations fail.
        identifyUser: () => ({ id: "demo-user", name: "Demo User" }),
      }
    : { runner: new InMemoryAgentRunner() }),
  // --- /copilotkit:intelligence ---
});

const app = createCopilotEndpoint({
  runtime,
  basePath: "/api/copilotkit",
});

const dispatch = handle(app);

function handleRequest(request: Request) {
  // Never silently fall back to anonymous chat when managed auth is expected.
  if (managedKey && !localDemo) {
    return Response.json({ error: "Managed chat requires authentication setup" }, { status: 503 });
  }
  return dispatch(request);
}

export const GET = handleRequest;
export const POST = handleRequest;
export const PATCH = handleRequest;
export const DELETE = handleRequest;
