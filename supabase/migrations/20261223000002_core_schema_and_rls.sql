-- AMO-39 — core owner-scoped data model: five tables, composite ownership FKs,
-- indexes, updated_at/completed_at/terminal-session guard triggers, RLS and
-- explicit grants.
--
-- Scope / handoff:
--   * This migration creates NO RPCs and NO client write path. AMO-40/41 own the
--     SECURITY DEFINER helpers (in `private`, owned by `amo_app_writer`) and the
--     public SECURITY INVOKER wrappers that write these tables.
--   * `authenticated` gets SELECT only, owner-filtered by RLS. `anon` gets
--     nothing. No client INSERT/UPDATE/DELETE/TRUNCATE. `service_role` gets no
--     table grants either (the baseline default-privilege revokes stay intact).
--   * `amo_app_writer` gets the exact table/column privileges the RPC helpers
--     need. It is NOLOGIN/NOBYPASSRLS and never owns these tables, so RLS
--     applies to it inside SECURITY DEFINER helpers.
--
-- Table/column mapping to docs/supabase-plan.md §3 and src/lib/contracts/*:
--   * wizard_sessions: status in (draft, review, approved, abandoned),
--     current_step 1..4, revision >= 0, schema_version >= 1,
--     reviewed_revision/review_snapshot (set together; review and approved
--     require reviewed_revision = revision and snapshot.revision =
--     reviewed_revision), approved_at iff status = approved. Triggers never bump
--     revision: only the AMO-40 save/review RPCs increment it.
--     Approved and abandoned rows are terminal: a BEFORE UPDATE guard rejects
--     any mutation (including an approved -> draft re-open), so approved
--     sessions/answers cannot be rewritten; SELECT ... FOR UPDATE still works
--     for AMO-41's idempotent approval retry.
--   * wizard_answers: one row per (session_id, step), answers object, nullable
--     suggestions object (AI proposals stay separate from accepted answers).
--     Composite FK (session_id, owner_id) -> wizard_sessions.
--   * projects: source_session_id + source_revision + approved_brief jsonb
--     (frozen review snapshot; approved_brief.revision = source_revision),
--     name, status in (active, paused, complete, archived), approved_at.
--     Unique source_session_id gives idempotent approval/retry; the composite
--     FK keeps session and project owners identical.
--   * roadmap_phases: project_id, position 1..3, title, target_date, status in
--     (planned, in_progress, complete). Composite FK (project_id, owner_id).
--     Phase serviceIds stay in projects.approved_brief (the contract marks
--     roadmap_phases.service_ids as optional); milestones and success criteria
--     also live in approved_brief.
--   * project_tasks: phase_id, position 1..12, title, due_date, status in
--     (todo, doing, done, canceled), completed_at iff status = done. Composite
--     FK (phase_id, owner_id).
--
-- File naming: docs/01-implementation-plan.md §7.13 lists
-- 20261222000002_core_schema_and_rls.sql; it is delivered as
-- 20261223000002_core_schema_and_rls.sql (UTC 2026-12-23) per lead direction so
-- it still sorts after 20261222000001_private_writer_role_and_defaults.sql.
--
-- Replay: the tables/policies/grants are recreated from scratch by
-- `supabase db reset`; migration 0001 is not modified. The baseline role persists
-- across resets. `postgres` has no grant option on the supabase_admin-owned
-- `auth` schema, so `GRANT USAGE ON SCHEMA auth TO amo_app_writer` cannot be
-- issued by the migration runner (it would silently no-op with a WARNING).
-- The writer role therefore derives the owner through
-- `private.current_owner_id()` (SECURITY INVOKER, same JWT claim GUCs as
-- auth.uid()) — see section 5. AMO-40/41 helpers must call that function rather
-- than auth.uid(); calling auth.uid() as amo_app_writer raises
-- "permission denied for schema auth".

begin;

-- ===========================================================================
-- 1. Core tables
-- ===========================================================================
-- Status values are `text` + CHECK rather than PostgreSQL enums so they match
-- the contract string enums exactly, map cleanly to generated TypeScript
-- union types, and can be extended by an additive migration. JSON payload shape
-- and semantic validation (unknown keys, contiguous steps, snapshot equality,
-- accepted-only recommendations, exact byte limits) belongs to the versioned
-- contracts enforced by the AMO-40/41 RPCs; the database enforces object type,
-- cross-column revision agreement and a coarse 2x size ceiling as defence in
-- depth.

create table public.wizard_sessions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete restrict,
  current_step smallint not null default 1,
  status text not null default 'draft',
  revision integer not null default 0,
  schema_version integer not null default 1,
  reviewed_revision integer,
  review_snapshot jsonb,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint wizard_sessions_id_owner_key unique (id, owner_id),
  constraint wizard_sessions_current_step_check check (current_step between 1 and 4),
  constraint wizard_sessions_status_check check (status in ('draft', 'review', 'approved', 'abandoned')),
  constraint wizard_sessions_revision_check check (revision >= 0),
  constraint wizard_sessions_schema_version_check check (schema_version >= 1),
  constraint wizard_sessions_reviewed_revision_check check (reviewed_revision is null or reviewed_revision >= 0),
  constraint wizard_sessions_review_fields_pair_check check ((reviewed_revision is null) = (review_snapshot is null)),
  -- Single source of truth for draft/review/approved/abandoned state:
  --   draft/abandoned: no review or approval fields;
  --   review:          step 4, frozen review at the current revision, no approval;
  --   approved:        as review, plus approved_at.
  constraint wizard_sessions_review_state_check check (
    (status in ('draft', 'abandoned') and reviewed_revision is null and review_snapshot is null and approved_at is null)
    or (status = 'review' and current_step = 4 and reviewed_revision is not null and review_snapshot is not null and reviewed_revision = revision and approved_at is null)
    or (status = 'approved' and current_step = 4 and reviewed_revision is not null and review_snapshot is not null and reviewed_revision = revision and approved_at is not null)
  ),
  constraint wizard_sessions_review_snapshot_object_check check (
    review_snapshot is null or jsonb_typeof(review_snapshot) = 'object'
  ),
  constraint wizard_sessions_review_snapshot_revision_check check (
    review_snapshot is null
    or (
      jsonb_typeof(review_snapshot) = 'object'
      and case
        when jsonb_typeof(review_snapshot -> 'revision') = 'number'
          then (review_snapshot ->> 'revision')::numeric = reviewed_revision
        else false
      end
    )
  ),
  -- Coarse hard ceiling only (2x the contract's 512 KiB snapshot limit); the
  -- exact byte limit and schema are enforced by reviewSnapshotSchema in AMO-40.
  constraint wizard_sessions_review_snapshot_size_check check (
    review_snapshot is null or octet_length(review_snapshot::text) <= 1048576
  )
);

create table public.wizard_answers (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  owner_id uuid not null references auth.users (id) on delete restrict,
  step smallint not null,
  answers jsonb not null,
  -- NULL = no AI suggestion stored for this step; the suggestions channel is
  -- never merged into accepted answers until the client explicitly confirms.
  suggestions jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint wizard_answers_session_step_key unique (session_id, step),
  constraint wizard_answers_step_check check (step between 1 and 4),
  constraint wizard_answers_answers_object_check check (jsonb_typeof(answers) = 'object'),
  constraint wizard_answers_answers_size_check check (octet_length(answers::text) <= 524288),
  constraint wizard_answers_suggestions_object_check check (
    suggestions is null or jsonb_typeof(suggestions) = 'object'
  ),
  constraint wizard_answers_suggestions_size_check check (
    suggestions is null or octet_length(suggestions::text) <= 524288
  ),
  -- Composite FK is the cross-owner guard: a child row cannot name another
  -- owner's session even if a service bug supplies a forged parent id.
  -- Draft cleanup may cascade to answers; projects (below) restrict session
  -- deletion so approved drafts cannot be removed while a project exists.
  constraint wizard_answers_session_owner_fkey foreign key (session_id, owner_id)
    references public.wizard_sessions (id, owner_id) on delete cascade
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete restrict,
  source_session_id uuid not null,
  source_revision integer not null,
  name text not null,
  status text not null default 'active',
  approved_brief jsonb not null,
  approved_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- One project per session: the idempotent approval/retry key.
  constraint projects_source_session_key unique (source_session_id),
  constraint projects_id_owner_key unique (id, owner_id),
  constraint projects_source_revision_check check (source_revision >= 0),
  constraint projects_name_check check (char_length(btrim(name)) between 1 and 200),
  constraint projects_status_check check (status in ('active', 'paused', 'complete', 'archived')),
  constraint projects_approved_brief_object_check check (jsonb_typeof(approved_brief) = 'object'),
  -- The frozen review snapshot is approved at exactly source_revision.
  constraint projects_approved_brief_revision_check check (
    jsonb_typeof(approved_brief) = 'object'
    and case
      when jsonb_typeof(approved_brief -> 'revision') = 'number'
        then (approved_brief ->> 'revision')::numeric = source_revision
      else false
    end
  ),
  constraint projects_approved_brief_size_check check (octet_length(approved_brief::text) <= 1048576),
  -- Restrictive delete: approved projects cannot be removed by deleting the
  -- source session; account deletion is likewise restricted until a documented
  -- export/retention routine exists.
  constraint projects_source_session_owner_fkey foreign key (source_session_id, owner_id)
    references public.wizard_sessions (id, owner_id) on delete restrict
);

create table public.roadmap_phases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete restrict,
  project_id uuid not null,
  position integer not null,
  title text not null,
  target_date date,
  status text not null default 'planned',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint roadmap_phases_project_position_key unique (project_id, position),
  constraint roadmap_phases_id_owner_key unique (id, owner_id),
  constraint roadmap_phases_position_check check (position between 1 and 3),
  constraint roadmap_phases_title_check check (char_length(btrim(title)) between 1 and 200),
  constraint roadmap_phases_status_check check (status in ('planned', 'in_progress', 'complete')),
  constraint roadmap_phases_project_owner_fkey foreign key (project_id, owner_id)
    references public.projects (id, owner_id) on delete restrict
);

create table public.project_tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete restrict,
  phase_id uuid not null,
  position integer not null,
  title text not null,
  status text not null default 'todo',
  due_date date,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint project_tasks_phase_position_key unique (phase_id, position),
  constraint project_tasks_position_check check (position between 1 and 12),
  constraint project_tasks_title_check check (char_length(btrim(title)) between 1 and 200),
  constraint project_tasks_status_check check (status in ('todo', 'doing', 'done', 'canceled')),
  -- Completion timestamp iff done. The BEFORE trigger below normalizes the
  -- timestamp; this CHECK remains the invariant even if the trigger is bypassed.
  constraint project_tasks_completed_at_check check ((status = 'done') = (completed_at is not null)),
  constraint project_tasks_phase_owner_fkey foreign key (phase_id, owner_id)
    references public.roadmap_phases (id, owner_id) on delete restrict
);

comment on table public.wizard_sessions is
  'AMO-39 owner-scoped wizard draft/review/approval state. Client read-only via RLS; writes reserved to AMO-40/41 writer RPCs.';
comment on column public.wizard_sessions.review_snapshot is
  'Frozen step-4 review snapshot at reviewed_revision = revision; contract-validated by AMO-40.';
comment on table public.wizard_answers is
  'AMO-39 accepted step answers and separate AI suggestions per (session_id, step). Writes blocked once the session is approved.';
comment on table public.projects is
  'AMO-39 approved project. approved_brief/name/source fields are immutable after insert (privilege-enforced); only status/updated_at may move.';
comment on column public.projects.approved_brief is
  'Frozen approved review snapshot; approved_brief.revision must equal source_revision.';
comment on table public.roadmap_phases is
  'AMO-39 ordered phases of an approved project. Structural fields immutable; only status/updated_at may move.';
comment on table public.project_tasks is
  'AMO-39 ordered tasks of a phase. Structural fields immutable; only status/completed_at/updated_at may move.';

-- ===========================================================================
-- 2. Triggers: updated_at on every table, completed_at on tasks, and a
--    terminal-state guard on wizard_sessions (approved/abandoned rows are
--    immutable).
-- ===========================================================================
-- No revision bumps and no cross-row/remote side effects here. Revision and
-- state transitions are the AMO-40/41 RPCs' responsibility. Trigger functions
-- live in the unexposed `private` schema, are SECURITY INVOKER, pin an empty
-- search_path and use schema-qualified/pg_catalog objects only. Trigger
-- functions execute without an EXECUTE grant to the invoking role, so EXECUTE
-- is revoked from every non-owner role (including the writer and Data API
-- roles).

create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create function private.set_task_completed_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status <> 'done' then
    -- todo/doing/canceled never carry a completion timestamp.
    new.completed_at := null;
  elsif tg_op = 'INSERT' then
    -- A task inserted as done may supply a historical timestamp; otherwise now().
    new.completed_at := coalesce(new.completed_at, now());
  elsif old.status is distinct from 'done' then
    -- Actual transition into done starts the completion clock.
    new.completed_at := coalesce(new.completed_at, now());
  elsif new.completed_at is null then
    -- A done -> done update (e.g. title repair) preserves the original completion.
    new.completed_at := old.completed_at;
  end if;
  return new;
end;
$$;

-- Terminal-state guard. An approved session row must stay frozen: without this
-- guard an owner could UPDATE an approved session back to draft (clearing the
-- review fields) and then rewrite the answers under the old review — the CHECK
-- constraints alone allowed that because the resulting row is a self-consistent
-- draft. Abandoned is likewise terminal and cannot be re-opened. This is a
-- BEFORE UPDATE trigger, so AMO-41's `SELECT ... FOR UPDATE` retry lock on an
-- approved session still succeeds; only an actual UPDATE is rejected.
create function private.guard_wizard_session_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'approved' then
    raise exception 'approved wizard session is immutable (status % -> %)', old.status, new.status
      using errcode = '23514';
  end if;
  if old.status = 'abandoned' then
    raise exception 'abandoned wizard session is terminal and cannot be reopened (status % -> %)', old.status, new.status
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.set_updated_at() from public, anon, authenticated, service_role, amo_app_writer;
revoke all on function private.set_task_completed_at() from public, anon, authenticated, service_role, amo_app_writer;
revoke all on function private.guard_wizard_session_immutable() from public, anon, authenticated, service_role, amo_app_writer;

create trigger wizard_sessions_guard_immutable_trg
  before update on public.wizard_sessions
  for each row execute function private.guard_wizard_session_immutable();
create trigger wizard_sessions_updated_at_trg
  before update on public.wizard_sessions
  for each row execute function private.set_updated_at();
create trigger wizard_answers_updated_at_trg
  before update on public.wizard_answers
  for each row execute function private.set_updated_at();
create trigger projects_updated_at_trg
  before update on public.projects
  for each row execute function private.set_updated_at();
create trigger roadmap_phases_updated_at_trg
  before update on public.roadmap_phases
  for each row execute function private.set_updated_at();
create trigger project_tasks_updated_at_trg
  before update on public.project_tasks
  for each row execute function private.set_updated_at();
create trigger project_tasks_completed_at_trg
  before insert or update on public.project_tasks
  for each row execute function private.set_task_completed_at();

-- ===========================================================================
-- 3. Indexes
-- ===========================================================================
-- Unique constraints above already provide:
--   wizard_sessions (id, owner_id); wizard_answers (session_id, step);
--   projects (source_session_id), (id, owner_id);
--   roadmap_phases (project_id, position), (id, owner_id);
--   project_tasks (phase_id, position).
-- The explicit indexes below cover the remaining query shapes from the plan.

-- Resume drafts ordered newest first (partial: approved/abandoned are excluded).
create index wizard_sessions_owner_recent_idx
  on public.wizard_sessions (owner_id, updated_at desc, id desc)
  where status in ('draft', 'review');

-- Owner-wide session reads/cleanup across all statuses (RLS always filters on
-- owner_id; the partial resume index cannot serve approved/abandoned rows or
-- unfiltered owner reads).
create index wizard_sessions_owner_idx
  on public.wizard_sessions (owner_id);

-- Owner-wide answer reads/retention cleanup (per-session fetch uses the unique
-- (session_id, step) index).
create index wizard_answers_owner_idx
  on public.wizard_answers (owner_id);

-- Recent project list, keyset-paginated by (updated_at, id) within an owner.
create index projects_owner_recent_idx
  on public.projects (owner_id, updated_at desc, id desc);

-- Owner-wide phase reads/cleanup (per-project order uses the unique
-- (project_id, position) index).
create index roadmap_phases_owner_idx
  on public.roadmap_phases (owner_id);

-- Upcoming work across projects: open, dated tasks only.
create index project_tasks_open_due_idx
  on public.project_tasks (owner_id, due_date, id)
  where status in ('todo', 'doing') and due_date is not null;

-- Owner-wide task reads/counts across all statuses (dashboard totals, done/
-- canceled tasks, cleanup); the partial open-due index cannot serve these.
create index project_tasks_owner_idx
  on public.project_tasks (owner_id);

-- ===========================================================================
-- 4. Row level security
-- ===========================================================================
-- RLS is enabled in the same migration/transaction that creates the tables.
-- FORCE is defence in depth: the tables are owned by the migration runner
-- (`postgres`, which has BYPASSRLS and is not a client role), and
-- `amo_app_writer` must never own them; if ownership ever changed to a
-- non-BYPASSRLS role, RLS would still apply.

alter table public.wizard_sessions enable row level security;
alter table public.wizard_sessions force row level security;
alter table public.wizard_answers enable row level security;
alter table public.wizard_answers force row level security;
alter table public.projects enable row level security;
alter table public.projects force row level security;
alter table public.roadmap_phases enable row level security;
alter table public.roadmap_phases force row level security;
alter table public.project_tasks enable row level security;
alter table public.project_tasks force row level security;

-- ===========================================================================
-- 5. Grants
-- ===========================================================================
-- Revoke per object: the baseline removed postgres' future-object defaults, but
-- Supabase's supabase_admin defaults can still auto-grant on public objects, so
-- every table is explicitly revoked before the narrow grants below.
revoke all on table
  public.wizard_sessions,
  public.wizard_answers,
  public.projects,
  public.roadmap_phases,
  public.project_tasks
from public, anon, authenticated, service_role;

-- Clients (authenticated) get SELECT only; RLS then restricts rows to auth.uid().
-- No INSERT/UPDATE/DELETE/TRUNCATE grants, and no DML policies, for clients.
grant select on table
  public.wizard_sessions,
  public.wizard_answers,
  public.projects,
  public.roadmap_phases,
  public.project_tasks
to authenticated;

-- Writer role used by the future SECURITY DEFINER RPC helpers (AMO-40/41).
-- INSERT is table-level (RLS WITH CHECK derives/enforces the owner); UPDATE is
-- column-level so approved/frozen and structural data cannot be rewritten:
--   wizard_sessions: current_step/status/revision/review/approval only
--   wizard_answers:  answers/suggestions only (session_id/step/owner immutable)
--   projects:        status only (approved_brief/name/source_*/approved_at immutable)
--   roadmap_phases:  status only (project_id/position/title/target_date immutable)
--   project_tasks:   status/completed_at only (phase_id/position/title/due_date immutable)
-- No DELETE grants anywhere: approved records are restrictive; abandoned-draft
-- retention cleanup can be granted explicitly in a later migration.
grant select, insert on table
  public.wizard_sessions,
  public.wizard_answers,
  public.projects,
  public.roadmap_phases,
  public.project_tasks
to amo_app_writer;

grant update (current_step, status, revision, reviewed_revision, review_snapshot, approved_at, updated_at)
  on public.wizard_sessions to amo_app_writer;
grant update (answers, suggestions, updated_at)
  on public.wizard_answers to amo_app_writer;
grant update (status, updated_at)
  on public.projects to amo_app_writer;
grant update (status, updated_at)
  on public.roadmap_phases to amo_app_writer;
grant update (status, completed_at, updated_at)
  on public.project_tasks to amo_app_writer;

-- Owner claim reader for the writer role. `auth.uid()` cannot be used as
-- `amo_app_writer`: resolving it needs USAGE on the supabase_admin-owned `auth`
-- schema, and the `postgres` migration runner has no grant option there
-- (`GRANT USAGE ON SCHEMA auth ...` emits WARNING: no privileges were granted
-- and changes nothing). This SECURITY INVOKER, empty-search_path function
-- mirrors Supabase's auth.uid() claim handling exactly (request.jwt.claim.sub,
-- then request.jwt.claims->>'sub') without needing the auth schema. It grants
-- no table access and is executable only by the writer role (the data API
-- roles and anon have no EXECUTE; the function is in the unexposed `private`
-- schema). AMO-40/41 helper bodies MUST derive the owner with
-- private.current_owner_id(), not auth.uid(); RLS writer policies below use it.
create function private.current_owner_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

revoke all on function private.current_owner_id() from public, anon, authenticated, service_role;
grant execute on function private.current_owner_id() to amo_app_writer;

-- ===========================================================================
-- 6. Policies
-- ===========================================================================
-- (select auth.uid()) / (select private.current_owner_id()) are evaluated once
-- per statement as InitPlans. `TO authenticated` / `TO amo_app_writer` replaces
-- the deprecated auth.role() check, and every policy carries the ownership
-- predicate (no role-only checks). A NULL owner claim (missing/invalid JWT)
-- yields NULL, which RLS treats as false, so no row is visible or writable.
-- There are no `auth.uid() is null` branches and no anon/public policies.
-- `authenticated` has USAGE on schema auth and uses auth.uid() directly; the
-- writer role cannot resolve auth.uid() (see section 5) and uses
-- `private.current_owner_id()`, which reads the same verified JWT claims.

-- --- authenticated: owner reads only -------------------------------------
create policy wizard_sessions_select_own on public.wizard_sessions
  for select to authenticated
  using (owner_id = (select auth.uid()));
create policy wizard_answers_select_own on public.wizard_answers
  for select to authenticated
  using (owner_id = (select auth.uid()));
create policy projects_select_own on public.projects
  for select to authenticated
  using (owner_id = (select auth.uid()));
create policy roadmap_phases_select_own on public.roadmap_phases
  for select to authenticated
  using (owner_id = (select auth.uid()));
create policy project_tasks_select_own on public.project_tasks
  for select to authenticated
  using (owner_id = (select auth.uid()));

-- --- amo_app_writer: RPC helper role -------------------------------------
-- The writer role is NOBYPASSRLS and does not own tables, so these policies
-- apply inside every SECURITY DEFINER helper owned by it. Helpers must still
-- derive the owner from verified claims via private.current_owner_id() and
-- check state/revision themselves (auth.uid() is not resolvable by the writer).

create policy wizard_sessions_writer_select on public.wizard_sessions
  for select to amo_app_writer
  using (owner_id = (select private.current_owner_id()));
create policy wizard_sessions_writer_insert on public.wizard_sessions
  for insert to amo_app_writer
  with check (owner_id = (select private.current_owner_id()));
-- USING is intentionally owner-only (not restricted to draft/review):
-- AMO-41's approve_wizard must `SELECT ... FOR UPDATE` an already-approved
-- session to return the existing project on idempotent retry, and PostgreSQL
-- applies the UPDATE policy's USING clause to SELECT ... FOR UPDATE. Actual
-- mutations of approved/abandoned rows are rejected by the
-- wizard_sessions_guard_immutable_trg BEFORE UPDATE trigger (and by the RPC
-- state checks plus wizard_sessions_review_state_check); approved answers are
-- also hard-blocked for the writer by the wizard_answers policies below.
create policy wizard_sessions_writer_update on public.wizard_sessions
  for update to amo_app_writer
  using (owner_id = (select private.current_owner_id()))
  with check (owner_id = (select private.current_owner_id()));

create policy wizard_answers_writer_select on public.wizard_answers
  for select to amo_app_writer
  using (owner_id = (select private.current_owner_id()));
-- Answers are writable only while the owning session is draft/review. Once the
-- session is approved, UPDATE affects zero rows and INSERT/upsert fails the
-- WITH CHECK policy: approved answers and the frozen review cannot drift.
create policy wizard_answers_writer_insert on public.wizard_answers
  for insert to amo_app_writer
  with check (
    owner_id = (select private.current_owner_id())
    and exists (
      select 1
      from public.wizard_sessions s
      where s.id = session_id
        and s.owner_id = (select private.current_owner_id())
        and s.status in ('draft', 'review')
    )
  );
create policy wizard_answers_writer_update on public.wizard_answers
  for update to amo_app_writer
  using (
    owner_id = (select private.current_owner_id())
    and exists (
      select 1
      from public.wizard_sessions s
      where s.id = session_id
        and s.owner_id = (select private.current_owner_id())
        and s.status in ('draft', 'review')
    )
  )
  with check (
    owner_id = (select private.current_owner_id())
    and exists (
      select 1
      from public.wizard_sessions s
      where s.id = session_id
        and s.owner_id = (select private.current_owner_id())
        and s.status in ('draft', 'review')
    )
  );

create policy projects_writer_select on public.projects
  for select to amo_app_writer
  using (owner_id = (select private.current_owner_id()));
create policy projects_writer_insert on public.projects
  for insert to amo_app_writer
  with check (owner_id = (select private.current_owner_id()));
-- Owner check prevents reassignment (the owner_id column is also not in the
-- UPDATE grant). approved_brief/name/source_*/approved_at are not updatable at
-- the privilege layer, so an approved project's frozen brief is immutable.
create policy projects_writer_update on public.projects
  for update to amo_app_writer
  using (owner_id = (select private.current_owner_id()))
  with check (owner_id = (select private.current_owner_id()));

create policy roadmap_phases_writer_select on public.roadmap_phases
  for select to amo_app_writer
  using (owner_id = (select private.current_owner_id()));
create policy roadmap_phases_writer_insert on public.roadmap_phases
  for insert to amo_app_writer
  with check (owner_id = (select private.current_owner_id()));
create policy roadmap_phases_writer_update on public.roadmap_phases
  for update to amo_app_writer
  using (owner_id = (select private.current_owner_id()))
  with check (owner_id = (select private.current_owner_id()));

create policy project_tasks_writer_select on public.project_tasks
  for select to amo_app_writer
  using (owner_id = (select private.current_owner_id()));
create policy project_tasks_writer_insert on public.project_tasks
  for insert to amo_app_writer
  with check (owner_id = (select private.current_owner_id()));
create policy project_tasks_writer_update on public.project_tasks
  for update to amo_app_writer
  using (owner_id = (select private.current_owner_id()))
  with check (owner_id = (select private.current_owner_id()));

commit;
