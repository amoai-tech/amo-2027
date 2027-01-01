# Durable Strategy Agent workspace (AMO-2027)

The Strategy Agent needs owner-scoped state that survives requests without
writing directly into the customer's confirmed wizard answers. Migration
`supabase/migrations/20261231000006_strategy_workspaces.sql` adds:

| Object | Purpose |
| --- | --- |
| `public.strategy_workspaces` | One row per owner: `revision`, `state jsonb`, `updated_at`. RLS enabled and forced; no direct client grants. |
| `private.get_strategy_workspace()` | Writer-owned SECURITY DEFINER helper; derives the owner from the verified JWT claim and returns `{ workspace: null | { revision, state } }`. |
| `private.save_strategy_workspace(p_state, p_expected_revision)` | Writer-owned SECURITY DEFINER helper; serializes per owner with a transaction advisory lock and compare-and-set on `revision`. Returns `{ ok: false, reason: "conflict" }` on a stale write. |
| `public.get_strategy_workspace()` / `public.save_strategy_workspace()` | SECURITY INVOKER wrappers granted only to `authenticated`. |

The state is the existing `StrategyWorkspaceState` contract: profile,
diagnostics, undecided recommendation proposals, explicitly selected service
ids and the draft brief. The database stores the server revision inside the
JSON, so the row revision and state revision always agree. The app validates the
full state with Zod (`strategyWorkspaceStateSchema`) before every save and after
every read.

## Store injection

- `createSupabaseStrategyWorkspaceStore(supabase, session.user.id)` implements
  the existing Promise-based `StrategyWorkspaceStore` interface.
- The CopilotKit route creates it with the verified session's Supabase client
  and attaches it to the Mastra `RequestContext` for metered runtime requests.
- Every `get`/`set` asserts the caller's `userId` equals the verified session id;
  the RPCs derive the real owner from the JWT, so no owner id is accepted from
  the model, client payload, AG-UI context or a tool argument.
- A stale write becomes `StrategyWorkspaceConflictError`, which the tools expose
  as the safe `STALE_WORKSPACE` error. Two concurrent agent runs therefore cannot
  silently overwrite each other.
- In development/test the in-memory store remains the fallback when no store is
  injected. Outside those environments a missing store fails closed with
  `INTERNAL`.

## Relationship to the wizard

`strategy_workspaces` is the **collaboration draft**, not the approval record.
The wizard's `wizard_sessions`/`wizard_answers`, `prepare_review` and
`approve_wizard` remain the confirmed customer answers and approval source of
truth. The `/wizard` page now mounts the strategy agent with native CopilotKit
shared state and frontend form tools. AI suggestions are read from this
workspace and shown as reviewable suggestions; confirmed edits still go through
`save_wizard_step`, and Launch still calls `approve_wizard`. This keeps AI
proposals separate from human decisions.

- **Business Context/Diagnostics:** `useAgentContext` exposes the current unsaved
  form values; `useFrontendTool` registers `fillBusinessContextForm` and
  `fillDiagnosticsForm`. These tools only update drafts in the visible form.
  The user reviews and saves through the existing revision-checked wizard RPCs.
- **Sync on save:** after `save_wizard_step` succeeds, the wizard aligns the
  workspace through the same compare-and-set seam. Saving profile or diagnostics
  resets stale derived recommendations/selection/brief; saving selections or a
  brief only writes service ids that are present in the workspace's current
  approved-catalog proposals. A concurrent write is retried, then surfaced.
- **Recommendations/brief:** when the workspace profile/diagnostics match the
  saved wizard answers, fresh workspace proposals replace the deterministic
  wizard proposals. The local deterministic generator remains the clearly
  labelled fallback. A draft brief is shown only when its selected service ids
  match the saved step 3 decisions.
- **Human approval:** the assistant has no approval tool. The only
  project-creating action remains the wizard's explicit Launch boundary.

Implementation: `src/lib/amo-wizard/ai-workspace-sync.ts`,
`src/lib/amo-wizard/ai-derived.ts`, `src/components/amo-wizard/wizard-copilot.tsx`
and the step-level frontend tools.

## Verification

`supabase/tests/strategy_workspaces_test.sql` (36 assertions) covers:

- table/RLS/grant boundaries, function ownership and SECURITY DEFINER;
- missing identity, anonymous/service denial and direct-DML denial;
- first-save revision, readback, monotonic revision and stale-write conflicts;
- server-owned revision inside the JSON;
- two-owner isolation and malformed input rejection.

Wizard integration is covered by `tests/amo-wizard-ai.test.mts` (13 tests:
workspace schema, AI-first proposals/brief freshness, deterministic fallback,
step sync/invalidation, CAS retry, form-tool mapping and static chat/tool
mounting) plus a local browser smoke of `/wizard` (assistant card, popup,
welcome screen, discovery/connection without console errors).

Session recovery and concurrent writes are also exercised through the
`StrategyWorkspaceStore` and the local database suite; the route's live
two-customer isolation test is part of the Preview certification.
