-- AMO-2027 — durable per-user AI inference rate limits and spending controls.
-- Runs as postgres; every fixture/config change and reservation is rolled back.
BEGIN;
SELECT plan(30);

DELETE FROM public.ai_inference_usage
 WHERE owner_id IN ('a0000000-0000-4000-8000-000000000001',
                    'b0000000-0000-4000-8000-000000000002');

UPDATE private.ai_inference_limits
   SET minute_limit = 2,
       daily_request_limit = 10,
       daily_cost_limit_microusd = 10000,
       estimated_cost_microusd_per_request = 100,
       updated_at = now()
 WHERE id = 1;

-- --- schema and grants -----------------------------------------------------
SELECT ok(
  (SELECT relrowsecurity FROM pg_class
    WHERE oid = 'public.ai_inference_usage'::regclass),
  'ai_inference_usage has RLS enabled'
);
SELECT ok(
  (SELECT relforcerowsecurity FROM pg_class
    WHERE oid = 'public.ai_inference_usage'::regclass),
  'ai_inference_usage has RLS forced'
);
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.ai_inference_usage', 'SELECT'),
  'authenticated cannot read the usage ledger directly'
);
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.ai_inference_usage', 'INSERT'),
  'authenticated cannot write the usage ledger directly'
);
SELECT ok(
  NOT has_table_privilege('anon', 'public.ai_inference_usage', 'SELECT'),
  'anon cannot read the usage ledger'
);
SELECT ok(
  NOT has_table_privilege('service_role', 'public.ai_inference_usage', 'SELECT'),
  'service_role has no direct usage-ledger grant'
);
SELECT ok(
  has_table_privilege('amo_app_writer', 'public.ai_inference_usage', 'SELECT'),
  'the writer helper can read the ledger'
);
SELECT ok(
  has_table_privilege('amo_app_writer', 'public.ai_inference_usage', 'INSERT'),
  'the writer helper can insert reservations'
);
SELECT ok(
  NOT has_table_privilege('authenticated', 'private.ai_inference_limits', 'SELECT'),
  'authenticated cannot read server-owned inference limits'
);
SELECT is(
  (SELECT pg_get_userbyid(p.proowner)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private' AND p.proname = 'reserve_ai_inference'
      AND pg_get_function_identity_arguments(p.oid) = ''),
  'amo_app_writer',
  'private.reserve_ai_inference is owned by the NOLOGIN/NOBYPASSRLS writer'
);
SELECT ok(
  (SELECT p.prosecdef
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private' AND p.proname = 'reserve_ai_inference'
      AND pg_get_function_identity_arguments(p.oid) = ''),
  'private.reserve_ai_inference is SECURITY DEFINER'
);
SELECT ok(
  has_function_privilege('authenticated', 'public.reserve_ai_inference()', 'EXECUTE'),
  'authenticated can call the public reservation wrapper'
);
SELECT ok(
  has_function_privilege('authenticated', 'private.reserve_ai_inference()', 'EXECUTE'),
  'the public SECURITY INVOKER wrapper can reach the private helper'
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.reserve_ai_inference()', 'EXECUTE'),
  'anon cannot call reserve_ai_inference'
);
SELECT ok(
  NOT has_function_privilege('service_role', 'public.reserve_ai_inference()', 'EXECUTE'),
  'service_role cannot call reserve_ai_inference'
);

-- --- A: identity, direct-DML denial, minute window -------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{}';
SET LOCAL request.jwt.claim.sub = '';
SELECT throws_ok('SELECT public.reserve_ai_inference()', 'AMO01', NULL,
  'reserve_ai_inference rejects a missing owner claim');

SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
SELECT throws_ok('SELECT count(*) FROM public.ai_inference_usage', '42501', NULL,
  'authenticated cannot SELECT the ledger');
SELECT throws_ok(
  $$ INSERT INTO public.ai_inference_usage (owner_id, estimated_cost_microusd)
     VALUES ('a0000000-0000-4000-8000-000000000001', 1) $$,
  '42501', NULL, 'authenticated cannot INSERT the ledger'
);
SELECT throws_ok('SELECT count(*) FROM private.ai_inference_limits', '42501', NULL,
  'authenticated cannot SELECT the private limits table'
);

SELECT is(
  (public.reserve_ai_inference() ->> 'allowed')::boolean,
  true,
  'first reservation within the minute limit is allowed'
);
SELECT is(
  (public.reserve_ai_inference() ->> 'remaining_minute')::int,
  0,
  'second reservation reports the minute window is now full'
);
SELECT is(
  (public.reserve_ai_inference() ->> 'reason'),
  'rate_limit',
  'a third reservation in the same minute is denied'
);
SELECT ok(
  (public.reserve_ai_inference() ->> 'retry_after_seconds')::int BETWEEN 1 AND 60,
  'a minute denial returns a bounded sliding retry window'
);
RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM public.ai_inference_usage
    WHERE owner_id = 'a0000000-0000-4000-8000-000000000001'),
  2,
  'only the two allowed reservations were inserted'
);
SELECT is(
  (SELECT coalesce(sum(estimated_cost_microusd), 0)::bigint
     FROM public.ai_inference_usage
    WHERE owner_id = 'a0000000-0000-4000-8000-000000000001'),
  200::bigint,
  'the ledger records the configured per-request cost reservation'
);

-- --- B: A's rows must not count against B; daily request cap ---------------
UPDATE private.ai_inference_limits
   SET minute_limit = 10,
       daily_request_limit = 2,
       daily_cost_limit_microusd = 10000,
       estimated_cost_microusd_per_request = 100
 WHERE id = 1;
INSERT INTO public.ai_inference_usage (owner_id, estimated_cost_microusd, created_at)
VALUES ('b0000000-0000-4000-8000-000000000002', 100,
        date_trunc('day', now() at time zone 'UTC') at time zone 'UTC');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'b0000000-0000-4000-8000-000000000002';
SELECT is(
  (public.reserve_ai_inference() ->> 'allowed')::boolean,
  true,
  'B reservation succeeds; A usage rows are not counted against B'
);
SELECT is(
  (public.reserve_ai_inference() ->> 'reason'),
  'daily_request_limit',
  'B daily request limit denies the next reservation'
);
RESET ROLE;

-- --- A: daily estimated-spend cap -----------------------------------------
UPDATE private.ai_inference_limits
   SET minute_limit = 10,
       daily_request_limit = 10,
       daily_cost_limit_microusd = 1000,
       estimated_cost_microusd_per_request = 200
 WHERE id = 1;
DELETE FROM public.ai_inference_usage
 WHERE owner_id = 'a0000000-0000-4000-8000-000000000001';
INSERT INTO public.ai_inference_usage (owner_id, estimated_cost_microusd, created_at)
VALUES ('a0000000-0000-4000-8000-000000000001', 900,
        date_trunc('day', now() at time zone 'UTC') at time zone 'UTC');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
SELECT is(
  (public.reserve_ai_inference() ->> 'reason'),
  'daily_cost_limit',
  'the daily estimated-spend cap denies an otherwise allowed reservation'
);
SELECT ok(
  (public.reserve_ai_inference() ->> 'retry_after_seconds')::int > 0,
  'a daily spend denial returns a positive retry window'
);
RESET ROLE;

-- --- missing server limits fail closed ------------------------------------
DELETE FROM private.ai_inference_limits WHERE id = 1;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
SELECT is(
  (public.reserve_ai_inference() ->> 'reason'),
  'not_configured',
  'missing server limits return not_configured instead of allowing inference'
);
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
