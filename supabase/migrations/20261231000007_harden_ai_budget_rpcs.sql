-- AMO-2027 — harden the per-model-call budget RPCs after security review.
--
-- 0005 granted reserve/settle to `authenticated`. A signed-in client could
-- therefore reserve the shared global envelope directly, or settle its own
-- in-flight server call with tiny token counts before the real settlement
-- arrived. Both bypass the intended spend controls.
--
-- This migration:
--   * makes the public budget RPCs callable only by the server-only
--     `service_role` (the route uses a dedicated server-side admin client and
--     passes the verified session owner explicitly);
--   * keeps the public wrappers thin but writer-owned SECURITY DEFINER, so
--     `service_role` needs no access to the private schema;
--   * binds the transaction-local JWT claims inside the writer helper to the
--     verified owner so the existing owner-scoped RLS policies still apply;
--   * introduces per-model rates and an explicit per-call reservation. Models
--     without configured rates fail closed instead of being priced as Gemini
--     Helium.
--
-- The request-level RPC `reserve_ai_inference()` remains authenticated: it
-- only affects the caller's own minute/day/cost quota and cannot change the
-- shared model-call envelope.

begin;

-- ===========================================================================
-- 1. Per-model pricing and reservation configuration
-- ===========================================================================
alter table private.ai_inference_limits
  add column model_rates jsonb not null default '{"google:gemini-helium":{"input_cost_microusd_per_million_tokens":1500000,"output_cost_microusd_per_million_tokens":7500000,"reserved_cost_microusd_per_call":150000}}'::jsonb;

comment on column private.ai_inference_limits.model_rates is
  'Server-owned map of priced model label to input/output rates and per-call reservation. A model absent from this map is rejected. The legacy single-model rate columns remain for 0005 compatibility and are not used by the 0007 helpers.';

-- ===========================================================================
-- 2. Remove the client-callable public budget wrappers (wrong signatures)
-- ===========================================================================
drop function public.reserve_ai_model_call(text, integer);
drop function public.settle_ai_model_call(bigint, bigint, bigint);

-- ===========================================================================
-- 3. Replace the private helpers, owned by the RLS-enforcing writer
-- ===========================================================================
grant amo_app_writer to postgres;
grant create on schema private to amo_app_writer;
grant create on schema public to amo_app_writer;

set local role amo_app_writer;

drop function private.reserve_ai_model_call(text, integer);
drop function private.settle_ai_model_call(bigint, bigint, bigint);

create function private.reserve_ai_model_call(
  p_owner_id uuid,
  p_model text,
  p_prompt_chars integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limits private.ai_inference_limits%rowtype;
  v_rate jsonb;
  v_reserved bigint;
  v_user_used bigint;
  v_day_start timestamptz;
  v_call_id bigint;
begin
  if p_owner_id is null then
    return jsonb_build_object('allowed', false, 'reason', 'invalid_request');
  end if;
  if p_model is null
     or char_length(btrim(p_model)) < 1
     or char_length(btrim(p_model)) > 200 then
    return jsonb_build_object('allowed', false, 'reason', 'invalid_request');
  end if;
  if p_prompt_chars is null or p_prompt_chars < 0 then
    return jsonb_build_object('allowed', false, 'reason', 'invalid_request');
  end if;

  -- The service-role route has no user JWT. Bind the transaction-local
  -- claims to the owner verified by the server so owner-scoped RLS policies
  -- and private.current_owner_id() resolve this owner. This setting is local
  -- to the RPC transaction.
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', p_owner_id, 'role', 'authenticated')::text,
    true
  );
  perform set_config('request.jwt.claim.sub', p_owner_id::text, true);

  -- Serialize every reservation so concurrent requests across all users cannot
  -- both observe the same remaining global budget. The transaction lock is
  -- short-lived: it covers only the check + insert, never the provider call.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('amo:ai-model-call-budget', 0)
  );

  select * into v_limits
    from private.ai_inference_limits
   where id = 1
   for update;
  if not found then
    return jsonb_build_object('allowed', false, 'reason', 'not_configured');
  end if;
  if not v_limits.budget_enabled then
    return jsonb_build_object('allowed', false, 'reason', 'budget_disabled');
  end if;
  if p_prompt_chars > v_limits.max_prompt_chars then
    return jsonb_build_object('allowed', false, 'reason', 'prompt_too_large');
  end if;

  v_rate := v_limits.model_rates -> btrim(p_model);
  if v_rate is null
     or nullif(v_rate ->> 'input_cost_microusd_per_million_tokens', '') is null
     or nullif(v_rate ->> 'output_cost_microusd_per_million_tokens', '') is null
     or nullif(v_rate ->> 'reserved_cost_microusd_per_call', '') is null then
    return jsonb_build_object('allowed', false, 'reason', 'model_not_priced');
  end if;

  v_reserved := (v_rate ->> 'reserved_cost_microusd_per_call')::bigint;
  if v_reserved <= 0 then
    return jsonb_build_object('allowed', false, 'reason', 'model_not_priced');
  end if;

  v_day_start := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  select coalesce(sum(coalesce(actual_cost_microusd, reserved_cost_microusd)), 0)::bigint
    into v_user_used
    from public.ai_model_call_usage
   where owner_id = p_owner_id
     and created_at >= v_day_start;

  if v_limits.global_used_microusd + v_reserved > v_limits.global_cost_limit_microusd then
    return jsonb_build_object('allowed', false, 'reason', 'global_budget_exhausted');
  end if;
  if v_limits.global_call_count >= v_limits.max_model_calls then
    return jsonb_build_object('allowed', false, 'reason', 'global_call_limit');
  end if;
  if v_user_used + v_reserved > v_limits.daily_cost_limit_microusd then
    return jsonb_build_object('allowed', false, 'reason', 'per_user_budget_exhausted');
  end if;

  insert into public.ai_model_call_usage
    (owner_id, model, prompt_chars, reserved_cost_microusd)
  values
    (p_owner_id, btrim(p_model), p_prompt_chars, v_reserved)
  returning id into v_call_id;

  update private.ai_inference_limits
     set global_used_microusd = global_used_microusd + v_reserved,
         global_call_count = global_call_count + 1,
         updated_at = now()
   where id = 1;

  return jsonb_build_object(
    'allowed', true,
    'call_id', v_call_id,
    'max_prompt_chars', v_limits.max_prompt_chars,
    'max_output_limit', v_limits.max_output_limit,
    'reserved_cost_microusd', v_reserved,
    'remaining_global_microusd', v_limits.global_cost_limit_microusd - v_limits.global_used_microusd - v_reserved,
    'remaining_daily_microusd', v_limits.daily_cost_limit_microusd - v_user_used - v_reserved
  );
end;
$$;

comment on function private.reserve_ai_model_call(uuid, text, integer) is
  'AMO-2027 server-only helper: atomically reserves one priced provider attempt for the verified owner. Called only by the writer-owned public wrapper.';

create function private.settle_ai_model_call(
  p_owner_id uuid,
  p_call_id bigint,
  p_input_tokens bigint,
  p_output_tokens bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limits private.ai_inference_limits%rowtype;
  v_call public.ai_model_call_usage%rowtype;
  v_rate jsonb;
  v_actual bigint;
  v_user_used bigint;
  v_day_start timestamptz;
begin
  if p_owner_id is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid_request');
  end if;
  if p_input_tokens is null or p_output_tokens is null
     or p_input_tokens < 0 or p_output_tokens < 0 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_usage');
  end if;

  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', p_owner_id, 'role', 'authenticated')::text,
    true
  );
  perform set_config('request.jwt.claim.sub', p_owner_id::text, true);

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('amo:ai-model-call-budget', 0)
  );

  select * into v_call
    from public.ai_model_call_usage
   where id = p_call_id
     and owner_id = p_owner_id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if v_call.settled_at is not null then
    return jsonb_build_object(
      'ok', true,
      'already_settled', true,
      'actual_cost_microusd', v_call.actual_cost_microusd,
      'settled_at', v_call.settled_at
    );
  end if;

  select * into v_limits
    from private.ai_inference_limits
   where id = 1
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_configured');
  end if;

  v_rate := v_limits.model_rates -> v_call.model;
  if v_rate is null
     or nullif(v_rate ->> 'input_cost_microusd_per_million_tokens', '') is null
     or nullif(v_rate ->> 'output_cost_microusd_per_million_tokens', '') is null then
    return jsonb_build_object('ok', false, 'reason', 'model_not_priced');
  end if;

  v_actual := ceil(
    (
      p_input_tokens::numeric * (v_rate ->> 'input_cost_microusd_per_million_tokens')::bigint
      + p_output_tokens::numeric * (v_rate ->> 'output_cost_microusd_per_million_tokens')::bigint
    ) / 1000000
  )::bigint;

  update public.ai_model_call_usage
     set actual_cost_microusd = v_actual,
         input_tokens = p_input_tokens,
         output_tokens = p_output_tokens,
         settled_at = now()
   where id = p_call_id
     and owner_id = p_owner_id;

  update private.ai_inference_limits
     set global_used_microusd = greatest(
           global_used_microusd + v_actual - v_call.reserved_cost_microusd,
           0
         ),
         updated_at = now()
   where id = 1;

  v_day_start := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  select coalesce(sum(coalesce(actual_cost_microusd, reserved_cost_microusd)), 0)::bigint
    into v_user_used
    from public.ai_model_call_usage
   where owner_id = p_owner_id
     and created_at >= v_day_start;

  return jsonb_build_object(
    'ok', true,
    'actual_cost_microusd', v_actual,
    'overage_microusd', greatest(v_actual - v_call.reserved_cost_microusd, 0),
    'remaining_global_microusd', greatest(
      v_limits.global_cost_limit_microusd
        - greatest(v_limits.global_used_microusd + v_actual - v_call.reserved_cost_microusd, 0),
      0
    ),
    'remaining_daily_microusd', greatest(v_limits.daily_cost_limit_microusd - v_user_used, 0)
  );
end;
$$;

comment on function private.settle_ai_model_call(uuid, bigint, bigint, bigint) is
  'AMO-2027 server-only helper: replaces the reservation for the verified owner with actual model-priced cost.';

-- The public wrapper is SECURITY DEFINER and owned by the writer, so the
-- server-only caller does not need USAGE on the unexposed private schema.
-- Only the owner writer may execute these helpers; the public wrapper is the
-- only server-role entry point.
revoke all on function private.reserve_ai_model_call(uuid, text, integer)
  from public, anon, authenticated, service_role;
revoke all on function private.settle_ai_model_call(uuid, bigint, bigint, bigint)
  from public, anon, authenticated, service_role;

reset role;

-- ===========================================================================
-- 4. Server-only public wrappers
-- ===========================================================================
create function public.reserve_ai_model_call(
  p_owner_id uuid,
  p_model text,
  p_prompt_chars integer
)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select private.reserve_ai_model_call(p_owner_id, p_model, p_prompt_chars);
$$;

create function public.settle_ai_model_call(
  p_owner_id uuid,
  p_call_id bigint,
  p_input_tokens bigint,
  p_output_tokens bigint
)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select private.settle_ai_model_call(p_owner_id, p_call_id, p_input_tokens, p_output_tokens);
$$;

comment on function public.reserve_ai_model_call(uuid, text, integer) is
  'AMO-2027 server-only wrapper for one provider-call budget reservation. EXECUTE is restricted to service_role; the owner id is supplied by the server from the verified session.';
comment on function public.settle_ai_model_call(uuid, bigint, bigint, bigint) is
  'AMO-2027 server-only wrapper for recording provider usage. EXECUTE is restricted to service_role; the owner id is supplied by the server from the verified session.';

revoke all on function public.reserve_ai_model_call(uuid, text, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.reserve_ai_model_call(uuid, text, integer)
  to service_role;
revoke all on function public.settle_ai_model_call(uuid, bigint, bigint, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.settle_ai_model_call(uuid, bigint, bigint, bigint)
  to service_role;

-- The wrappers must run with the writer's RLS-enforcing privileges, not the
-- caller's. The private helpers set transaction-local owner claims before any
-- owner-scoped statement.
alter function public.reserve_ai_model_call(uuid, text, integer) owner to amo_app_writer;
alter function public.settle_ai_model_call(uuid, bigint, bigint, bigint) owner to amo_app_writer;

revoke create on schema private from amo_app_writer;
revoke create on schema public from amo_app_writer;
revoke amo_app_writer from postgres;

commit;
