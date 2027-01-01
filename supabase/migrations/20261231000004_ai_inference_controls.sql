-- AMO-2027 — durable per-user paid-inference controls.
--
-- The CopilotKit runtime is allowed to expose authenticated agent discovery
-- without paid inference, but any actual agent run must be gated by a durable
-- per-user request/cost reservation. This migration adds:
--   * public.ai_inference_usage — an owner-scoped append-only reservation ledger;
--   * private.ai_inference_limits — the server-owned minute/daily/cost limits;
--   * private.reserve_ai_inference() — the atomic reservation helper, owned by
--     the NOLOGIN/NOBYPASSRLS writer so RLS applies; and
--   * public.reserve_ai_inference() — the only public RPC granted to
--     authenticated, matching the existing wrapper pattern.
--
-- The ledger is not client-readable or client-writable. The public wrapper is
-- SECURITY INVOKER and calls the writer-owned helper; the helper derives the
-- owner from the verified JWT claim via private.require_owner_id() and takes a
-- per-owner transaction advisory lock so concurrent runs cannot exceed limits.
--
-- Limits are operational policy, not client input. The migration seeds a
-- deliberately bounded Preview profile (5 requests/minute, 50 requests/day,
-- $5/day at a $0.25/request reservation). A DB owner (postgres/service role)
-- can adjust private.ai_inference_limits; authenticated clients cannot.

begin;

-- ===========================================================================
-- 1. Per-user usage ledger
-- ===========================================================================
create table public.ai_inference_usage (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  estimated_cost_microusd bigint not null default 0,
  created_at timestamptz not null default now(),
  constraint ai_inference_usage_estimated_cost_check check (estimated_cost_microusd >= 0)
);

create index ai_inference_usage_owner_created_idx
  on public.ai_inference_usage (owner_id, created_at desc);
create index ai_inference_usage_created_idx
  on public.ai_inference_usage (created_at);

comment on table public.ai_inference_usage is
  'AMO-2027 append-only per-user paid-inference reservations. Reads/writes are through reserve_ai_inference(); no direct client grants.';
comment on column public.ai_inference_usage.estimated_cost_microusd is
  'Conservative pre-flight reservation in micro-USD; not a provider invoice.';

alter table public.ai_inference_usage enable row level security;
alter table public.ai_inference_usage force row level security;

revoke all on table public.ai_inference_usage from public, anon, authenticated, service_role;
revoke all on sequence public.ai_inference_usage_id_seq from public, anon, authenticated, service_role;
grant select, insert on table public.ai_inference_usage to amo_app_writer;
grant usage, select on sequence public.ai_inference_usage_id_seq to amo_app_writer;

-- The helper runs as the writer role; RLS still applies because the writer is
-- NOLOGIN/NOBYPASSRLS and does not own the table. Both policies re-derive the
-- owner from the JWT claim, never from a client payload.
create policy ai_inference_usage_select_own on public.ai_inference_usage
  for select to amo_app_writer
  using (owner_id = private.current_owner_id());
create policy ai_inference_usage_insert_own on public.ai_inference_usage
  for insert to amo_app_writer
  with check (owner_id = private.current_owner_id());

-- ===========================================================================
-- 2. Server-owned limits (unexposed private schema)
-- ===========================================================================
create table private.ai_inference_limits (
  id smallint primary key,
  minute_limit integer not null,
  daily_request_limit integer not null,
  daily_cost_limit_microusd bigint not null,
  estimated_cost_microusd_per_request bigint not null,
  updated_at timestamptz not null default now(),
  constraint ai_inference_limits_singleton check (id = 1),
  constraint ai_inference_limits_minute_check check (minute_limit between 1 and 1000),
  constraint ai_inference_limits_daily_request_check check (daily_request_limit between 1 and 100000),
  constraint ai_inference_limits_daily_cost_check check (daily_cost_limit_microusd >= 0),
  constraint ai_inference_limits_estimated_cost_check check (estimated_cost_microusd_per_request >= 0)
);

insert into private.ai_inference_limits
  (id, minute_limit, daily_request_limit, daily_cost_limit_microusd, estimated_cost_microusd_per_request)
values
  (1, 5, 50, 5000000, 250000);

comment on table private.ai_inference_limits is
  'AMO-2027 server-owned AI inference limits. Only the writer helper can read; authenticated clients have no table access.';

revoke all on table private.ai_inference_limits from public, anon, authenticated, service_role;
grant select on table private.ai_inference_limits to amo_app_writer;

-- ===========================================================================
-- 3. Atomic reservation helper
-- ===========================================================================
create function private.reserve_ai_inference()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_limits private.ai_inference_limits%rowtype;
  v_minute_count integer;
  v_daily_count integer;
  v_daily_cost bigint;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_retry integer;
begin
  v_owner := private.require_owner_id();

  select * into v_limits
    from private.ai_inference_limits
   where id = 1;
  if not found then
    return jsonb_build_object('allowed', false, 'reason', 'not_configured');
  end if;

  -- Serialize this user's reservations across concurrent requests. The lock is
  -- transaction-scoped and does not block other users.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('amo:ai-inference:' || v_owner::text, 0)
  );

  select count(*)::integer into v_minute_count
    from public.ai_inference_usage
   where owner_id = v_owner
     and created_at >= now() - interval '1 minute';
  if v_minute_count >= v_limits.minute_limit then
    -- The window slides: a slot opens when the oldest row in it ages out.
    -- Report that remaining time instead of always making clients wait 60s.
    select greatest(
      1,
      ceil(extract(epoch from (min(created_at) + interval '1 minute' - now())))::integer
    )
      into v_retry
      from public.ai_inference_usage
     where owner_id = v_owner
       and created_at >= now() - interval '1 minute';
    return jsonb_build_object(
      'allowed', false,
      'reason', 'rate_limit',
      'retry_after_seconds', coalesce(v_retry, 60)
    );
  end if;

  v_day_start := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  v_day_end := v_day_start + interval '1 day';

  select count(*)::integer, coalesce(sum(estimated_cost_microusd), 0)
    into v_daily_count, v_daily_cost
    from public.ai_inference_usage
   where owner_id = v_owner
     and created_at >= v_day_start;

  v_retry := greatest(
    1,
    ceil(extract(epoch from (v_day_end - now())))::integer
  );

  if v_daily_count >= v_limits.daily_request_limit then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'daily_request_limit',
      'retry_after_seconds', v_retry
    );
  end if;

  if v_daily_cost + v_limits.estimated_cost_microusd_per_request
     > v_limits.daily_cost_limit_microusd then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'daily_cost_limit',
      'retry_after_seconds', v_retry
    );
  end if;

  insert into public.ai_inference_usage (owner_id, estimated_cost_microusd)
  values (v_owner, v_limits.estimated_cost_microusd_per_request);

  return jsonb_build_object(
    'allowed', true,
    'remaining_minute', greatest(v_limits.minute_limit - v_minute_count - 1, 0),
    'remaining_daily_requests', greatest(v_limits.daily_request_limit - v_daily_count - 1, 0),
    'remaining_daily_cost_microusd', greatest(
      v_limits.daily_cost_limit_microusd
        - v_daily_cost
        - v_limits.estimated_cost_microusd_per_request,
      0
    )
  );
end;
$$;

comment on function private.reserve_ai_inference() is
  'AMO-2027 SECURITY DEFINER reservation helper owned by amo_app_writer; derives owner from the verified claim and enforces the server-owned minute/daily/cost limits.';

revoke all on function private.reserve_ai_inference() from public, anon, service_role;
grant execute on function private.reserve_ai_inference() to authenticated;

create function public.reserve_ai_inference()
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select private.reserve_ai_inference();
$$;

comment on function public.reserve_ai_inference() is
  'AMO-2027 public wrapper for durable paid-inference reservations; call through an authenticated Supabase session.';

revoke all on function public.reserve_ai_inference() from public, anon, authenticated, service_role;
grant execute on function public.reserve_ai_inference() to authenticated;

-- ===========================================================================
-- 4. Ownership transfer to the NOLOGIN/NOBYPASSRLS writer
-- ===========================================================================
grant create on schema private to amo_app_writer;
grant amo_app_writer to postgres;

alter function private.reserve_ai_inference() owner to amo_app_writer;

revoke amo_app_writer from postgres;
revoke create on schema private from amo_app_writer;

commit;
