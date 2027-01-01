-- AMO-2027 — hard per-model-call budget: ownership, server-only grants,
-- identity binding, model pricing, global and per-user caps, settlement,
-- overage, idempotency and cross-owner isolation. Runs as postgres; every
-- fixture, config change and reservation is rolled back.
BEGIN;
SELECT plan(56);

DELETE FROM public.ai_model_call_usage;

-- --- schema, ownership and grants -----------------------------------------
SELECT ok(
  (SELECT relrowsecurity FROM pg_class
    WHERE oid = 'public.ai_model_call_usage'::regclass),
  'ai_model_call_usage has RLS enabled'
);
SELECT ok(
  (SELECT relforcerowsecurity FROM pg_class
    WHERE oid = 'public.ai_model_call_usage'::regclass),
  'ai_model_call_usage has RLS forced'
);
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.ai_model_call_usage', 'SELECT'),
  'authenticated cannot read the call ledger directly'
);
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.ai_model_call_usage', 'INSERT'),
  'authenticated cannot write the call ledger directly'
);
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.ai_model_call_usage', 'UPDATE'),
  'authenticated cannot update the call ledger directly'
);
SELECT ok(
  NOT has_table_privilege('anon', 'public.ai_model_call_usage', 'SELECT'),
  'anon cannot read the call ledger'
);
SELECT ok(
  NOT has_table_privilege('service_role', 'public.ai_model_call_usage', 'SELECT'),
  'service_role has no direct call-ledger grant'
);
SELECT ok(
  has_table_privilege('amo_app_writer', 'public.ai_model_call_usage', 'SELECT')
  AND has_table_privilege('amo_app_writer', 'public.ai_model_call_usage', 'INSERT')
  AND has_table_privilege('amo_app_writer', 'public.ai_model_call_usage', 'UPDATE'),
  'the writer helper can select, insert and update call rows'
);
SELECT ok(
  NOT has_table_privilege('amo_app_writer', 'public.ai_model_call_usage', 'DELETE'),
  'the writer helper has no call-ledger DELETE grant'
);
SELECT ok(
  has_table_privilege('amo_app_writer', 'private.ai_inference_limits', 'UPDATE'),
  'the writer helper may maintain the private global budget counters'
);
SELECT is(
  (SELECT pg_get_userbyid(p.proowner)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private' AND p.proname = 'reserve_ai_model_call'),
  'amo_app_writer',
  'private.reserve_ai_model_call is owned by the NOLOGIN/NOBYPASSRLS writer'
);
SELECT is(
  (SELECT pg_get_userbyid(p.proowner)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private' AND p.proname = 'settle_ai_model_call'),
  'amo_app_writer',
  'private.settle_ai_model_call is owned by the NOLOGIN/NOBYPASSRLS writer'
);
SELECT ok(
  (SELECT p.prosecdef
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private' AND p.proname = 'reserve_ai_model_call'),
  'private.reserve_ai_model_call is SECURITY DEFINER'
);
SELECT ok(
  (SELECT p.prosecdef
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private' AND p.proname = 'settle_ai_model_call'),
  'private.settle_ai_model_call is SECURITY DEFINER'
);
SELECT ok(
  (SELECT p.prosecdef
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'reserve_ai_model_call'
      AND p.pronargs = 3),
  'public.reserve_ai_model_call is the server-only SECURITY DEFINER wrapper'
);
SELECT ok(
  (SELECT p.prosecdef
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'settle_ai_model_call'
      AND p.pronargs = 4),
  'public.settle_ai_model_call is the server-only SECURITY DEFINER wrapper'
);
SELECT is(
  (SELECT pg_get_userbyid(p.proowner)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'reserve_ai_model_call'),
  'amo_app_writer',
  'public.reserve_ai_model_call is owned by the writer so service_role needs no private schema access'
);
SELECT is(
  (SELECT pg_get_userbyid(p.proowner)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'settle_ai_model_call'),
  'amo_app_writer',
  'public.settle_ai_model_call is owned by the writer so service_role needs no private schema access'
);
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.reserve_ai_model_call(uuid, text, integer)', 'EXECUTE'),
  'authenticated cannot call reserve_ai_model_call'
);
SELECT ok(
  has_function_privilege('service_role', 'public.reserve_ai_model_call(uuid, text, integer)', 'EXECUTE'),
  'service_role can call the public reserve wrapper'
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.reserve_ai_model_call(uuid, text, integer)', 'EXECUTE'),
  'anon cannot call reserve_ai_model_call'
);
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.settle_ai_model_call(uuid, bigint, bigint, bigint)', 'EXECUTE'),
  'authenticated cannot call settle_ai_model_call'
);
SELECT ok(
  has_function_privilege('service_role', 'public.settle_ai_model_call(uuid, bigint, bigint, bigint)', 'EXECUTE'),
  'service_role can call the public settle wrapper'
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.settle_ai_model_call(uuid, bigint, bigint, bigint)', 'EXECUTE'),
  'anon cannot call settle_ai_model_call'
);
SELECT ok(
  NOT has_function_privilege('service_role', 'private.reserve_ai_model_call(uuid, text, integer)', 'EXECUTE'),
  'service_role cannot call the private reserve helper directly'
);
SELECT ok(
  NOT has_function_privilege('service_role', 'private.settle_ai_model_call(uuid, bigint, bigint, bigint)', 'EXECUTE'),
  'service_role cannot call the private settle helper directly'
);
SELECT ok(
  NOT has_schema_privilege('service_role', 'private', 'USAGE'),
  'service_role needs no private schema usage for the writer-owned wrappers'
);
SELECT ok(
  NOT has_schema_privilege('amo_app_writer', 'private', 'CREATE')
  AND NOT has_schema_privilege('amo_app_writer', 'public', 'CREATE'),
  'writer schema CREATE privileges are back to the baseline after the migration'
);
SELECT ok(
  to_regprocedure('public.reserve_ai_model_call(text, integer)') IS NULL,
  'the old client-callable reserve signature is gone'
);
SELECT ok(
  to_regprocedure('public.settle_ai_model_call(bigint, bigint, bigint)') IS NULL,
  'the old client-callable settle signature is gone'
);

-- --- migration defaults ----------------------------------------------------
SELECT is(
  (SELECT count(*)::int FROM private.ai_inference_limits
    WHERE id = 1
      AND global_cost_limit_microusd = 5000000
      AND reserved_cost_microusd_per_model_call = 150000
      AND max_model_calls = 100
      AND max_prompt_chars = 100000
      AND max_output_limit = 2048
      AND budget_enabled),
  1,
  '0005 defaults remain: approved $5 envelope, caps and legacy single rates'
);
SELECT is(
  (SELECT model_rates -> 'google:gemini-helium'
     FROM private.ai_inference_limits WHERE id = 1),
  '{"input_cost_microusd_per_million_tokens":1500000,"output_cost_microusd_per_million_tokens":7500000,"reserved_cost_microusd_per_call":150000}'::jsonb,
  '0007 seeds per-model Gemini Helium rates and the per-call reservation'
);

-- --- server-only wrapper identity and invalid calls ------------------------
SET LOCAL ROLE service_role;
SELECT is(
  public.reserve_ai_model_call(NULL, 'google:gemini-helium', 10) ->> 'reason',
  'invalid_request',
  'the server-only reserve wrapper rejects a missing owner'
);
SELECT is(
  public.settle_ai_model_call(NULL, 1, 1, 1) ->> 'reason',
  'invalid_request',
  'the server-only settle wrapper rejects a missing owner'
);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$ SELECT public.reserve_ai_model_call('a0000000-0000-4000-8000-000000000001', 'google:gemini-helium', 10) $$,
  '42501', NULL, 'authenticated cannot call the hardened reserve RPC'
);
SELECT throws_ok(
  $$ SELECT public.settle_ai_model_call('a0000000-0000-4000-8000-000000000001', 1, 1, 1) $$,
  '42501', NULL, 'authenticated cannot call the hardened settle RPC'
);
SELECT throws_ok('SELECT count(*) FROM public.ai_model_call_usage', '42501', NULL,
  'authenticated cannot SELECT the call ledger');
SELECT throws_ok(
  $$ INSERT INTO public.ai_model_call_usage
     (owner_id, model, prompt_chars, reserved_cost_microusd)
     VALUES ('a0000000-0000-4000-8000-000000000001', 'x', 1, 1) $$,
  '42501', NULL, 'authenticated cannot INSERT the call ledger'
);
SELECT throws_ok(
  $$ UPDATE public.ai_model_call_usage SET reserved_cost_microusd = 999999 $$,
  '42501', NULL, 'authenticated cannot UPDATE the call ledger'
);
RESET ROLE;

-- --- test budget profile ---------------------------------------------------
UPDATE private.ai_inference_limits
   SET global_cost_limit_microusd = 10000,
       reserved_cost_microusd_per_model_call = 5000,
       model_rates = '{"google:gemini-helium":{"input_cost_microusd_per_million_tokens":1000000,"output_cost_microusd_per_million_tokens":1000000,"reserved_cost_microusd_per_call":5000}}'::jsonb,
       max_model_calls = 3,
       max_prompt_chars = 1000,
       max_output_limit = 256,
       daily_cost_limit_microusd = 20000,
       global_used_microusd = 0,
       global_call_count = 0,
       budget_enabled = true
 WHERE id = 1;

-- --- model pricing ---------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT is(
  public.reserve_ai_model_call(
    'a0000000-0000-4000-8000-000000000001',
    'openai:gpt-6-luna',
    100
  ) ->> 'reason',
  'model_not_priced',
  'a model without configured rates is rejected instead of being priced as Gemini Helium'
);
RESET ROLE;
SELECT ok(
  (SELECT global_used_microusd = 0 AND global_call_count = 0
     FROM private.ai_inference_limits WHERE id = 1),
  'a model pricing denial consumes no global budget or call count'
);
SET LOCAL ROLE service_role;

-- --- reserve/settle and global budget -------------------------------------
SELECT set_config(
  'amo.test.reserve_a',
  public.reserve_ai_model_call(
    'a0000000-0000-4000-8000-000000000001',
    'google:gemini-helium',
    100
  )::text,
  true
);
SELECT is(
  (current_setting('amo.test.reserve_a')::jsonb ->> 'allowed')::boolean,
  true,
  'A can reserve one capped provider call through the server-only wrapper'
);
SELECT is(
  (current_setting('amo.test.reserve_a')::jsonb ->> 'max_output_limit')::int,
  256,
  'the reserve response carries the server-owned output cap'
);

SELECT set_config(
  'amo.test.reserve_b',
  public.reserve_ai_model_call(
    'b0000000-0000-4000-8000-000000000002',
    'google:gemini-helium',
    100
  )::text,
  true
);
SELECT is(
  (current_setting('amo.test.reserve_b')::jsonb ->> 'allowed')::boolean,
  true,
  'B can reserve one capped provider call'
);

SELECT is(
  public.reserve_ai_model_call(
    'a0000000-0000-4000-8000-000000000001',
    'google:gemini-helium',
    100
  ) ->> 'reason',
  'global_budget_exhausted',
  'the global $5-equivalent envelope denies the next call across users'
);

SELECT set_config(
  'amo.test.settle_a',
  public.settle_ai_model_call(
    'a0000000-0000-4000-8000-000000000001',
    (current_setting('amo.test.reserve_a')::jsonb ->> 'call_id')::bigint,
    1000,
    200
  )::text,
  true
);
SELECT is(
  (current_setting('amo.test.settle_a')::jsonb ->> 'ok')::boolean,
  true,
  'A can settle its own provider call'
);
SELECT is(
  (current_setting('amo.test.settle_a')::jsonb ->> 'actual_cost_microusd')::bigint,
  1200::bigint,
  'settlement computes actual usage-based cost from the per-model rates'
);
SELECT is(
  (current_setting('amo.test.settle_a')::jsonb ->> 'overage_microusd')::bigint,
  0::bigint,
  'the capped test call stays inside its pre-authorized maximum'
);
SELECT is(
  (current_setting('amo.test.settle_a')::jsonb ->> 'remaining_global_microusd')::bigint,
  3800::bigint,
  'settlement releases unused reservation against the global envelope'
);
SELECT is(
  public.settle_ai_model_call(
    'a0000000-0000-4000-8000-000000000001',
    (current_setting('amo.test.reserve_a')::jsonb ->> 'call_id')::bigint,
    5000,
    5000
  ) ->> 'already_settled',
  'true',
  'a second settlement is idempotent and cannot re-price the call'
);
SELECT is(
  public.settle_ai_model_call(
    'a0000000-0000-4000-8000-000000000001',
    (current_setting('amo.test.reserve_b')::jsonb ->> 'call_id')::bigint,
    1,
    1
  ) ->> 'reason',
  'not_found',
  'A cannot settle B''s call'
);
RESET ROLE;

-- --- global call limit and per-user daily budget ---------------------------
UPDATE private.ai_inference_limits
   SET max_model_calls = 2,
       global_cost_limit_microusd = 100000,
       daily_cost_limit_microusd = 8000
 WHERE id = 1;
SET LOCAL ROLE service_role;
SELECT is(
  public.reserve_ai_model_call(
    'a0000000-0000-4000-8000-000000000001',
    'google:gemini-helium',
    100
  ) ->> 'reason',
  'global_call_limit',
  'the global call-count limit denies further paid calls'
);
RESET ROLE;

UPDATE private.ai_inference_limits
   SET max_model_calls = 10,
       daily_cost_limit_microusd = 2000
 WHERE id = 1;
SET LOCAL ROLE service_role;
SELECT is(
  public.reserve_ai_model_call(
    'a0000000-0000-4000-8000-000000000001',
    'google:gemini-helium',
    100
  ) ->> 'reason',
  'per_user_budget_exhausted',
  'a per-user daily budget denies the next paid call'
);
RESET ROLE;

-- --- prompt cap, disabled budget and invalid usage -------------------------
SET LOCAL ROLE service_role;
SELECT is(
  public.reserve_ai_model_call(
    'a0000000-0000-4000-8000-000000000001',
    'google:gemini-helium',
    1001
  ) ->> 'reason',
  'prompt_too_large',
  'a prompt above the server-owned character cap is denied before provider access'
);
SELECT is(
  public.settle_ai_model_call(
    'a0000000-0000-4000-8000-000000000001',
    (current_setting('amo.test.reserve_a')::jsonb ->> 'call_id')::bigint,
    -1,
    0
  ) ->> 'reason',
  'invalid_usage',
  'negative token usage is rejected'
);
RESET ROLE;

UPDATE private.ai_inference_limits SET budget_enabled = false WHERE id = 1;
SET LOCAL ROLE service_role;
SELECT is(
  public.reserve_ai_model_call(
    'a0000000-0000-4000-8000-000000000001',
    'google:gemini-helium',
    100
  ) ->> 'reason',
  'budget_disabled',
  'a disabled budget fails closed'
);
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
