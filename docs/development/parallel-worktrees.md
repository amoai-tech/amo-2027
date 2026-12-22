# AMO 2027 — Parallel worktrees and integration rules

Created 2026-12-22. One owner per lane; one manifest owner; one migration owner; one CI owner.

## Worktrees

All AMO 2027 worktrees live under `/home/sk/amo-wt/`; see `/home/sk/amo-wt/AMO-2027-WORKTREES.md` for the live inventory.

| Lane | Worktree | Branch | Scope |
| --- | --- | --- | --- |
| QA/CI | `amo-2027-ci` | `chore/amo-2027-ci` | `.github/workflows/**`, `scripts/audit-delta.mjs`, `scripts/start-standalone.mjs`, tests/Playwright harness |
| Contracts | `amo-2027-contracts` | `feat/amo-2027-contracts` | `src/lib/contracts/**` |
| Data | `amo-2027-supabase` | `feat/amo-2027-supabase` | `supabase/**`, migrations, seed, DB docs |
| Auth | `amo-2027-auth` | `feat/amo-2027-auth` | `src/lib/supabase/**`, `src/lib/auth/**`, `src/proxy.ts`, `src/app/auth/**` |
| UI | `amo-2027-wizard` | `feat/amo-2027-wizard` | components, `/wizard`, `/app/dashboard`, root page |
| Runtime | `amo-2027-runtime` | `feat/amo-2027-runtime` | CopilotKit route/agent, `package.json`/lock, CI/guard on PR #4 |
| Mastra | `amo-2027-mastra` | `feat/amo-2027-mastra` | AMO-35 preflight (`635d477`), compatibility tests/PR |

## Rules

1. `package.json` / `package-lock.json`: runtime owner until AMO-35 merges; then dependency PRs are small and reviewed by runtime owner.
2. `supabase/migrations/**`: data owner only. Additive, replayable; never `--remote` reset.
3. `.github/workflows/**`: QA/CI owner; runtime owner reviews build/test changes.
4. `src/app/api/copilotkit/**`, `src/agent.ts`, `src/mastra/**`: runtime/AI owner; coordinate with data owner for `requireUser`.
5. `src/app/**` pages: UI owner; data owner owns Server Actions/data helpers. Agree file ownership before editing.
6. Preserve `/home/sk/amo`, `/home/sk/amo-2027-audit-*`, `/home/sk/amo-2027-mastra-preflight`, and old `/home/sk/amo-wt/amo-*` worktrees.
7. No production deployment, remote DB change, paid inference or destructive migration without explicit approval at the gate.
8. Every PR records exact SHA, commands/results, environment, date, screenshots/URLs, limitations and rollback.

## Merge order

CI/guard (PR #4) → AMO-35 (Mastra/Zod) → contracts + local DB → auth/RLS/drafts/approval → secure runtime/vertical slice → research/full wizard/dashboard → Preview certification → production approval.
