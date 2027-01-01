-- AMO-2027 — durable per-model-call budget for paid inference.
--
-- The request-level ledger in 20261231000004 cannot see retries or multiple
-- model calls inside one agent run. This migration adds a second, per-call
-- reservation ledger:
--   * public.ai_model_call_usage: every provider attempt gets its own row,
--     its own pre-authorized maximum cost, and actual provider usage when the
--     call settles;
--   * private.ai_inference_limits gains a global total budget, a per-call
--     maximum, prompt/output caps and the official Gemini Helium rates;
--   * private.reserve_ai_model_call() reserves budget atomically under one
--     global advisory lock (so concurrent users cannot exceed the total);
--   * private.settle_ai_model_call() records actual token usage and cost.
--
-- The per-call reservation is deliberately larger than the capped worst case
-- for 100,000 prompt characters and 2,048 output tokens at the official
-- Gemini Helium rates ($1.50/1M input, $7.50/1M output): at 2 chars/token the
-- maximum is about $0.0904, while the reservation is $0.15. A call is never
-- sent to the provider unless the reservation makes the global total fit
-- inside the $5 test budget. If a provider call completes, settlement replaces
-- the reservation with the real usage-based cost; if it is cancelled or the
-- stream never finishes, the larger reservation remains, which is conservative.
--
-- The test-phase global budget is server-owned and cannot be changed by
-- authenticated clients. It is intentionally a total, not per-user: the
-- approved Preview spend is a single $5 envelope across all test identities,
-- retries and multi-step tool loops.

begin;

-- ===========================================================================
-- 1. Extend the server-owned limits
-- ===========================================================================
alter table private.ai_inference_limits
  add column global_cost_limit_microusd bigint not null default 5000000,
  add column reserved_cost_microusd_per_model_call bigint not null default 150000,
  add column max_model_calls integer not null default 100,
  add column max_prompt_chars integer not null default 100000,
  add column max_output_tokens integer not null default 2048,
  add column input_cost_microusd_per_million_tokens bigint not null default 1500000,
  add column output_cost_microusd_per_million_tokens bigint not null default 7500000,
  add column global_used_microusd bigint not null default 0,
  add column global_call_count integer not null default 0,
  add column budget_enabled boolean not null default true;

alter table private.ai_inference_limits
  add constraint ai_inference_limits_global_cost_check
    check (global_cost_limit_microusd >= 0),
  add constraint ai_inference_limits_reserved_call_cost_check
    check (reserved_cost_microusd_per_model_call >= 0),
  add constraint ai_inference_limits_max_calls_check
    check (max_model_calls between 1 and 100000),
  add constraint ai_inference_limits_max_prompt_chars_check
    check (max_prompt_chars between 1 and 1000000),
  add constraint ai_inference_limits_max_output_check
    check (max_output_tokens between 1 and 65536),
  add constraint ai_inference_limits_input_rate_check
    check (input_cost_microusd_per_million_tokens >= 0),
  add constraint ai_inference_limits_output_rate_check
    check (output_cost_microusd_per_million_tokens >= 0),
  add constraint ai_inference_limits_global_used_check
    check (global_used_microusd >= 0),
  add constraint ai_inference_limits_global_count_check
    check (global_call_count >= 0);

comment on column private.ai_inference_limits.global_cost_limit_microusd is
  'Total paid-provider budget across every user and model call. Test-phase envelope: 5,000,000 micro-USD ($5.00).';
comment on column private.ai_inference_limits.reserved_cost_microusd_per_model_call is
  'Pre-authorization per provider attempt; larger than the capped worst case. Unsettled calls keep the full reservation.';
comment on column private.ai_inference_limits.max_prompt_chars is
  'Application-enforced prompt+tools character cap for a paid call.';
comment on column private.ai_inference_limits.max_output_tokens is
  'Maximum output tokens passed to the provider on each paid call.';
comment on column private.ai_inference_limits.input_cost_microusd_per_million_tokens is
  'Official Gemini Helium standard input price: $1.50 per 1M tokens.';
comment on column private.ai_inference_limits.output_cost_microusd_per_million_tokens is
  'Official Gemini Helium standard output price: $7.50 per 1M tokens.';
comment on column private.ai_inference_limits.global_used_microusd is
  'Server-maintained global spend counter: actual settled cost plus full reservations for unsettled calls.';
comment on column private.ai_inference_limits.global_call_count is
  'Server-maintained count of provider attempts (reserved calls), including failed/cancelled attempts.';

-- The budget helper must maintain the two global counters. The table is in the
-- unexposed private schema and authenticated clients have no access at all.
grant update on table private.ai_inference_limits to amo_app_writer;

-- ===========================================================================
-- 2. Per-provider-call usage ledger
-- ===========================================================================
create table public.ai_model_call_usage (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  model text not null,
  prompt_chars integer not null,
  reserved_cost_microusd bigint not null,
  actual_cost_microusd bigint,
  input_tokens bigint,
  output_tokens bigint,
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  constraint ai_model_call_usage_model_check check (char_length(model) between 1 and 200),
  constraint ai_model_call_usage_prompt_check check (prompt_chars >= 0),
  constraint ai_model_call_usage_reserved_check check (reserved_cost_microusd >= 0),
  constraint ai_model_call_usage_actual_check check (actual_cost_microusd is null or actual_cost_microusd >= 0),
  constraint ai_model_call_usage_input_tokens_check check (input_tokens is null or input_tokens >= 0),
  constraint ai_model_call_usage_output_tokens_check check (output_tokens is null or output_tokens >= 0)
);

create index ai_model_call_usage_owner_created_idx
  on public.ai_model_call_usage (owner_id, created_at desc);
create index ai_model_call_usage_created_idx
  on public.ai_model_call_usage (created_at);

comment on table public.ai_model_call_usage is
  'AMO-2027 per-provider-call reservations and actual usage. No direct client grants; through the authenticated budget RPCs only.';
comment on column public.ai_model_call_usage.reserved_cost_microusd is
  'Pre-authorized maximum for this provider attempt.';
comment on column public.ai_model_call_usage.actual_cost_microusd is
  'Usage-based cost reported by the provider when settled; NULL means the reservation remains in force.';

alter table public.ai_model_call_usage enable row level security;
alter table public.ai_model_call_usage force row level security;

revoke all on table public.ai_model_call_usage from public, anon, authenticated, service_role;
revoke all on sequence public.ai_model_call_usage_id_seq from public, anon, authenticated, service_role;
grant select, insert, update on table public.ai_model_call_usage to amo_app_writer;
grant usage, select on sequence public.ai_model_call_usage_id_seq to amo_app_writer;

create policy ai_model_call_usage_select_own on public.ai_model_call_usage
  for select to amo_app_writer
  using (owner_id = private.current_owner_id());
create policy ai_model_call_usage_insert_own on public.ai_model_call_usage
  for insert to amo_app_writer
  with check (owner_id = private.current_owner_id());
create policy ai_model_call_usage_update_own on public.ai_model_call_usage
  for update to amo_app_writer
  using (owner_id = private.current_owner_id())
  with check (owner_id = private.current_owner_id());

-- ===========================================================================
-- 3. Reserve one provider attempt
-- ===========================================================================
create function private.reserve_ai_model_call(
  p_model text,
  p_prompt_chars integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_limits private.ai_inference_limits%rowtype;
  v_reserved bigint;
  v_user_used bigint;
  v_day_start timestamptz;
  v_call_id bigint;
begin
  if p_model is null or char_length(btrim(p_model)) < 1 or char_length(btrim(p_model)) > 200 then
    return jsonb_build_object('allowed', false, 'reason', 'invalid_request');
  end if;
  if p_prompt_chars is null or p_prompt_chars < 0 then
    return jsonb_build_object('allowed', false, 'reason', 'invalid_request');
  end if;

  v_owner := private.require_owner_id();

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

  v_day_start := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  select coalesce(sum(coalesce(actual_cost_microusd, reserved_cost_microusd)), 0)::bigint
    into v_user_used
    from public.ai_model_call_usage
   where owner_id = v_owner
     and created_at >= v_day_start;

  v_reserved := v_limits.reserved_cost_microusd_per_model_call;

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
    (v_owner, btrim(p_model), p_prompt_chars, v_reserved)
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
    'max_output_tokens', v_limits.max_output_tokens,
    'reserved_cost_microusd', v_reserved,
    'remaining_global_microusd', v_limits.global_cost_limit_microusd - v_limits.global_used_microusd - v_reserved,
    'remaining_daily_microusd', v_limits.daily_cost_limit_microusd - v_user_used - v_reserved
  );
end;
$$;

comment on function private.reserve_ai_model_call(text, integer) is
  'AMO-2027 writer-owned SECURITY DEFINER helper: atomically reserves one capped provider attempt against the global test budget.';

-- ===========================================================================
-- 4. Settle actual provider usage
-- ===========================================================================
create function private.settle_ai_model_call(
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
  v_owner uuid;
  v_limits private.ai_inference_limits%rowtype;
  v_call public.ai_model_call_usage%rowtype;
  v_actual bigint;
  v_user_used bigint;
  v_day_start timestamptz;
begin
  if p_input_tokens is null or p_output_tokens is null
     or p_input_tokens < 0 or p_output_tokens < 0 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_usage');
  end if;

  v_owner := private.require_owner_id();

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('amo:ai-model-call-budget', 0)
  );

  select * into v_call
    from public.ai_model_call_usage
   where id = p_call_id
     and owner_id = v_owner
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

  v_actual := ceil(
    (
      p_input_tokens::numeric * v_limits.input_cost_microusd_per_million_tokens
      + p_output_tokens::numeric * v_limits.output_cost_microusd_per_million_tokens
    ) / 1000000
  )::bigint;

  update public.ai_model_call_usage
     set actual_cost_microusd = v_actual,
         input_tokens = p_input_tokens,
         output_tokens = p_output_tokens,
         settled_at = now()
   where id = p_call_id
     and owner_id = v_owner;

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
   where owner_id = v_owner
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

comment on function private.settle_ai_model_call(bigint, bigint, bigint) is
  'AMO-2027 writer-owned SECURITY DEFINER helper: replaces a call reservation with actual usage-based cost.';

revoke all on function private.reserve_ai_model_call(text, integer) from public, anon, service_role;
grant execute on function private.reserve_ai_model_call(text, integer) to authenticated;
revoke all on function private.settle_ai_model_call(bigint, bigint, bigint) from public, anon, service_role;
grant execute on function private.settle_ai_model_call(bigint, bigint, bigint) to authenticated;

-- ===========================================================================
-- 5. Narrow public wrappers
-- ===========================================================================
create function public.reserve_ai_model_call(
  p_model text,
  p_prompt_chars integer
)
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select private.reserve_ai_model_call(p_model, p_prompt_chars);
$$;

create function public.settle_ai_model_call(
  p_call_id bigint,
  p_input_tokens bigint,
  p_output_tokens bigint
)
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select private.settle_ai_model_call(p_call_id, p_input_tokens, p_output_tokens);
$$;

comment on function public.reserve_ai_model_call(text, integer) is
  'AMO-2027 public wrapper for one provider-call budget reservation.';
comment on function public.settle_ai_model_call(bigint, bigint, bigint) is
  'AMO-2027 public wrapper for recording actual provider usage.';

revoke all on function public.reserve_ai_model_call(text, integer) from public, anon, authenticated, service_role;
grant execute on function public.reserve_ai_model_call(text, integer) to authenticated;
revoke all on function public.settle_ai_model_call(bigint, bigint, bigint) from public, anon, authenticated, service_role;
grant execute on function public.settle_ai_model_call(bigint, bigint, bigint) to authenticated;

-- ===========================================================================
-- 6. Ownership transfer to the NOLOGIN/NOBYPASSRLS writer
-- ===========================================================================
grant create on schema private to amo_app_writer;
grant amo_app_writer to postgres;

alter function private.reserve_ai_model_call(text, integer) owner to amo_app_writer;
alter function private.settle_ai_model_call(bigint, bigint, bigint) owner to amo_app_writer;

revoke amo_app_writer from postgres;
revoke create on schema private from amo_app_writer;

commit;
