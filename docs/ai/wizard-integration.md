# Wizard AI integration (AMO-2027)

`/wizard` connects the existing `amo-strategy-agent` runtime to the four-stage
planning wizard without changing the confirmed-answer or approval boundaries.

## UI entry points

- `WizardCopilotSurface` mounts
  `CopilotChatConfigurationProvider agentId="amo-strategy-agent"` and a
  controlled `CopilotPopup`. The rail's **AI strategy assistant** card opens it.
- The page shares current step, saved-step numbers, accepted/rejected service
  ids, the durable workspace summary and the visible strategy brief through
  `useAgentContext`.
- The assistant is instructed to use the form tools for draft edits, never to
  approve or accept/reject services, and to treat the wizard as the human
  confirmation surface.

## Native form tools

- `fillBusinessContextForm` (step 1) and `fillDiagnosticsForm` (step 2) are
  registered by their form components. They accept partial form-shaped
  suggestions, validate via Zod and update only the visible draft state.
- Diagnostics budgets use integer minor units in the tool arguments; the wizard
  converts them to its major-unit form fields.
- AI-assisted edits show a visible *"AI-assisted edit — unconfirmed drafts"*
  banner. Saving still runs the existing `validateBusinessContext` /
  `validateDiagnostics` path and `save_wizard_step` with expected revision.

## Recommendations and strategy

- `useWizardDerived` shows workspace recommendations when the workspace profile
  and diagnostics match the saved wizard answers. Otherwise it shows the
  deterministic fallback with a clear source note.
- Step 3 remains explicit accept/reject only. Saved decisions are never
  overwritten by later AI proposals.
- Step 4 uses the workspace draft brief only when its selected ids match the
  saved step 3 decisions. Otherwise the deterministic fallback or the assistant
  generation state is shown.
- After an agent run finishes, the wizard refreshes the workspace through the
  authenticated, owner-scoped Supabase RPC (`get_strategy_workspace`). The
  optional `refreshWizardAiSuggestions` frontend tool does the same explicitly.

## Durable sync

`syncAiWorkspaceStep` runs after a successful step save:

1. read the owner workspace;
2. apply the confirmed step (profile/diagnostics invalidate derived data;
   steps 3/4 write only service ids present in the current approved-catalog
   proposals);
3. write with `expectedRevision`, retrying a concurrent edit, then surfacing
   the conflict.

The AI workspace remains a collaboration draft. `prepare_review` and
`approve_wizard` remain the only review/approval path, and `Launch` remains the
only project-creating action.

## Verification

- `tests/amo-wizard-ai.test.mts` — 13 tests covering workspace schema, AI-first
  derivation, deterministic fallback, invalidation, CAS retry, form-tool
  mapping and static agent/tool mounting.
- Local browser smoke: authenticated `/wizard`, assistant card, popup,
  welcome screen and runtime discovery/connection with no console or network
  errors.
- Full offline suite: `npm test` (197 tests) and production build.
