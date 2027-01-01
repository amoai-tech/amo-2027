-- AMO-2027 — durable, authenticated, owner-scoped agent workspace.
--
-- The existing wizard_sessions/wizard_answers tables are the customer's
-- confirmed answers, frozen review and approval source of truth. Mastra tools
-- must not write confirmed answers or approvals directly. This table is the
-- separate, durable collaboration draft the agent reads/writes through its
-- StrategyWorkspaceStore interface:
--   * one row per verified owner;
--   * compare-and-set on revision, with a per-owner transaction advisory lock
--     so two agent runs cannot silently overwrite each other;
--   * state JSON is the contract-validated StrategyWorkspaceState; the DB
--     enforces the revision stored inside it matches the row revision;
--   * no client table grants; only the get/save RPCs are exposed to
--     authenticated users, and they derive the owner from the JWT.
--
-- The wizard reads this draft to offer AI-generated suggestions, but confirmed
-- answers and approval continue through save_wizard_step / prepare_review /
-- approve_wizard. This keeps AI proposals separate from human decisions.

begin;

create table public.strategy_workspaces (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  revision bigint not null default 0,
  state jsonb not null,
  updated_at timestamptz not null default now(),
  constraint strategy_workspaces_revision_check check (revision >= 0),
  constraint strategy_workspaces_state_check check (jsonb_typeof(state) = 'object')
);

create index strategy_workspaces_updated_idx
  on public.strategy_workspaces (updated_at);

comment on table public.strategy_workspaces is
  'AMO-2027 durable per-owner Mastra strategy workspace draft (profile, diagnostics, undecided proposals, selected services, draft brief). No direct client grants.';
comment on column public.strategy_workspaces.state is
  'Contract-validated StrategyWorkspaceState; revision inside the JSON always matches the row revision.';

alter table public.strategy_workspaces enable row level security;
alter table public.strategy_workspaces force row level security;

revoke all on table public.strategy_workspaces from public, anon, authenticated, service_role;
grant select, insert, update on table public.strategy_workspaces to amo_app_writer;

create policy strategy_workspaces_select_own on public.strategy_workspaces
  for select to amo_app_writer
  using (owner_id = private.current_owner_id());
create policy strategy_workspaces_insert_own on public.strategy_workspaces
  for insert to amo_app_writer
  with check (owner_id = private.current_owner_id());
create policy strategy_workspaces_update_own on public.strategy_workspaces
  for update to amo_app_writer
  using (owner_id = private.current_owner_id())
  with check (owner_id = private.current_owner_id());

-- ===========================================================================
-- Read the owner's workspace
-- ===========================================================================
create function private.get_strategy_workspace()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_row public.strategy_workspaces%rowtype;
begin
  v_owner := private.require_owner_id();

  select * into v_row
    from public.strategy_workspaces
   where owner_id = v_owner;
  if not found then
    return jsonb_build_object('workspace', null);
  end if;

  return jsonb_build_object(
    'workspace', jsonb_build_object(
      'revision', v_row.revision,
      'state', v_row.state,
      'updated_at', v_row.updated_at
    )
  );
end;
$$;

comment on function private.get_strategy_workspace() is
  'AMO-2027 writer-owned SECURITY DEFINER helper: read the verified owner''s workspace draft.';

-- ===========================================================================
-- Compare-and-set save of the owner's workspace
-- ===========================================================================
create function private.save_strategy_workspace(
  p_state jsonb,
  p_expected_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_current bigint;
  v_next bigint;
  v_state jsonb;
begin
  if p_state is null or jsonb_typeof(p_state) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_state');
  end if;
  if p_expected_revision is null or p_expected_revision < 0 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_revision');
  end if;

  v_owner := private.require_owner_id();

  -- Serialize first-create and compare-and-set per owner. The state tools do
  -- not hold this lock across the model call, only across the DB save.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('amo:strategy-workspace:' || v_owner::text, 0)
  );

  select revision into v_current
    from public.strategy_workspaces
   where owner_id = v_owner
   for update;

  if not found then
    if p_expected_revision <> 0 then
      return jsonb_build_object('ok', false, 'reason', 'conflict', 'revision', 0);
    end if;
    v_next := 1;
    v_state := jsonb_set(p_state, '{revision}', to_jsonb(v_next), true);
    insert into public.strategy_workspaces (owner_id, revision, state, updated_at)
    values (v_owner, v_next, v_state, now());
    return jsonb_build_object(
      'ok', true,
      'workspace', jsonb_build_object('revision', v_next, 'state', v_state, 'updated_at', now())
    );
  end if;

  if v_current <> p_expected_revision then
    return jsonb_build_object('ok', false, 'reason', 'conflict', 'revision', v_current);
  end if;

  v_next := p_expected_revision + 1;
  v_state := jsonb_set(p_state, '{revision}', to_jsonb(v_next), true);
  update public.strategy_workspaces
     set revision = v_next,
         state = v_state,
         updated_at = now()
   where owner_id = v_owner
     and revision = p_expected_revision;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'conflict', 'revision', v_current);
  end if;

  return jsonb_build_object(
    'ok', true,
    'workspace', jsonb_build_object('revision', v_next, 'state', v_state, 'updated_at', now())
  );
end;
$$;

comment on function private.save_strategy_workspace(jsonb, bigint) is
  'AMO-2027 writer-owned SECURITY DEFINER helper: compare-and-set the verified owner''s workspace draft.';

revoke all on function private.get_strategy_workspace() from public, anon, service_role;
grant execute on function private.get_strategy_workspace() to authenticated;
revoke all on function private.save_strategy_workspace(jsonb, bigint) from public, anon, service_role;
grant execute on function private.save_strategy_workspace(jsonb, bigint) to authenticated;

-- ===========================================================================
-- Narrow public wrappers
-- ===========================================================================
create function public.get_strategy_workspace()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select private.get_strategy_workspace();
$$;

create function public.save_strategy_workspace(
  p_state jsonb,
  p_expected_revision bigint
)
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select private.save_strategy_workspace(p_state, p_expected_revision);
$$;

comment on function public.get_strategy_workspace() is
  'AMO-2027 public wrapper: read the authenticated owner''s strategy workspace draft.';
comment on function public.save_strategy_workspace(jsonb, bigint) is
  'AMO-2027 public wrapper: compare-and-set the authenticated owner''s strategy workspace draft.';

revoke all on function public.get_strategy_workspace() from public, anon, authenticated, service_role;
grant execute on function public.get_strategy_workspace() to authenticated;
revoke all on function public.save_strategy_workspace(jsonb, bigint) from public, anon, authenticated, service_role;
grant execute on function public.save_strategy_workspace(jsonb, bigint) to authenticated;

-- ===========================================================================
-- Ownership transfer to the NOLOGIN/NOBYPASSRLS writer
-- ===========================================================================
grant create on schema private to amo_app_writer;
grant amo_app_writer to postgres;

alter function private.get_strategy_workspace() owner to amo_app_writer;
alter function private.save_strategy_workspace(jsonb, bigint) owner to amo_app_writer;

revoke amo_app_writer from postgres;
revoke create on schema private from amo_app_writer;

commit;
