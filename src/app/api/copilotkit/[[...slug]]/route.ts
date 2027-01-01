import {
  CopilotRuntime,
  CopilotKitIntelligence,
  createCopilotEndpoint,
  InMemoryAgentRunner,
} from "@copilotkit/runtime/v2";
import { createLocalAgents } from "@/agent";
import { handle } from "hono/vercel";
import {
  createSupabaseModelBudget,
  runWithModelBudget,
  type ModelBudget,
} from "@/lib/ai-inference/model-budget";
import { createSupabaseAiBudgetAdminClient } from "@/lib/ai-inference/budget-admin";
import { getVerifiedSession, type VerifiedSession } from "@/lib/auth/require-user";
import {
  aiInferenceControlsUnavailableResponse,
  isLocalRuntime,
  isRuntimeDiscoveryRequest,
  isRuntimeMeteredRequest,
  paidInferenceGate,
  reserveAiInference,
} from "@/lib/copilotkit-runtime-gate";
import { createClient } from "@/lib/supabase/server";
import {
  createStrategyRequestContext,
  createSupabaseStrategyWorkspaceStore,
  type StrategyWorkspaceStore,
} from "@/mastra/strategy";

// Each request carries Supabase session cookies and constructs its own runtime.
// Node.js is required by Mastra and the local AG-UI bridge.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const managedKey = process.env.CPK_INTELLIGENCE_API_KEY;
const localDevelopment = process.env.NODE_ENV === "development";

function unauthorized(): Response {
  return Response.json(
    { error: "Authentication required" },
    { status: 401, headers: { "cache-control": "no-store" } },
  );
}

/**
 * Build one runtime for the verified user. The agent resource id and the
 * Mastra request context come only from the server-verified session, never
 * from the request body, AG-UI context, headers or a client thread id.
 */
function createRuntimeForSession(
  session: VerifiedSession,
  workspaceStore?: StrategyWorkspaceStore,
): CopilotRuntime {
  const user = {
    id: session.user.id,
    ...(session.user.email ? { email: session.user.email } : {}),
  };
  const requestContext = createStrategyRequestContext({
    user,
    ...(workspaceStore ? { store: workspaceStore } : {}),
  });
  const agents = createLocalAgents({
    requestContext,
    resourceId: session.user.id,
  });

  return new CopilotRuntime({
    agents,
    // Managed Intelligence/threads stay opt-in for local development only.
    // Preview and Production use the per-request in-memory runner and never a
    // shared demo identity.
    ...(managedKey && localDevelopment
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
          identifyUser: () => ({
            id: user.id,
            name: user.email ?? user.id,
          }),
        }
      : { runner: new InMemoryAgentRunner() }),
  });
}

async function handleRequest(request: Request): Promise<Response> {
  const session = await getVerifiedSession();
  if (!session) return unauthorized();

  // Discovery (`GET /info`) is metadata-only and must keep working while paid
  // inference is disabled. Only runtime routes that can invoke a paid model
  // consume a request reservation; AG-UI connect/stop, thread routes and other
  // control traffic are never charged. Metered execution is gated before any
  // runtime, agent or model object is constructed for this request.
  if (isRuntimeMeteredRequest(request)) {
    const supabase = await createClient();
    const gate = await paidInferenceGate({
      reserve: () => reserveAiInference(supabase),
    });
    if (gate) return gate;
    const workspaceStore = createSupabaseStrategyWorkspaceStore(
      supabase,
      session.user.id,
    );
    // Development/test may run the local demo without paid controls. Every
    // built environment must use the server-only admin client; the verified
    // session owner id is passed explicitly to the writer-owned RPC.
    if (isLocalRuntime()) {
      return handleRuntimeRequest(session, request, workspaceStore);
    }
    let budget: ModelBudget;
    try {
      budget = createSupabaseModelBudget(
        createSupabaseAiBudgetAdminClient(),
        session.user.id,
      );
    } catch {
      return aiInferenceControlsUnavailableResponse();
    }
    // Every provider attempt in this request (including retries and multi-step
    // tool loops) reserves its own budget through this ambient budget.
    return runWithModelBudget(budget, () => {
      return handleRuntimeRequest(session, request, workspaceStore);
    });
  }

  return handleRuntimeRequest(session, request);
}

async function handleRuntimeRequest(
  session: VerifiedSession,
  request: Request,
  workspaceStore?: StrategyWorkspaceStore,
): Promise<Response> {
  const runtimeForRequest = createRuntimeForSession(session, workspaceStore);
  const app = createCopilotEndpoint({
    runtime: runtimeForRequest,
    basePath: "/api/copilotkit",
  });
  const response = await handle(app)(request);
  if (isRuntimeDiscoveryRequest(request)) {
    response.headers.set("cache-control", "no-store");
  }
  return response;
}

export const GET = handleRequest;
export const POST = handleRequest;
export const PATCH = handleRequest;
export const DELETE = handleRequest;
