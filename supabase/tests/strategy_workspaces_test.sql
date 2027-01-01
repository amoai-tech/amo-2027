-- AMO-2027 — durable strategy workspace draft: ownership, RLS/grants,
-- identity, compare-and-set revisioning, persistence, stale-write conflicts and
-- two-owner isolation. Runs as postgres; every write and config change is
-- rolled back.
BEGIN;
SELECT plan(36);

DELETE FROM public.strategy_workspaces
 WHERE owner_id IN ('a0000000-0000-4000-8000-000000000001',
                    'b0000000-0000-4000-8000-000000000002');

-- --- schema, ownership and grants -----------------------------------------
SELECT ok(
  (SELECT relrowsecurity FROM pg_class
    WHERE oid = 'public.strategy_workspaces'::regclass),
  'strategy_workspaces has RLS enabled'
);
SELECT ok(
  (SELECT relforcerowsecurity FROM pg_class
    WHERE oid = 'public.strategy_workspaces'::regclass),
  'strategy_workspaces has RLS forced'
);
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.strategy_workspaces', 'SELECT'),
  'authenticated cannot read the workspace table directly'
);
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.strategy_workspaces', 'INSERT'),
  'authenticated cannot insert the workspace table directly'
);
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.strategy_workspaces', 'UPDATE'),
  'authenticated cannot update the workspace table directly'
);
SELECT ok(
  NOT has_table_privilege('anon', 'public.strategy_workspaces', 'SELECT'),
  'anon cannot read the workspace table'
);
SELECT ok(
  NOT has_table_privilege('service_role', 'public.strategy_workspaces', 'SELECT'),
  'service_role has no direct workspace grant'
);
SELECT ok(
  has_table_privilege('amo_app_writer', 'public.strategy_workspaces', 'SELECT')
  AND has_table_privilege('amo_app_writer', 'public.strategy_workspaces', 'INSERT')
  AND has_table_privilege('amo_app_writer', 'public.strategy_workspaces', 'UPDATE'),
  'the writer helper can select, insert and update the workspace'
);
SELECT ok(
  NOT has_table_privilege('amo_app_writer', 'public.strategy_workspaces', 'DELETE'),
  'the writer helper has no workspace DELETE grant'
);
SELECT is(
  (SELECT pg_get_userbyid(p.proowner)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private' AND p.proname = 'get_strategy_workspace'),
  'amo_app_writer',
  'private.get_strategy_workspace is owned by the NOLOGIN/NOBYPASSRLS writer'
);
SELECT is(
  (SELECT pg_get_userbyid(p.proowner)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private' AND p.proname = 'save_strategy_workspace'),
  'amo_app_writer',
  'private.save_strategy_workspace is owned by the NOLOGIN/NOBYPASSRLS writer'
);
SELECT ok(
  (SELECT p.prosecdef
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private' AND p.proname = 'get_strategy_workspace'),
  'private.get_strategy_workspace is SECURITY DEFINER'
);
SELECT ok(
  (SELECT p.prosecdef
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private' AND p.proname = 'save_strategy_workspace'),
  'private.save_strategy_workspace is SECURITY DEFINER'
);
SELECT ok(
  has_function_privilege('authenticated', 'public.get_strategy_workspace()', 'EXECUTE'),
  'authenticated can call the workspace read wrapper'
);
SELECT ok(
  has_function_privilege('authenticated', 'public.save_strategy_workspace(jsonb, bigint)', 'EXECUTE'),
  'authenticated can call the workspace save wrapper'
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.get_strategy_workspace()', 'EXECUTE'),
  'anon cannot call get_strategy_workspace'
);
SELECT ok(
  NOT has_function_privilege('service_role', 'public.get_strategy_workspace()', 'EXECUTE'),
  'service_role cannot call get_strategy_workspace'
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.save_strategy_workspace(jsonb, bigint)', 'EXECUTE'),
  'anon cannot call save_strategy_workspace'
);
SELECT ok(
  NOT has_function_privilege('service_role', 'public.save_strategy_workspace(jsonb, bigint)', 'EXECUTE'),
  'service_role cannot call save_strategy_workspace'
);

-- --- missing identity and direct-DML denial --------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{}';
SET LOCAL request.jwt.claim.sub = '';
SELECT throws_ok('SELECT public.get_strategy_workspace()', 'AMO01', NULL,
  'get_strategy_workspace rejects a missing owner claim');
SELECT throws_ok(
  $$ SELECT public.save_strategy_workspace('{}'::jsonb, 0) $$,
  'AMO01', NULL, 'save_strategy_workspace rejects a missing owner claim'
);

SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
SELECT throws_ok('SELECT count(*) FROM public.strategy_workspaces', '42501', NULL,
  'authenticated cannot SELECT the workspace table');
SELECT throws_ok(
  $$ INSERT INTO public.strategy_workspaces (owner_id, state)
     VALUES ('a0000000-0000-4000-8000-000000000001', '{}'::jsonb) $$,
  '42501', NULL, 'authenticated cannot INSERT the workspace table'
);
SELECT throws_ok(
  $$ UPDATE public.strategy_workspaces SET state = '{}'::jsonb $$,
  '42501', NULL, 'authenticated cannot UPDATE the workspace table'
);

-- --- A: first save, readback, compare-and-set, stale conflict --------------
SELECT is(
  (public.get_strategy_workspace() -> 'workspace')::text,
  'null',
  'A has no workspace before its first save'
);

SELECT set_config(
  'amo.test.workspace_a1',
  public.save_strategy_workspace('{"marker":"a1"}'::jsonb, 0)::text,
  true
);
SELECT is(
  (current_setting('amo.test.workspace_a1')::jsonb ->> 'ok')::boolean,
  true,
  'A can create its workspace at expected revision 0'
);
SELECT is(
  (current_setting('amo.test.workspace_a1')::jsonb -> 'workspace' ->> 'revision')::bigint,
  1::bigint,
  'the first save advances the workspace revision to 1'
);
SELECT is(
  public.get_strategy_workspace() -> 'workspace' -> 'state' ->> 'marker',
  'a1',
  'A can read back the saved workspace state'
);

SELECT is(
  (public.save_strategy_workspace(
    '{"revision":999,"marker":"a2"}'::jsonb,
    1
  ) -> 'workspace' ->> 'revision')::bigint,
  2::bigint,
  'the next save advances the revision to 2 and stores the server revision'
);

SELECT is(
  public.save_strategy_workspace('{"marker":"stale"}'::jsonb, 1) ->> 'reason',
  'conflict',
  'a stale expected revision is rejected as a compare-and-set conflict'
);

-- --- B: isolation and its own first save -----------------------------------
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'b0000000-0000-4000-8000-000000000002';
SELECT is(
  (public.get_strategy_workspace() -> 'workspace')::text,
  'null',
  'B cannot see A''s workspace'
);
SELECT is(
  (public.save_strategy_workspace('{"marker":"b1"}'::jsonb, 0) ->> 'ok')::boolean,
  true,
  'B can create its own workspace at expected revision 0'
);

SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
SELECT is(
  public.get_strategy_workspace() -> 'workspace' -> 'state' ->> 'marker',
  'a2',
  'A''s workspace is unchanged by B''s save'
);

SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'b0000000-0000-4000-8000-000000000002';
SELECT is(
  public.save_strategy_workspace('{"marker":"b-stale"}'::jsonb, 0) ->> 'reason',
  'conflict',
  'B cannot overwrite its own newer workspace with an old revision'
);

-- --- validation of malformed RPC inputs ------------------------------------
SELECT is(
  public.save_strategy_workspace('[]'::jsonb, 1) ->> 'reason',
  'invalid_state',
  'a non-object workspace state is rejected'
);
SELECT is(
  public.save_strategy_workspace('{}'::jsonb, -1) ->> 'reason',
  'invalid_revision',
  'a negative expected revision is rejected'
);
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
