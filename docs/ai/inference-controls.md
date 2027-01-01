# AI inference controls (AMO-2027)

Status: **implemented in the feature branch; not applied to the hosted
database and not enabled in Preview/Production.** Paid model execution remains
disabled by default.

## Discovery vs execution

- `GET /api/copilotkit/info` is authenticated metadata discovery. It does not
  call a model, so it stays **200** for a verified session while paid inference
  is disabled. This removes the browser 503 when the mounted CopilotKit
  provider loads the wizard/dashboard.
- Every other CopilotKit request (runs/connections) stays behind the
  paid-inference gate. `paidInferenceGate()` checks the exact
  `AMO_ENABLE_PAID_INFERENCE=true` flag and then requires a durable reservation
  from Supabase before any runtime/agent/model object is constructed.
- Anonymous requests still receive **401** for both discovery and execution.

## Durable controls

Migration: `supabase/migrations/20261231000004_ai_inference_controls.sql`.

| Object | Purpose |
| --- | --- |
| `public.ai_inference_usage` | Append-only, owner-scoped reservation ledger. RLS enabled and forced; no direct client grants. |
| `private.ai_inference_limits` | Server-owned singleton limits. Only the writer helper can read; authenticated clients have no table access. |
| `private.reserve_ai_inference()` | SECURITY DEFINER helper owned by `amo_app_writer` (NOLOGIN/NOBYPASSRLS). Serializes a user's reservations with a transaction advisory lock, derives the owner from the verified JWT claim, and checks minute/daily request and estimated-cost limits. |
| `public.reserve_ai_inference()` | SECURITY INVOKER wrapper granted only to `authenticated`. |

Seeded limits (adjustable only by a DB owner):

| Limit | Default |
| --- | --- |
| Requests per minute per user | 5 |
| Requests per day per user | 50 |
| Estimated spend per day per user | $5.00 (`5,000,000` micro-USD) |
| Reserved estimated cost per request | $0.25 (`250,000` micro-USD) |

The cost value is a **conservative pre-flight reservation**, not a provider
invoice. It bounds the number of requests a user can start under the configured
budget. Recalibrate it against actual Gemini usage before any wider rollout.

## Response behavior

- Inference disabled: `503` `Paid AI inference is disabled in this environment`.
- Controls/migration unavailable or malformed: `503` `AI inference controls are unavailable`.
- Minute/daily request/spend denied: `429` with `Retry-After` and a stable
  `code` (`rate_limit`, `daily_request_limit`, `daily_cost_limit`).
- Discovery (`GET /api/copilotkit/info`) remains `200` when inference is off.

## Bounded Preview rollout (requires approval)

1. Obtain approval for the Preview-only inference test and the spend limits.
2. Apply the additive migration to the hosted database using the supported
   Supabase CLI; verify migration history and the new table/RPC/grants.
3. Confirm the flag is set to `true` **in Preview only**. Production must stay
   disabled. Confirm a Preview-only Google API key and
   `COPILOTKIT_AGENT_MODEL=google:gemini-helium` are configured without
   exposing values.
4. Run bounded tests for discovery, tool calls, structured output, AG-UI
   streaming, Diagnostics, Recommendations and Strategy Brief.
5. Observe the usage ledger and provider usage; keep the flag off in Production.

The current Preview/Production Vercel environment may contain a sensitive
`AMO_ENABLE_PAID_INFERENCE` and `COPILOTKIT_AGENT_MODEL` assigned by an operator;
values are not readable through the CLI. Without the migration/RPC, the new
code still fails closed for execution. Do not deploy a new Production revision
with the flag enabled until separately approved.

## Verification

- `supabase/tests/ai_inference_controls_test.sql` covers ownership, RLS/grants,
  identity, minute/daily/spend denials, per-user isolation and fail-closed
  missing configuration.
- `tests/copilotkit-runtime-gate.test.mts` covers discovery detection, exact
  flag semantics, durable reservation parsing, 503/429 responses and fail-closed
  RPC handling.
- `tests/mastra-compatibility.test.mts` covers offline Gemini Helium model
  construction.
