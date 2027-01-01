# Supabase — AMO 2027 local database

This directory holds the local Supabase configuration and versioned migrations
for AMO 2027. Read **[`docs/development/database.md`](../docs/development/database.md)**
before running anything: it documents the security baseline, replay evidence,
local workflow and the remote-project safety rules.

Quick start (local disposable stack only; Supabase CLI 3.7.0, Docker running):

```bash
supabase start
supabase db reset     # migrations + seed; replay twice to prove idempotency
supabase migration list
supabase test db      # 12 files / 552 assertions (baseline + AMO-39 + AMO-40/41 + AI controls/budget/workspace)
npm run db:types      # regenerate src/lib/supabase/database.types.ts
supabase stop
```

AMO-39 core schema, RLS, grants and the writer handoff are documented in
[`docs/development/data-model.md`](../docs/development/data-model.md).

- `supabase/config.jsonc` is the CLI 3.7.0 config (JSONC). Do not run
  `supabase init --force` here; it replaces the config.
- Do **not** link, push, reset or migrate any remote project from this
  baseline. The user-provided `ebcizvddyjdemefvfbit.supabase.co` project is
  legacy and must not be touched.
- Never paste `supabase status` output (local keys/secrets) into tickets, logs
  or evidence. `supabase/.temp/`, `supabase/.branches/` and local signing keys
  are git-ignored; never commit secrets or real customer data.
- `supabase/seed.sql` is synthetic, local-only and disabled for remote use.
  Never pass `--include-seed` on preview/staging/production.

Local endpoints: API `http://127.0.0.1:54321`, DB `127.0.0.1:54322`, Studio
`http://127.0.0.1:54323`, Mailpit `http://127.0.0.1:54324`.
