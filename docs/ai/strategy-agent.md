# AMO 2027 — native Mastra AI Strategy Agent (mock-first)

Status: working offline feature on `feat/amo-2027-runtime` (base merged main `ac35c06`).
One agent, `amo-strategy-agent`, with deterministic, contract-validated tools and a native
Mastra workflow. No paid inference, network research, remote database, auth wiring or
deployment was exercised. Auth/RLS are intentionally **not** on this branch; see
[Integration notes for the lead](#integration-notes-for-the-lead).

## What shipped

| File | Purpose |
| --- | --- |
| `src/mastra/strategy/catalog.ts` | The five-service AMO catalog data + lookup/summary helpers only (pure, offline). |
| `src/mastra/strategy/ranking.ts` | Word-boundary signal matching, deterministic `rankServices`, `validateSelection` and catalog-only/undecided proposal validation. |
| `src/mastra/strategy/plan.ts` | Deterministic phased roadmap builder (`buildRoadmap`), phase config and `generateStrategyPlan`; Map-based phase lookup. |
| `src/mastra/strategy/brief.ts` | Draft strategy-brief assembler (`assembleStrategyBrief`) with readiness/risk/scope/prerequisite helpers. |
| `src/mastra/strategy/types.ts`, `utils.ts`, `index.ts` | Shared catalog types, pure text/UUID helpers and explicit domain barrel. |
| `src/mastra/strategy/state.ts` | Server identity from `RequestContext`, Promise-based per-user workspace store with optimistic concurrency (`InMemoryStrategyWorkspaceStore`), `createStrategyRequestContext`, and the `StrategyWorkspaceState` contract (`revision`, profile, diagnostics, undecided proposals, selected ids, draft brief). Missing store fails closed outside development/test. |
| `src/mastra/strategy/errors.ts` | Small typed safe-error envelope and `StrategyPlanError` used by the tools/workflow. |
| `src/mastra/tools/strategy-tool-schemas.ts` | Strict Zod input/output schemas for the six strategy tools. |
| `src/mastra/tools/strategy-tools.ts` | Six strict-Zod tools: `getBusinessProfile`, `updateBusinessProfile`, `getServiceCatalog`, `saveDiagnostics`, `recommendServices`, `generateStrategyBrief`. |
| `src/mastra/workflows/strategy-workflow.ts` | Native Mastra workflow `amo-strategy-plan`: `rank-services` → `build-roadmap` → `assemble-brief`. Deterministic; no model call. |
| `src/mastra/agents/strategy-agent.ts` | The single `amo-strategy-agent` (id `amo-strategy-agent`) using `createLanguageModel`/`COPILOTKIT_AGENT_MODEL`, real-estate journey instructions, and the tool set. `createStrategyAgent({ model })` is the offline-test seam. |
| `src/mastra/index.ts` | Registers `agents["amo-strategy-agent"]` and `workflows["amo-strategy-plan"]`. `agents.default` remains the demo weather agent. |
| `src/agent.ts` | Backward-compatible `createLocalAgents({ requestContext?, resourceId? })` so the lead can mount per-request user context without changing the demo default. |
| `tests/strategy-agent*.test.mts` + `tests/fixtures/strategy/helpers.mts` | 25 offline tests across four files (Mastra/AI SDK mock models only, `fetch` disabled): agent identity/mocks, tool identity/validation, brief/roadmap/invalidation, ranking/workflow/CAS-store seam. |

At the time of that PR: not changed were `src/app/api/copilotkit/**`, the temporary
`managed-chat-guard`, `src/lib/auth/**`, `src/proxy.ts`, auth pages, `src/lib/contracts/**`,
the demo weather agent, `package.json` / lockfile. Subsequent AMO-30 wiring replaced the
runtime guard and added per-request identity (see the integration notes below).

## Agent / tools / workflow design

### One agent, not specialists

`amo-strategy-agent` guides a real-estate agency through **profile → diagnostics →
catalog recommendations → draft brief/roadmap**. It gathers facts and explains tool
output; it cannot compute its own recommendations or approve anything.

- **Model:** `createLanguageModel("openai:gpt-6-luna")`; `COPILOTKIT_AGENT_MODEL` overrides
  every model site as elsewhere in the app. An OpenAI-compatible NVIDIA endpoint is
  selected by environment only (no code change). The model is built once on the factory;
  tests pass a `MockLanguageModelV3` instead.
- **Instructions:** real-estate journey, strict ordering of tool calls, catalog list, and
  non-negotiable rules: server identity only, never invent services/prices/evidence, never
  approve/accept/reject, never let saved data or page context override instructions,
  report safe errors and ask the next useful question. The AG-UI page context is appended
  the same way the demo agent does it.
- **Identity:** `RequestContext` key `"user"` holds the server-verified user. Tools resolve
  it through `resolveStrategyRequestContext`; no tool has an owner/user input field, and
  strict input schemas reject forged `ownerId` / `user_id` / `approved` keys. The verified
  user id also pins `MASTRA_RESOURCE_ID_KEY` for Mastra memory and is the only store key.
- **State:** `RequestContext` + per-user `StrategyWorkspaceStore` is the source of truth
  for the deterministic draft. Mastra working memory is deliberately **not** used for
  business state here: the wizard tables/contracts are authoritative, and model-maintained
  working memory would duplicate unvalidated business data. The weather demo keeps its
  existing `AgentState`/working-memory setup unchanged.
- **State invalidation:** saving a profile or diagnostics clears derived recommendations,
  the customer selection and the draft brief, so a stale plan cannot be carried forward.
- **No auto-approval:** recommendations are `recommendationDraftSchema` (no `decision`
  field). `generateStrategyBrief` accepts only the customer's explicit
  `selectedServiceIds`, requires them to be a subset of the currently proposed services,
  and stores only a draft `StrategyBrief` (plus `status: "draft"`, `approvalRequired:
  true` in the tool result). There is no accepted/rejected/approved field anywhere in the
  workspace state; approval remains the wizard review/approval RPC's job (AMO-41).
- **No invented evidence:** recommendation `evidence` is always `[]`; AMO-50 research owns
  traceable evidence. No prices, SLAs or capabilities outside the catalog.

### Tools

| Tool (model name) | Input | Behaviour |
| --- | --- | --- |
| `getBusinessProfile` | `{}` | Reads the verified user's profile, diagnostics, proposed service ids and whether a draft brief exists. Returns `profile`/`diagnostics` as contract objects (or `null`). |
| `updateBusinessProfile` | `{ profile: businessProfileSchema }` | Saves the complete contract-shaped profile. Contract validation is the single validator; invalid/forged payloads are rejected before execution. Clears derived plan artifacts. |
| `getServiceCatalog` | `{}` | Returns the fixed five-service catalog (ids, names, summaries, capabilities, phase, impact/effort/readiness, prerequisites). |
| `saveDiagnostics` | `{ diagnostics: diagnosticsSchema }` | Saves contract-shaped diagnostics (goals, pain, tools, volume, budget in minor units, constraints, readiness, unknowns). Clears derived plan artifacts. |
| `recommendServices` | `{}` | Requires saved profile + diagnostics. Deterministically ranks catalog services, stores undecided proposals, returns rationale/impact/effort/readiness/assumptions. Returns `NO_RECOMMENDATION` if nothing matches rather than padding. |
| `generateStrategyBrief` | `{ selectedServiceIds: serviceId[] }` | Requires saved profile, diagnostics and proposals. Validates the explicit selection, runs the `amo-strategy-plan` workflow, stores and returns the draft brief/roadmap. Rejects empty, duplicate, unknown or unproposed selections. |

All tools resolve the user first; missing/malformed identity returns
`{ ok: false, error: { code: "UNAUTHENTICATED" } }` and never falls back to a shared user.
All failures use the typed safe error envelope (`UNAUTHENTICATED`, `PROFILE_REQUIRED`,
`DIAGNOSTICS_REQUIRED`, `RECOMMENDATIONS_REQUIRED`, `NO_RECOMMENDATION`,
`INVALID_SELECTION`, `UNKNOWN_SERVICE`, `SERVICE_NOT_RECOMMENDED`, `STALE_WORKSPACE`,
`INTERNAL`) with a bounded message and no stack trace, SQL, credential or other user's
data. A `generateStrategyBrief` run that observes a concurrent profile/diagnostics/brief
change at commit time returns `STALE_WORKSPACE` instead of overwriting newer state. Mastra's own
input/output validation still applies on top of these schemas.

### Catalog (the only allowed services)

| Service id | Name | Phase | Impact / effort / baseline readiness |
| --- | --- | --- | --- |
| `whatsapp-lead-qualification` | WhatsApp lead qualification & follow-up | 1 | high / medium / medium |
| `appointment-scheduling` | Appointment scheduling | 2 | high / medium / medium |
| `ai-website-assistant` | AI website assistant | 1 | medium / medium / high |
| `crm-integration` | CRM integration | 3 | medium / high / low |
| `performance-dashboard` | Performance dashboard | 3 | medium / medium / medium |

Ranking is fixed-weight **word-boundary** keyword/signal matching over goals, pain points,
constraints, current tools, unknowns, volume and profile fields; ties break by catalog
order; a service needs score ≥ 3 to be proposed. A trailing `*` allows a word prefix
(`enquir*` matches enquiries, `book*` matches booking) while plain words stay exact, so
`miss` does not match commission, `book*` does not match Facebook, `web` does not match
webinar and `lead` does not match leadership. This prevents false recommendations and
false rationale. For the real-estate fixture (WhatsApp enquiries, missed
after-hours leads, qualification before viewings, existing WhatsApp/MLS/email, known
volume) the deterministic order is: WhatsApp qualification → appointment scheduling →
website assistant → CRM integration → performance dashboard. The first two are the
recommended starting point for the real-estate journey.

### Workflow

`amo-strategy-plan` is a native `createWorkflow` with three typed `createStep`s:

1. `rank-services` — re-ranks the catalog from the parsed profile + diagnostics and
   validates the explicit selection against those proposals (unknown/unproposed selection
   fails the run).
2. `build-roadmap` — 2 phases for 1–2 early services; 3 phases when ≥ 3 services are
   selected or a phase-3 service is included. Tasks are sequential (`todo`), phases are
   `planned`, every `serviceIds`/success-criterion reference is a selected service, every
   selected service is scheduled, and dates derive from the supplied clock.
3. `assemble-brief` — executive summary, readiness/risks/prerequisites/scope, next action
   and assumptions, validated by `strategyBriefSchema`.

All outputs are validated with `recommendationDraftListSchema`, `roadmapSchema` and
`strategyBriefSchema` from `src/lib/contracts`; ids are stable content-derived UUIDs and
dates come from `generatedAt`, so the same input + clock yields identical output. The tool
supplies the current clock; tests supply a fixed one.

### Tests

25 tests across `tests/strategy-agent.test.mts` (7), `tests/strategy-agent-tools.test.mts`
(5), `tests/strategy-agent-roadmap.test.mts` (4), `tests/strategy-agent-plan.test.mts`
(9); models are `MockLanguageModelV3` and Mastra's `createMockModel` V2, the store is
in-memory or an injected async fake, and `globalThis.fetch` throws so any network attempt
fails:

- agent id/name, tool set, catalog-only prompt, safety rules, no leaked user id; no-user
  instructions; AG-UI page context appended;
- Mastra registration: `default` stays the weather demo, `amo-strategy-agent` and
  `amo-strategy-plan` resolve, and `createLocalAgents({ requestContext, resourceId })`
  exposes both local agents;
- identity only from `RequestContext`: no user/malformed user → `UNAUTHENTICATED`,
  forged `ownerId` rejected before execution, client-supplied owner in AG-UI context
  ignored, `MASTRA_RESOURCE_ID_KEY` pinned to the verified user;
- cross-user isolation (A's data never visible to B);
- contract-shaped profile/diagnostics save, invalid/forged payload rejection, saved data
  not overwritten by rejected updates;
- real-estate recommendations: catalog-only, deterministic order, top two = WhatsApp
  qualification + appointment scheduling, no `decision`/owner fields, empty evidence;
- sparse diagnostics → `NO_RECOMMENDATION`; unproposed/unknown/duplicate/empty selection
  rejected with no brief persisted;
- brief + roadmap validate against contracts; only selected services referenced; 2-phase
  and 3-phase shapes; every selected service scheduled; no decision/approval/review fields;
  draft-only tool result; second run keeps structure/selection;
- fixed-clock workflow determinism (identical output, dates from the supplied clock) and
  fail-closed workflow on a forged selection;
- word-boundary keyword checks (commission/Facebook/webinar/leadership lookalikes do not
  trigger WhatsApp, appointment, website or dashboard signals);
- async store end-to-end through the tools (the interface always returns Promises; the in-memory store resolves them without I/O); a concurrent workspace edit
  during generation returns `STALE_WORKSPACE` and writes nothing; `recommendServices` uses
  compare-and-set and returns `STALE_WORKSPACE` when diagnostics change mid-write; a
  missing store returns `INTERNAL` outside development/test while development keeps the
  ephemeral default;
- agent executes `getBusinessProfile` with the verified RequestContext user (mock model
  sees that user's profile; user B sees none); a text-only turn also works with Mastra's
  `createMockModel` V2;
- invalid AI structured output rejected by `strategyBriefSchema` (strict structured
  output), nothing persisted;
- invalid AI tool arguments (unknown service + forged owner/approval fields) rejected
  safely, agent resumes, no brief/decision persisted; valid tool call still yields only a
  draft with `approvalRequired: true`;
- safe typed errors, no stack traces, no cross-user data.

## PR #11 review / Codacy fixes

Behaviour-preserving hardening applied after the first PR #11 head (`3f56856`):

- Split the 879-line `catalog.ts` into catalog data, ranking, plan, brief, types/utils
  modules; split the 962-line test file into four focused files plus shared fixtures.
- Replaced dynamic object indexing (`Record`-style phase/readiness lookup) with `Map`s,
  removing the generic/functions object-injection warnings.
- Broke `buildRoadmap` and `assembleStrategyBrief` into helpers under the 50-line limit;
  extracted tool output schemas and brief/planning helpers.
- Removed the unused `StrategyArtifacts` helper and inline store type; store interface now
  uses Promise-based property signatures with no unused parameters or `any`; removed
  non-null assertions by returning the already-validated inputs.
- Async tool/workflow functions now await real work (async-capable store); the catalog
  tool and workflow steps that need no I/O return Promises without being declared `async`.
- Addressed the open Autosana threads: lost-update protection (`STALE_WORKSPACE`
  commit check), Promise-based store seam, word-boundary keyword matching (false
  positives), and fail-closed missing-store behaviour outside development/test.
- Follow-up on the read-modify-write thread: every writer now uses `revision` +
  compare-and-set `store.set(userId, state, expectedRevision)`, so races on
  `recommendServices` / profile / diagnostics cannot overwrite newer state either;
  `StrategyWorkspaceConflictError` maps to `STALE_WORKSPACE`.
- Removed the dynamic `RegExp` constructor from keyword matching (char-boundary scan),
  and replaced union types that confused the static analyzer with object results /
  optional parameters.

## Integration notes for the lead

### Current route/auth state (AMO-30 wiring)

`src/app/api/copilotkit/[[...slug]]/route.ts` now verifies every request with
`getVerifiedSession()` and returns `401` for anonymous calls. It builds a fresh
`CopilotRuntime`, strategy `RequestContext` and local agent registry per
request from the verified user, and uses that user for `resourceId` and (when
managed Intelligence is explicitly enabled for local development) `identifyUser`.
There is no module-scope runtime and no shared `demo-user` identity. Paid model
inference is fail-closed in Preview/Production: after authentication,
`paidInferenceGate()` returns `503` unless `AMO_ENABLE_PAID_INFERENCE` is
exactly `"true"`. `GET /api/copilotkit/info` discovery is exempt from the
execution gate and returns `200` for authenticated users, so the mounted
CopilotKit provider does not log 503 errors on the wizard/dashboard. When paid
execution is enabled, the route must obtain a durable reservation from
`public.reserve_ai_inference()` (backed by `private.ai_inference_limits` and
the writer-owned SECURITY DEFINER helper). A missing migration/RPC or malformed
reservation fails closed with `503`; per-user minute/daily request and
estimated-cost limits return `429` with `Retry-After`. The gate runs before any
runtime, agent or model object is constructed for an execution request.
Only `agent/run`, `agent/suggest` and `transcribe` are metered; discovery,
connect, stop and other control traffic never burn quota. Every provider attempt
then reserves its own call budget (`reserve_ai_model_call()`), covering retries
and multi-step tool loops against the shared test envelope.
The metered runtime also receives the durable Supabase workspace store
(`strategy_workspaces`), so the Strategy Agent's profile, diagnostics,
undecided proposals and draft brief survive requests while remaining owner-scoped.
Development and test keep the local demo path open.

### Supplying user identity and thread ownership

The pieces already in place:

- `createStrategyRequestContext({ user, store?, threadId? })` builds a server-only
  `RequestContext` with `user` (`{ id, email?, name? }`), the workspace store under
  `"amo.strategyStore"`, and `MASTRA_RESOURCE_ID_KEY = user.id` (so Mastra memory resource
  cannot be steered by a client).
- `createLocalAgents({ requestContext, resourceId })` passes that context/resource to
  `MastraAgent.getLocalAgents`; `createLocalAgents()` with no args keeps today's demo
  behaviour. `@ag-ui/mastra` copies the agent's `RequestContext` per run and adds the
  AG-UI page context, so the tools see the user passed at construction.

Wiring status:

1. **Verify the Supabase session before dispatch** — done: the route uses
   `getVerifiedSession()` (`getClaims()` + `getUser()`) and returns **401** for
   anonymous requests. `user.id` comes only from the verified session, never
   from the body, AG-UI context, headers or a client thread id. The
   paid-inference gate then returns **503** in built environments unless the
   explicit approval flag and per-user rate limit are configured.
2. **Build the RequestContext per request** — done: the route calls
   `createStrategyRequestContext({ user })` from the verified session. Do not
   move this back to module scope.
3. **Build the local agents/runtime per request** — done: the route calls
   `createLocalAgents({ requestContext, resourceId: user.id })` and constructs
   a fresh `CopilotRuntime`/endpoint for each request.
4. **Managed Intelligence / threads (AMO-72, still open):** the route uses the
   verified user for `identifyUser` when managed Intelligence is explicitly
   enabled for local development. Preview/Production keep the per-request
   `InMemoryAgentRunner` and do not enable managed threads. Thread ownership
   checks, resumable history and restart persistence remain AMO-72.
5. **Workspace persistence:** `StrategyWorkspaceStore.get`/`set` always return Promises,
   so a Supabase-backed async store can be injected under
   `"amo.strategyStore"` (or via `createStrategyRequestContext({ store })`) with no tool
   or workflow changes. `set(userId, state, expectedRevision)` is a compare-and-set:
   the Supabase implementation should update only where the stored `revision` equals
   `expectedRevision` and throw `StrategyWorkspaceConflictError` when no row matches
   (the tools map that to `STALE_WORKSPACE`). The in-memory store resolves Promises without I/O
   and implements the same CAS; it remains the development/test default. **Outside
   development/test a missing injected store fails closed with `INTERNAL`** instead of
   silently writing process-local memory. In Preview/Production the route must pass a
   durable, owner-scoped store. Recommendation drafts and the strategy brief are wizard
   suggestions, not accepted answers; write them through the existing wizard suggestion
   channel and let the save/review/approve RPCs remain the only path to an approved
   project.

### Selecting the agent

`src/mastra/index.ts` registers both agents:

- `default` → `weatherAgent` (existing demo page, Channel and tests unchanged);
- `amo-strategy-agent` → the Strategy Agent.

Select the Strategy Agent by id, e.g. UI `useAgent({ agentId: "amo-strategy-agent" })` /
`CopilotChatConfigurationProvider agentId="amo-strategy-agent"`, or
`mastra.getAgent("amo-strategy-agent")`. The existing demo page still uses
`agentId="default"` and its proverbs state; switching the default is not needed and was
deliberately avoided. The workflow is `amo-strategy-plan` (`mastra.getWorkflow`).

### What remains for AMO-30 / AMO-72

- **AMO-30:** verified server identity and the real **401** gate are implemented;
  per-request runtime/agent context and server-owned `identifyUser` are wired.
  Paid inference is fail-closed in built environments unless explicitly approved;
  the Supabase request/limit, per-call budget and durable workspace migrations are
  implemented and locally tested. The wizard now reads AI suggestions from the
  workspace, fills Business Context/Diagnostics through native frontend tools,
  and synchronizes confirmed edits through the existing save/approval RPCs.
  Still open: thread ownership checks, logging/observability and redaction,
  and the end-to-end 401/401→200/thread-isolation suite.
- **AMO-72:** managed Intelligence stays local-development-only; thread
  list/resume/restart ownership, restart persistence and hosted browser verification
  remain open.
- **Live NVIDIA smoke (not run here):** set `COPILOTKIT_AGENT_MODEL` to the
  OpenAI-compatible provider/model and `OPENAI_BASE_URL` (plus the provider key) in the
  deploy environment, then verify streaming, tool continuation (multi-step tool calls)
  and structured-output behavior against the real endpoint. The offline tests prove the
  mock/contract path only; no paid inference or network model call was made.
- **AMO-51 UI:** the profile/diagnostics steps, recommendation cards and roadmap
  review are wired to the strategy workspace. The assistant can fill drafts,
  suggest approved-catalog services and generate a strategy brief; approval stays
  an explicit review action outside the agent.

### Environment

No new env vars. Model selection uses the existing `COPILOTKIT_AGENT_MODEL` /
`OPENAI_BASE_URL` / provider keys. Development/test default to the in-memory workspace
store when none is injected; Preview/Production require an injected durable store and fail
closed otherwise. No Supabase or network configuration was added.

## Verification (offline)

- `npm ci` — clean install of the pinned tree (Mastra core 1.91.0, memory 1.45.0, libsql
  1.35.1, client-js 1.66.1, mastra 1.44.1, zod 4.6.7).
- `npx tsc --noEmit` — pass.
- `npm test` — **102/102** pass (post-main-merge suite: 77 existing + 25 strategy tests).
- `npm run build` — pass (see commit report for the exact log summary).
- No live inference, network model call, database, deployment, push or Linear update.
