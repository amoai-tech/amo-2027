# AI inference controls (AMO-2027)

Status: **implemented and locally verified; awaiting the hosted migration and
Preview-only rollout.** Paid model execution stays disabled in Production.

## Discovery, control traffic and metered execution

- `GET /api/copilotkit/info` is authenticated metadata discovery. It does not
  call a model, so it stays **200** for a verified session while paid inference
  is disabled. This removes the browser 503 when the mounted CopilotKit
  provider loads the wizard/dashboard.
- The CopilotKit runtime has a mix of model-calling and control endpoints. Only
  **model-calling routes** consume a paid request reservation:
  `POST /agent/:id/run`, `POST /agent/:id/suggest` and `POST /transcribe`.
  Discovery, `agent/connect` (sent when a chat mounts), `agent/stop`, thread,
  memory and inspector traffic never consume paid quota.
- `paidInferenceGate()` still checks the exact
  `AMO_ENABLE_PAID_INFERENCE=true` flag and the durable per-user request
  reservation before constructing a runtime for a metered request.
- Models are wrapped at the provider boundary. Every actual provider attempt
  (including retries and multiple calls in one agent run) must reserve its own
  per-call budget from `reserve_ai_model_call()` before the request leaves the
  server. A model call without an ambient budget fails closed in a built runtime.
- Anonymous requests receive **401** for discovery and execution.

## Durable request controls

Migration: `supabase/migrations/20261231000004_ai_inference_controls.sql`.

| Object | Purpose |
| --- | --- |
| `public.ai_inference_usage` | Append-only, owner-scoped request reservation ledger. RLS enabled and forced; no direct client grants. |
| `private.ai_inference_limits` | Server-owned singleton limits. Writer helper reads/updates counters; authenticated clients have no table access. |
| `private.reserve_ai_inference()` | SECURITY DEFINER helper owned by `amo_app_writer` (NOLOGIN/NOBYPASSRLS). Serializes a user's requests, derives the owner from the verified JWT claim, and checks minute/daily request and estimated-cost limits. |
| `public.reserve_ai_inference()` | SECURITY INVOKER wrapper granted only to `authenticated`. |

Request limits (adjustable only by a DB owner):

| Limit | Default |
| --- | --- |
| Requests per minute per user | 5 |
| Requests per day per user | 50 |
| Estimated request spend per day per user | $5.00 (`5,000,000` micro-USD) |
| Reserved estimated cost per request | $0.25 (`250,000` micro-USD) |

The minute `Retry-After` is computed from the oldest row in the sliding window.
The request reservation is a per-request guard; actual provider spending is
tracked separately per model call.

## Durable per-model-call budget

Migration: `supabase/migrations/20261231000005_ai_model_call_budget.sql`.

| Object | Purpose |
| --- | --- |
| `public.ai_model_call_usage` | One row per provider attempt: model, prompt size, pre-authorized maximum, actual tokens/cost, settlement time. RLS forced; no direct client grants; writer SELECT/INSERT/UPDATE policies are owner-scoped. |
| `private.ai_inference_limits` extensions | `global_cost_limit_microusd`, `reserved_cost_microusd_per_model_call`, `max_model_calls`, `max_prompt_chars`, `max_output_tokens`, Gemini Helium rates, global used/call counters, `budget_enabled`. |
| `private.reserve_ai_model_call(model, prompt_chars)` | Global-locked atomic reservation against the shared total budget and per-user daily budget. |
| `private.settle_ai_model_call(call_id, input_tokens, output_tokens)` | Records actual provider usage and adjusts the global counter from reservation to actual cost. |

Seeded Preview/test values:

| Limit | Default |
| --- | --- |
| Total global provider budget | $5.00 (`5,000,000` micro-USD) |
| Reserved maximum per provider attempt | $0.15 (`150,000` micro-USD) |
| Total provider call cap | 100 attempts |
| Prompt + tools character cap | 100,000 |
| Provider output token cap | 2,048 |
| Input price (Gemini Helium standard) | $1.50 per 1M tokens (`1,500,000` micro-USD) |
| Output price (Gemini Helium standard) | $7.50 per 1M tokens (`7,500,000` micro-USD) |

The per-call reservation is deliberately larger than the capped worst case. At
2 characters/token, 100,000 prompt characters cost at most about $0.075 and
2,048 output tokens cost about $0.0154, for a maximum of about $0.0904 before
safety margin. A call is not sent unless the global counter plus the reservation
fits inside $5. The route installs a Supabase-backed `ModelBudget` in
`AsyncLocalStorage`; `withModelCallBudget()` wraps every provider model created
by `createLanguageModel()`, so the default and strategy agents are both covered.
Retries and multi-step tool loops each go through the wrapper and reserve again.
On a normal finish, the reservation is replaced by the provider-reported cost;
if the stream is cancelled or never finishes, the full reservation remains in
force and cannot be reused.

Gemini Helium pricing source: [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing)
($1.50 input / $7.50 output per 1M tokens).

## Response behavior

- Inference disabled: `503` `Paid AI inference is disabled in this environment`.
- Controls/migration unavailable or malformed: `503` `AI inference controls are unavailable`.
- Minute/daily request/spend denied: `429` with `Retry-After` and a stable
  `code` (`rate_limit`, `daily_request_limit`, `daily_cost_limit`).
- Per-call budget denied (including the global $5 envelope): the model wrapper
  throws a safe `AiModelBudgetError`; no provider call is made.
- Discovery (`GET /api/copilotkit/info`) remains `200` when inference is off and
  carries `cache-control: no-store`.

## Retention

The ledgers are append-only during the bounded Preview run so the evidence is
auditable. Before any wider rollout, prune completed rows with the authenticated
service-role/DB owner (never a client):

```sql
delete from public.ai_model_call_usage
where created_at < now() - interval '30 days';
delete from public.ai_inference_usage
where created_at < now() - interval '30 days';
```

Schedule that through the Supabase dashboard/cron or a scheduled job; no client
role has DELETE on either table. For the current Preview test, retain the rows
until the spend report is reviewed, then prune explicitly.

## Bounded Preview rollout (requires approval)

1. Obtain approval for the Preview-only inference test and the spend limits.
2. Apply the additive migrations to the hosted database using the supported
   Supabase migration path; verify migration history and the new tables/RPCs/grants.
3. Confirm the flag is set to `true` **in Preview only**. Production must stay
   disabled. Confirm Preview-only Google credentials and
   `COPILOTKIT_AGENT_MODEL=gemini-helium` (or `google:gemini-helium`).
4. Remove/neutralise any older Preview deployment that predates the per-call
   budget before the shared database enables the RPCs.
5. Run bounded tests for text, tool calls, structured output, AG-UI streaming,
   cancellation, provider failure and AI-powered wizard flows within the shared
   $5 envelope.
6. Observe both ledgers and provider usage; keep production disabled.

Current sensitive Vercel variables are not readable through the CLI. Do not
deploy a new Production revision with paid inference approved until separately
authorised.

## Verification

- `supabase/tests/ai_inference_controls_test.sql` (30 assertions) covers request
  ownership, RLS/grants, identity, minute/daily/spend denials, per-user isolation,
  sliding Retry-After and missing configuration.
- `supabase/tests/ai_model_call_budget_test.sql` (41 assertions) covers per-call
  ownership, grants, defaults, global/per-user/call caps, prompt cap, settlement,
  overage and cross-owner isolation.
- `supabase/tests/strategy_workspaces_test.sql` (36 assertions) covers durable
  workspace ownership, compare-and-set revisioning, persistence and isolation.
- `tests/ai-model-budget.test.mts`, `tests/copilotkit-runtime-gate.test.mts`,
  `tests/copilotkit-security.test.mts` and `tests/mastra-compatibility.test.mts`
  cover discovery/metering, 503/429 responses, ambient budget, wrapper behavior
  and Mastra agent execution.
