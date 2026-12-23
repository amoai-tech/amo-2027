-- AMO-37 — local-only synthetic seed.
--
-- SAFETY:
--   * Runs only on the disposable local stack via `supabase db reset` (enabled in
--     supabase/config.jsonc -> db.seed). NEVER use `--include-seed` against
--     preview, staging or production, and never put real customer data here.
--   * No PII, no credentials, no secrets. Emails use the reserved `.invalid`
--     TLD. Display names are synthetic. `raw_user_meta_data` is NOT an
--     authorization input; never derive ownership or permissions from it.
--
-- WHAT IS SEEDED (and why only this):
--   * Two deterministic placeholder `auth.users` rows (A and B) so local DB
--     tests and future fixtures can reference stable owner UUIDs:
--         A = a0000000-0000-4000-8000-000000000001
--         B = b0000000-0000-4000-8000-000000000002
--     They have NO password (`encrypted_password` is NULL) and NO
--     `auth.identities` row, so they cannot sign in and are not usable as
--     browser sessions. Login-capable synthetic users are created separately
--     (GoTrue admin API / sign-up + Mailpit) by AMO-38 and its tests; do not
--     turn these placeholders into accounts by committing credentials.
--   * No application rows: AMO-39 owns the five core tables and AMO-77 owns
--     deterministic demo fixtures. pgTAP tests should create transaction-local
--     fixtures rather than depending on seed rows.
--   * Idempotent: re-running the seed on an already seeded database is a no-op.

begin;

insert into auth.users (
  id,
  instance_id,
  aud,
  role,
  email,
  email_confirmed_at,
  confirmation_token,
  recovery_token,
  email_change_token_new,
  email_change,
  email_change_token_current,
  phone_change,
  phone_change_token,
  reauthentication_token,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
values
  (
    'a0000000-0000-4000-8000-000000000001'::uuid,
    '00000000-0000-0000-0000-000000000000'::uuid,
    'authenticated',
    'authenticated',
    'seed-user-a@example.invalid',
    '2026-12-22T00:00:00Z'::timestamptz,
    '', '', '', '', '', '', '', '',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"display_name":"Seed User A"}'::jsonb,
    '2026-12-22T00:00:00Z'::timestamptz,
    '2026-12-22T00:00:00Z'::timestamptz
  ),
  (
    'b0000000-0000-4000-8000-000000000002'::uuid,
    '00000000-0000-0000-0000-000000000000'::uuid,
    'authenticated',
    'authenticated',
    'seed-user-b@example.invalid',
    '2026-12-22T00:00:00Z'::timestamptz,
    '', '', '', '', '', '', '', '',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"display_name":"Seed User B"}'::jsonb,
    '2026-12-22T00:00:00Z'::timestamptz,
    '2026-12-22T00:00:00Z'::timestamptz
  )
on conflict do nothing;

commit;
