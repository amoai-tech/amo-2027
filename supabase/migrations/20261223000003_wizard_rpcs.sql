-- AMO-40 / AMO-41 — secure draft-persistence and atomic-approval RPCs.
--
-- Scope / handoff:
--   * Four SECURITY DEFINER helpers in the unexposed `private` schema, owned by
--     `amo_app_writer` (NOLOGIN / NOBYPASSRLS, does not own tables), so the
--     writer RLS policies and `private.current_owner_id()` apply inside them:
--         private.start_wizard(p_session_id uuid default null)
--         private.save_wizard_step(p_session_id uuid, p_step integer,
--                                  p_expected_revision integer, p_answers jsonb,
--                                  p_suggestions jsonb default null)
--         private.prepare_review(p_session_id uuid, p_expected_revision integer)
--         private.approve_wizard(p_session_id uuid, p_expected_revision integer,
--                                p_expected_reviewed_revision integer default null)
--   * Four thin public SECURITY INVOKER wrappers of the same name/arguments in
--     `public` are the only RPC surface granted to `authenticated`. `anon`,
--     `service_role` and PUBLIC get no EXECUTE. `private` is not exposed by the
--     Data API (api.schemas = ["public"]); `authenticated` only has USAGE on
--     `private` plus EXECUTE on the four private helpers so the invoker
--     wrappers can reach them in the same call chain. Every helper re-derives
--     the owner and re-checks ownership/state, so calling a private helper
--     directly (SQL only) is no more powerful than the wrapper.
--   * Ownership is ALWAYS derived from the verified JWT claim through
--     `private.current_owner_id()` — never auth.uid() (the writer cannot resolve
--     the auth schema) and never a client-supplied owner. `p_session_id` is a
--     draft id, not an authorization input; another owner's id is reported as
--     AMO02 "session not found" (no existence leak).
--
-- Platform finding (verified on the local stack, 2026-12-23):
--   `ALTER FUNCTION ... OWNER TO amo_app_writer` fails from the `postgres`
--   migration runner for two reasons:
--     1. `postgres` has ADMIN on the writer role but no SET option
--        ("must be able to SET ROLE amo_app_writer");
--     2. the new owner needs CREATE on the schema
--        ("permission denied for schema private").
--   This migration therefore (a) grants CREATE on `private` to the writer only
--   for the ownership transfer, (b) takes a transaction-local membership with
--   SET for `postgres` (the pre-existing ADMIN grant from supabase_admin is left
--   intact), (c) transfers ownership of every helper to `amo_app_writer`, then
--   (d) revokes the temporary membership and the CREATE privilege, restoring the
--   AMO-37 least-privilege state (writer: USAGE only, plus ownership of the
--   helpers). A future migration that needs to ALTER these functions must
--   repeat the same three-step dance.
--
-- Revision / state semantics (aligned to src/lib/contracts/wizard.ts and the
-- AMO-39 CHECK constraints):
--   * start_wizard: create-or-resume. With p_session_id NULL it resumes the
--     caller's most recent draft/review session or creates a fresh draft
--     (serialized per owner with an advisory lock, so concurrent double-clicks
--     return the same draft). With p_session_id it resumes that owned session,
--     or creates a draft with that client-supplied id if no row has it; an id
--     owned by someone else is AMO02. Creating with an explicit id makes
--     reset/new-draft and retries idempotent without a client owner field.
--   * save_wizard_step: the expected revision must equal the current revision
--     (AMO03 otherwise). An answer change bumps revision by exactly 1; an
--     identical answer does not bump revision and keeps an in-progress review
--     (the mock state machine's "re-save an unchanged earlier step" no-op),
--     while a supplied suggestion is still stored. Saving a changed answer on
--     a `review` session moves it back to `draft` and clears the frozen review
--     in the same UPDATE (review -> draft on edits). Approved sessions are
--     ALREADY_APPROVED (AMO08) and abandoned sessions are terminal (AMO04).
--     Steps form a contiguous prefix: step N requires current_step >= N and
--     answers for 1..N-1 (AMO07). Downstream accepted answers are retained
--     (the AMO-39 privilege baseline deliberately has no writer DELETE on
--     approved/draft answers, so approved data can never be destroyed); only
--     downstream AI suggestions are cleared on an earlier-step edit. The step
--     frontier never moves backwards, so the stored draft stays a valid
--     contiguous prefix that the contract can parse.
--   * prepare_review: requires status draft, current_step = 4 and all four
--     answers (AMO09). The review snapshot is built server-side from the saved
--     answers (never from a client payload): profile = step1, diagnostics =
--     step2, recommendations = accepted recommendations of step3 only,
--     strategyBrief = step4, schemaVersion = 1, revision = new revision,
--     capturedAt = now(). Draft -> review increments revision once, then sets
--     revision = reviewed_revision = snapshot.revision (the AMO-39 CHECKs) and
--     status = review. Calling prepare_review again on the already-frozen
--     review session at its current revision is idempotent (returns the same
--     snapshot/capturedAt without an UPDATE); any other expected revision is
--     AMO03. Invalid stored answers (no accepted recommendation, selected
--     service ids not equal to the accepted ids, roadmap referencing an
--     unselected/rejected service, missing phase/task arrays) are rejected
--     with AMO11 so a rejected recommendation or an empty roadmap can never be
--     frozen into a review.
--   * approve_wizard: explicit approval only; a draft session is
--     APPROVAL_NOT_READY (AMO10) and abandoned is AMO04. The session is locked
--     FOR UPDATE, then the frozen snapshot is rebuilt from the stored answers
--     and compared with review_snapshot minus capturedAt plus the reviewed
--     revision/revision agreement (AMO11 on drift); the project is inserted
--     from the LOCKED DB snapshot (approved_brief = review_snapshot,
--     source_revision = reviewed_revision), then roadmap_phases and
--     project_tasks rows, then the session moves review -> approved with
--     approved_at in the same transaction. The terminal-session guard only
--     rejects UPDATEs whose OLD status is approved/abandoned, so this single
--     review -> approved UPDATE is legal; an approved session is NEVER updated
--     again. Idempotent retry / concurrent approval: an already-approved
--     session is locked (FOR UPDATE is allowed on approved rows) and, when
--     p_expected_revision matches revision (and p_expected_reviewed_revision,
--     when supplied, matches reviewed_revision), returns the existing project
--     without any UPDATE or insert. Mismatched retries are AMO03; an approved
--     session without its project or frozen review state is AMO06. The unique
--     projects.source_session_id constraint is the final one-project-per-session
--     backstop. Any failure rolls the whole transaction back (zero partial
--     rows, session remains review).
--   * The project name is derived deterministically from the confirmed profile:
--     "<company name> — AI rollout plan" (fallback "Approved plan ..."), clipped
--     to the projects_name_check 200-character bound. Catalog short labels are
--     app-only; the DB never guesses them.
--
-- Error codes (SQLSTATE, surfaced by PostgREST as `code`; app mapping is in
-- docs/development/data-model.md §RPC handoff):
--   AMO01 unauthenticated / missing or invalid owner claim
--   AMO02 session not found (unknown id or another owner's id; no existence leak)
--   AMO03 revision conflict (stale expected revision / reviewed revision)
--   AMO04 invalid state (abandoned session; operation not allowed)
--   AMO05 invalid input (missing/invalid arguments or non-object JSON)
--   AMO06 approval conflict (approved session missing project/frozen state)
--   AMO07 step not ready (step skipped ahead or earlier answers missing)
--   AMO08 already approved (edit/review attempted on an approved session)
--   AMO09 review not ready (step != 4 or an answer is missing)
--   AMO10 approval not ready (approve called on a draft session)
--   AMO11 review mismatch (stored answers/snapshot are not a valid review)
--
-- No table, column, policy or trigger from AMO-39 is altered; no new table
-- privileges are granted. Only SELECT/INSERT/UPDATE grants already held by the
-- writer are exercised (the helper owner runs with writer's privileges plus
-- RLS). No revision bump is triggered by the AMO-39 triggers.

begin;

-- ===========================================================================
-- 1. Internal helpers (SECURITY INVOKER, owned by the writer)
-- ===========================================================================

-- Owner claim reader for RPCs. Mirrors private.current_owner_id() but turns a
-- missing or malformed claim into the stable AMO01 error instead of a raw
-- 22P02 cast error.
create function private.require_owner_id()
returns uuid
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  begin
    v_owner := private.current_owner_id();
  exception
    when invalid_text_representation or invalid_parameter_value then
      raise exception 'authentication required: the verified owner claim is missing or invalid'
        using errcode = 'AMO01';
  end;

  if v_owner is null then
    raise exception 'authentication required: no verified owner claim is present'
      using errcode = 'AMO01';
  end if;

  return v_owner;
end;
$$;

-- Build (and validate) the frozen review snapshot from persisted answers.
-- Shared by prepare_review (draft -> review) and approve_wizard (verify the
-- frozen snapshot still equals the reviewed answers). It enforces the core
-- "rejected recommendations never enter the approved plan" invariants:
--   * step answers are objects; step 3 has a recommendations array;
--   * at least one accepted recommendation; snapshot recommendations are the
--     accepted recommendations only, in step-3 order;
--   * strategyBrief.selectedServiceIds is exactly the accepted service ids
--     (set equality, both directions);
--   * roadmap has 1-3 phase objects each with a tasks array; phase.serviceIds
--     and successCriteria.serviceId only reference selected services.
-- Full contract validation (unknown keys, enums, text bounds, dates, exact
-- byte caps, contiguous answers) stays in the Zod contracts at the app layer;
-- DB CHECK constraints remain the final backstop when rows are inserted.
create function private.build_review_snapshot(
  p_revision integer,
  p_captured_at timestamptz,
  p_step1 jsonb,
  p_step2 jsonb,
  p_step3 jsonb,
  p_step4 jsonb
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_accepted jsonb;
  v_selected jsonb;
  v_accepted_ids text[];
  v_selected_ids text[];
  v_phases jsonb;
  v_phase jsonb;
  v_task jsonb;
  v_criterion jsonb;
  v_service_id text;
begin
  if jsonb_typeof(p_step1) is distinct from 'object'
     or jsonb_typeof(p_step2) is distinct from 'object'
     or jsonb_typeof(p_step3) is distinct from 'object'
     or jsonb_typeof(p_step4) is distinct from 'object' then
    raise exception 'stored wizard answers for steps 1-4 must be JSON objects'
      using errcode = 'AMO11';
  end if;

  if jsonb_typeof(p_step3 -> 'recommendations') is distinct from 'array' then
    raise exception 'step 3 answers must contain a recommendations array'
      using errcode = 'AMO11';
  end if;

  select coalesce(jsonb_agg(r order by ord), '[]'::jsonb)
    into v_accepted
    from jsonb_array_elements(p_step3 -> 'recommendations') with ordinality as t(r, ord)
   where r ->> 'decision' = 'accepted';

  if jsonb_array_length(v_accepted) = 0 then
    raise exception 'a review requires at least one accepted recommendation'
      using errcode = 'AMO11';
  end if;

  select array_agg(r ->> 'serviceId' order by ord)
    into v_accepted_ids
    from jsonb_array_elements(v_accepted) with ordinality as t(r, ord);

  if exists (select 1 from unnest(v_accepted_ids) as aid where aid is null) then
    raise exception 'every accepted recommendation must carry a serviceId'
      using errcode = 'AMO11';
  end if;

  if jsonb_typeof(p_step4 -> 'selectedServiceIds') is distinct from 'array' then
    raise exception 'step 4 strategy brief must contain a selectedServiceIds array'
      using errcode = 'AMO11';
  end if;

  v_selected := p_step4 -> 'selectedServiceIds';

  select array_agg(sid order by ord)
    into v_selected_ids
    from jsonb_array_elements_text(v_selected) with ordinality as t(sid, ord);

  if v_selected_ids is null or array_length(v_selected_ids, 1) = 0 then
    raise exception 'strategyBrief.selectedServiceIds must name at least one accepted service'
      using errcode = 'AMO11';
  end if;

  -- selectedServiceIds must be exactly the accepted service ids (both ways):
  -- rejected recommendations and unaccepted services never enter the snapshot.
  if exists (select 1 from unnest(v_selected_ids) as sid where not (sid = any(v_accepted_ids)))
     or exists (select 1 from unnest(v_accepted_ids) as aid where not (aid = any(v_selected_ids))) then
    raise exception 'strategyBrief.selectedServiceIds must equal the accepted recommendation service ids'
      using errcode = 'AMO11';
  end if;

  if jsonb_typeof(p_step4 -> 'roadmap') is distinct from 'object'
     or jsonb_typeof(p_step4 -> 'roadmap' -> 'phases') is distinct from 'array' then
    raise exception 'step 4 strategy brief must contain a roadmap.phases array'
      using errcode = 'AMO11';
  end if;

  v_phases := p_step4 -> 'roadmap' -> 'phases';
  if jsonb_array_length(v_phases) < 1 or jsonb_array_length(v_phases) > 3 then
    raise exception 'roadmap must contain between 1 and 3 phases'
      using errcode = 'AMO11';
  end if;

  for v_phase in select value from jsonb_array_elements(v_phases) loop
    if jsonb_typeof(v_phase) is distinct from 'object' then
      raise exception 'roadmap phases must be JSON objects'
        using errcode = 'AMO11';
    end if;
    if jsonb_typeof(v_phase -> 'tasks') is distinct from 'array' then
      raise exception 'each roadmap phase must contain a tasks array'
        using errcode = 'AMO11';
    end if;
    if jsonb_array_length(v_phase -> 'tasks') > 12 then
      raise exception 'a roadmap phase may contain at most 12 tasks'
        using errcode = 'AMO11';
    end if;

    if jsonb_typeof(v_phase -> 'serviceIds') is not null
       and jsonb_typeof(v_phase -> 'serviceIds') <> 'null' then
      if jsonb_typeof(v_phase -> 'serviceIds') is distinct from 'array' then
        raise exception 'phase serviceIds must be an array when present'
          using errcode = 'AMO11';
      end if;
      for v_service_id in select value from jsonb_array_elements_text(v_phase -> 'serviceIds') loop
        if not (v_service_id = any(v_selected_ids)) then
          raise exception 'roadmap phase references service "%" which is not a selected accepted service', v_service_id
            using errcode = 'AMO11';
        end if;
      end loop;
    end if;

    for v_task in select value from jsonb_array_elements(v_phase -> 'tasks') loop
      if jsonb_typeof(v_task) is distinct from 'object' then
        raise exception 'roadmap tasks must be JSON objects'
          using errcode = 'AMO11';
      end if;
    end loop;
  end loop;

  if jsonb_typeof(p_step4 -> 'roadmap' -> 'successCriteria') = 'array' then
    for v_criterion in select value from jsonb_array_elements(p_step4 -> 'roadmap' -> 'successCriteria') loop
      if jsonb_typeof(v_criterion) = 'object'
         and jsonb_typeof(v_criterion -> 'serviceId') = 'string' then
        if not ((v_criterion ->> 'serviceId') = any(v_selected_ids)) then
          raise exception 'success criterion references service "%" which is not a selected accepted service',
            (v_criterion ->> 'serviceId')
            using errcode = 'AMO11';
        end if;
      end if;
    end loop;
  end if;

  return jsonb_build_object(
    'schemaVersion', 1,
    'revision', p_revision,
    'capturedAt', p_captured_at,
    'profile', p_step1,
    'diagnostics', p_step2,
    'recommendations', v_accepted,
    'strategyBrief', p_step4
  );
end;
$$;

-- Assemble the WizardDraft-shaped JSON (src/lib/contracts/wizard.ts) from a
-- session row plus its per-step answers/suggestions. Returned by start_wizard,
-- save_wizard_step and prepare_review so the app can parse with
-- wizardDraftSchema directly. `schemaVersion` comes from the session row.
create function private.wizard_draft_json(p_session public.wizard_sessions)
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'schemaVersion', p_session.schema_version,
    'id', p_session.id,
    'currentStep', p_session.current_step,
    'status', p_session.status,
    'revision', p_session.revision,
    'answers', coalesce((
      select jsonb_object_agg('step' || a.step::text, a.answers order by a.step)
        from public.wizard_answers a
       where a.session_id = p_session.id
         and a.owner_id = p_session.owner_id
    ), '{}'::jsonb),
    'suggestions', coalesce((
      select jsonb_object_agg('step' || a.step::text, a.suggestions order by a.step)
        from public.wizard_answers a
       where a.session_id = p_session.id
         and a.owner_id = p_session.owner_id
         and a.suggestions is not null
         and a.suggestions <> '{}'::jsonb
    ), '{}'::jsonb),
    'reviewedRevision', p_session.reviewed_revision,
    'reviewSnapshot', p_session.review_snapshot,
    'approvedAt', p_session.approved_at,
    'createdAt', p_session.created_at,
    'updatedAt', p_session.updated_at
  )
$$;

-- Assemble the ApprovedProjectSnapshot-shaped JSON (src/lib/contracts/project.ts)
-- from the committed projects/roadmap_phases/project_tasks rows. Phase
-- serviceIds live in approved_brief (there is no column); they are re-attached
-- by matching the roadmap phase position so the snapshot still satisfies
-- approvedProjectSnapshotSchema. Optional keys are emitted only when meaningful
-- (serviceIds) or nullable-by-contract (targetDate/dueDate/completedAt).
create function private.approved_project_json(p_project_id uuid)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_owner uuid := private.current_owner_id();
  v_project public.projects;
  v_json jsonb;
begin
  if v_owner is null then
    raise exception 'authentication required: no verified owner claim is present'
      using errcode = 'AMO01';
  end if;

  select p.* into v_project
    from public.projects p
   where p.id = p_project_id
     and p.owner_id = v_owner;
  if not found then
    raise exception 'approved project not found'
      using errcode = 'AMO06';
  end if;

  select jsonb_build_object(
    'schemaVersion', 1,
    'id', v_project.id,
    'sourceSessionId', v_project.source_session_id,
    'sourceRevision', v_project.source_revision,
    'name', v_project.name,
    'status', v_project.status,
    'approvedAt', v_project.approved_at,
    'approvedBrief', v_project.approved_brief,
    'phases', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', rp.id,
          'position', rp.position,
          'title', rp.title,
          'targetDate', rp.target_date,
          'status', rp.status
        )
        || case
             when jsonb_typeof(svc.service_ids) = 'array'
               then jsonb_build_object('serviceIds', svc.service_ids)
             else '{}'::jsonb
           end
        || jsonb_build_object(
             'tasks', coalesce((
               select jsonb_agg(
                 jsonb_build_object(
                   'id', pt.id,
                   'position', pt.position,
                   'title', pt.title,
                   'status', pt.status,
                   'dueDate', pt.due_date,
                   'completedAt', pt.completed_at
                 )
                 order by pt.position
               )
                 from public.project_tasks pt
                where pt.phase_id = rp.id
                  and pt.owner_id = v_owner
             ), '[]'::jsonb)
           )
        order by rp.position
      )
        from public.roadmap_phases rp
        left join lateral (
          select ph.value -> 'serviceIds' as service_ids
            from jsonb_array_elements(
                   v_project.approved_brief -> 'strategyBrief' -> 'roadmap' -> 'phases'
                 ) with ordinality as ph(value, ord)
           where coalesce((ph.value ->> 'position')::integer, ph.ord::integer) = rp.position
           order by ph.ord
           limit 1
        ) svc on true
       where rp.project_id = v_project.id
         and rp.owner_id = v_owner
    ), '[]'::jsonb)
  ) into v_json;

  return v_json;
end;
$$;

-- ===========================================================================
-- 2. RPC helpers (SECURITY DEFINER, owned by amo_app_writer below)
-- ===========================================================================

-- AMO-40 — create or resume a draft for the verified owner.
create function private.start_wizard(p_session_id uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_session public.wizard_sessions;
begin
  v_owner := private.require_owner_id();

  if p_session_id is null then
    -- Serialize create-or-resume per owner: a double-click returns one draft.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('amo:start_wizard:' || v_owner::text, 0)
    );

    select s.* into v_session
      from public.wizard_sessions s
     where s.owner_id = v_owner
       and s.status in ('draft', 'review')
     order by s.updated_at desc, s.id desc
     limit 1;

    if not found then
      insert into public.wizard_sessions (owner_id)
      values (v_owner)
      returning * into v_session;
    end if;
  else
    select s.* into v_session
      from public.wizard_sessions s
     where s.id = p_session_id
       and s.owner_id = v_owner
     for update;

    if not found then
      -- Create with the client-supplied id when free. A conflicting id owned by
      -- another user must not create a row or leak ownership: ON CONFLICT DO
      -- NOTHING + the owned re-select surface the same AMO02 as a missing id.
      -- Two tabs creating the same id serialize on the unique index; the second
      -- re-select sees the committed row and resumes it (idempotent).
      insert into public.wizard_sessions (id, owner_id)
      values (p_session_id, v_owner)
      on conflict (id) do nothing
      returning * into v_session;

      if not found then
        select s.* into v_session
          from public.wizard_sessions s
         where s.id = p_session_id
           and s.owner_id = v_owner
         for update;

        if not found then
          raise exception 'wizard session not found'
            using errcode = 'AMO02';
        end if;
      end if;
    end if;
  end if;

  return private.wizard_draft_json(v_session);
end;
$$;

-- AMO-40 — save one step answer with optimistic revision protection.
create function private.save_wizard_step(
  p_session_id uuid,
  p_step integer,
  p_expected_revision integer,
  p_answers jsonb,
  p_suggestions jsonb default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_session public.wizard_sessions;
  v_answer public.wizard_answers;
  v_suggestions jsonb;
  v_has_answer boolean;
  v_answer_changed boolean;
  v_new_revision integer;
  v_new_step smallint;
  v_prior_count integer;
begin
  v_owner := private.require_owner_id();

  if p_session_id is null then
    raise exception 'p_session_id is required' using errcode = 'AMO05';
  end if;
  if p_step is null or p_step < 1 or p_step > 4 then
    raise exception 'p_step must be between 1 and 4' using errcode = 'AMO05';
  end if;
  if p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'p_expected_revision must be a non-negative integer' using errcode = 'AMO05';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) is distinct from 'object' then
    raise exception 'p_answers must be a JSON object' using errcode = 'AMO05';
  end if;
  if p_suggestions is not null
     and jsonb_typeof(p_suggestions) <> 'null'
     and jsonb_typeof(p_suggestions) is distinct from 'object' then
    raise exception 'p_suggestions must be a JSON object or null' using errcode = 'AMO05';
  end if;
  -- A JSON null suggestion is treated like an omitted one.
  v_suggestions := case
    when p_suggestions is null or jsonb_typeof(p_suggestions) = 'null' then null
    else p_suggestions
  end;

  select s.* into v_session
    from public.wizard_sessions s
   where s.id = p_session_id
     and s.owner_id = v_owner
   for update;
  if not found then
    raise exception 'wizard session not found' using errcode = 'AMO02';
  end if;

  -- Terminal sessions are rejected before any revision/step detail (an
  -- approved session always reports ALREADY_APPROVED; abandoned is terminal).
  if v_session.status = 'approved' then
    raise exception 'wizard session is already approved and immutable' using errcode = 'AMO08';
  end if;
  if v_session.status = 'abandoned' then
    raise exception 'abandoned wizard session is terminal and cannot be edited' using errcode = 'AMO04';
  end if;

  if p_expected_revision <> v_session.revision then
    raise exception 'stale revision: expected %, current %', p_expected_revision, v_session.revision
      using errcode = 'AMO03';
  end if;

  -- Contiguous prefix: never skip ahead of the frontier, and every earlier step
  -- must already have an answer row.
  if p_step > v_session.current_step then
    raise exception 'step % is not available yet (current step is %)', p_step, v_session.current_step
      using errcode = 'AMO07';
  end if;
  if p_step > 1 then
    select count(*)::integer into v_prior_count
      from public.wizard_answers a
     where a.session_id = v_session.id
       and a.owner_id = v_owner
       and a.step between 1 and p_step - 1;
    if v_prior_count <> p_step - 1 then
      raise exception 'save steps 1..% before saving step %', p_step - 1, p_step
        using errcode = 'AMO07';
    end if;
  end if;

  select a.* into v_answer
    from public.wizard_answers a
   where a.session_id = v_session.id
     and a.step = p_step;
  v_has_answer := found;

  -- An identical answer is a no-op for revision and review (the app calls
  -- save_wizard_step when navigating back through already-saved steps); a new
  -- or different answer invalidates a frozen review and bumps revision once.
  v_answer_changed := (not v_has_answer) or (v_answer.answers is distinct from p_answers);
  v_new_revision := v_session.revision;
  v_new_step := greatest(v_session.current_step, least(p_step + 1, 4))::smallint;

  if v_answer_changed then
    v_new_revision := v_session.revision + 1;

    if v_session.status = 'review' then
      -- Edits invalidate the frozen review (review -> draft) in one UPDATE so
      -- the review-state CHECK never sees a half-cleared row.
      update public.wizard_sessions
         set status = 'draft',
             current_step = v_new_step,
             revision = v_new_revision,
             reviewed_revision = null,
             review_snapshot = null,
             approved_at = null
       where id = v_session.id
         and owner_id = v_owner
       returning * into v_session;
    else
      update public.wizard_sessions
         set current_step = v_new_step,
             revision = v_new_revision
       where id = v_session.id
         and owner_id = v_owner
       returning * into v_session;
    end if;

    insert into public.wizard_answers (session_id, owner_id, step, answers, suggestions)
    values (v_session.id, v_owner, p_step, p_answers, v_suggestions)
    on conflict (session_id, step) do update
      set answers = excluded.answers,
          suggestions = coalesce(excluded.suggestions, wizard_answers.suggestions),
          updated_at = now()
    returning * into v_answer;

    -- Earlier-step edit: downstream accepted answers are retained (the writer
    -- has no DELETE grant by design), but downstream AI suggestions are dropped
    -- so stale proposals bound to an older revision cannot resurface.
    update public.wizard_answers
       set suggestions = null,
           updated_at = now()
     where session_id = v_session.id
       and owner_id = v_owner
       and step > p_step
       and suggestions is not null;
  else
    -- Unchanged answer: no revision bump and the frozen review (if any) stays
    -- intact. Advance the frontier only if needed; otherwise just refresh
    -- updated_at like the mock state machine does.
    if v_new_step <> v_session.current_step then
      update public.wizard_sessions
         set current_step = v_new_step
       where id = v_session.id
         and owner_id = v_owner
       returning * into v_session;
    else
      update public.wizard_sessions
         set updated_at = now()
       where id = v_session.id
         and owner_id = v_owner
       returning * into v_session;
    end if;

    if v_suggestions is not null
       and (not v_has_answer or v_answer.suggestions is distinct from v_suggestions) then
      insert into public.wizard_answers (session_id, owner_id, step, answers, suggestions)
      values (v_session.id, v_owner, p_step, p_answers, v_suggestions)
      on conflict (session_id, step) do update
        set answers = excluded.answers,
            suggestions = excluded.suggestions,
            updated_at = now()
      returning * into v_answer;

      update public.wizard_answers
         set suggestions = null,
             updated_at = now()
       where session_id = v_session.id
         and owner_id = v_owner
         and step > p_step
         and suggestions is not null;
    end if;
  end if;

  return private.wizard_draft_json(v_session);
end;
$$;

-- AMO-40 — freeze the step-4 review snapshot at a new revision.
create function private.prepare_review(
  p_session_id uuid,
  p_expected_revision integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_session public.wizard_sessions;
  v_step1 jsonb;
  v_step2 jsonb;
  v_step3 jsonb;
  v_step4 jsonb;
  v_now timestamptz := now();
  v_new_revision integer;
  v_snapshot jsonb;
  v_built jsonb;
begin
  v_owner := private.require_owner_id();

  if p_session_id is null then
    raise exception 'p_session_id is required' using errcode = 'AMO05';
  end if;
  if p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'p_expected_revision must be a non-negative integer' using errcode = 'AMO05';
  end if;

  select s.* into v_session
    from public.wizard_sessions s
   where s.id = p_session_id
     and s.owner_id = v_owner
   for update;
  if not found then
    raise exception 'wizard session not found' using errcode = 'AMO02';
  end if;

  if v_session.status = 'approved' then
    raise exception 'wizard session is already approved' using errcode = 'AMO08';
  end if;
  if v_session.status = 'abandoned' then
    raise exception 'abandoned wizard session is terminal and cannot be reviewed' using errcode = 'AMO04';
  end if;

  if p_expected_revision <> v_session.revision then
    raise exception 'stale revision: expected %, current %', p_expected_revision, v_session.revision
      using errcode = 'AMO03';
  end if;

  select a.answers into v_step1 from public.wizard_answers a
   where a.session_id = v_session.id and a.owner_id = v_owner and a.step = 1;
  select a.answers into v_step2 from public.wizard_answers a
   where a.session_id = v_session.id and a.owner_id = v_owner and a.step = 2;
  select a.answers into v_step3 from public.wizard_answers a
   where a.session_id = v_session.id and a.owner_id = v_owner and a.step = 3;
  select a.answers into v_step4 from public.wizard_answers a
   where a.session_id = v_session.id and a.owner_id = v_owner and a.step = 4;

  if v_session.status = 'review' then
    -- Idempotent at the frozen revision: return the existing review unchanged
    -- (same snapshot/capturedAt) after proving it still matches the answers.
    if v_step1 is null or v_step2 is null or v_step3 is null or v_step4 is null then
      raise exception 'review session is missing saved answers for steps 1-4'
        using errcode = 'AMO11';
    end if;
    v_built := private.build_review_snapshot(v_session.reviewed_revision, v_now, v_step1, v_step2, v_step3, v_step4);
    if v_session.review_snapshot is null
       or not (v_session.review_snapshot ? 'capturedAt')
       or (v_session.review_snapshot - 'capturedAt') is distinct from (v_built - 'capturedAt') then
      raise exception 'frozen review snapshot does not match the saved answers'
        using errcode = 'AMO11';
    end if;
    return private.wizard_draft_json(v_session);
  end if;

  -- Draft -> review. The review requires the strategy brief at step 4 and all
  -- four saved answers.
  if v_session.current_step <> 4 then
    raise exception 'complete all four steps before preparing the review (current step is %)', v_session.current_step
      using errcode = 'AMO09';
  end if;
  if v_step1 is null or v_step2 is null or v_step3 is null or v_step4 is null then
    raise exception 'save all four step answers before preparing the review'
      using errcode = 'AMO09';
  end if;

  -- Freezing the review is itself a draft state change: revision increments
  -- once, and reviewed_revision = revision = snapshot.revision (AMO-39 CHECKs).
  v_new_revision := v_session.revision + 1;
  v_snapshot := private.build_review_snapshot(v_new_revision, v_now, v_step1, v_step2, v_step3, v_step4);

  update public.wizard_sessions
     set status = 'review',
         current_step = 4,
         revision = v_new_revision,
         reviewed_revision = v_new_revision,
         review_snapshot = v_snapshot,
         approved_at = null
   where id = v_session.id
     and owner_id = v_owner
     and status = 'draft'
     and revision = v_session.revision
   returning * into v_session;
  if not found then
    raise exception 'wizard session changed while preparing the review'
      using errcode = 'AMO03';
  end if;

  return private.wizard_draft_json(v_session);
end;
$$;

-- AMO-41 — explicit, atomic, idempotent approval from the frozen review.
create function private.approve_wizard(
  p_session_id uuid,
  p_expected_revision integer,
  p_expected_reviewed_revision integer default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_session public.wizard_sessions;
  v_project public.projects;
  v_now timestamptz := now();
  v_step1 jsonb;
  v_step2 jsonb;
  v_step3 jsonb;
  v_step4 jsonb;
  v_built jsonb;
  v_name text;
  v_phase jsonb;
  v_phase_ord bigint;
  v_phase_row public.roadmap_phases;
  v_task jsonb;
  v_task_ord bigint;
  v_task_status text;
begin
  v_owner := private.require_owner_id();

  if p_session_id is null then
    raise exception 'p_session_id is required' using errcode = 'AMO05';
  end if;
  if p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'p_expected_revision must be a non-negative integer' using errcode = 'AMO05';
  end if;
  if p_expected_reviewed_revision is not null and p_expected_reviewed_revision < 0 then
    raise exception 'p_expected_reviewed_revision must be a non-negative integer or null' using errcode = 'AMO05';
  end if;

  -- Lock the owned session FIRST (row lock serializes concurrent approvals and
  -- the writer UPDATE policy's USING clause is owner-only, so locking an
  -- already-approved row for the idempotent retry is allowed).
  select s.* into v_session
    from public.wizard_sessions s
   where s.id = p_session_id
     and s.owner_id = v_owner
   for update;
  if not found then
    raise exception 'wizard session not found' using errcode = 'AMO02';
  end if;

  -- Idempotent retry / concurrent approval: an approved session is NEVER
  -- updated (the terminal guard rejects any UPDATE whose OLD status is
  -- approved). A matching retry returns the existing project; a mismatched
  -- retry is a revision conflict.
  if v_session.status = 'approved' then
    if p_expected_revision <> v_session.revision then
      raise exception 'wizard session is already approved at revision % (expected %)',
        v_session.revision, p_expected_revision
        using errcode = 'AMO03';
    end if;
    if v_session.reviewed_revision is null
       or v_session.review_snapshot is null
       or v_session.reviewed_revision <> v_session.revision
       or v_session.approved_at is null then
      raise exception 'approved wizard session is missing its frozen review state'
        using errcode = 'AMO06';
    end if;
    if p_expected_reviewed_revision is not null
       and p_expected_reviewed_revision <> v_session.reviewed_revision then
      raise exception 'reviewed revision mismatch: expected %, reviewed %',
        p_expected_reviewed_revision, v_session.reviewed_revision
        using errcode = 'AMO03';
    end if;

    select p.* into v_project
      from public.projects p
     where p.source_session_id = v_session.id
       and p.owner_id = v_owner;
    if not found then
      raise exception 'approved wizard session has no project'
        using errcode = 'AMO06';
    end if;

    return private.approved_project_json(v_project.id);
  end if;

  if v_session.status = 'abandoned' then
    raise exception 'abandoned wizard session cannot be approved' using errcode = 'AMO04';
  end if;
  if v_session.status <> 'review' then
    -- Explicit approval only: a draft is never auto-approved/reviewed here.
    raise exception 'wizard session must be reviewed before approval (status %)', v_session.status
      using errcode = 'AMO10';
  end if;

  if p_expected_revision <> v_session.revision then
    raise exception 'stale revision: expected %, current %', p_expected_revision, v_session.revision
      using errcode = 'AMO03';
  end if;
  if v_session.reviewed_revision is null
     or v_session.reviewed_revision <> v_session.revision
     or v_session.review_snapshot is null
     or v_session.current_step <> 4
     or v_session.approved_at is not null then
    raise exception 'review state is incomplete or inconsistent'
      using errcode = 'AMO11';
  end if;
  if p_expected_reviewed_revision is not null
     and p_expected_reviewed_revision <> v_session.reviewed_revision then
    raise exception 'reviewed revision mismatch: expected %, reviewed %',
      p_expected_reviewed_revision, v_session.reviewed_revision
      using errcode = 'AMO03';
  end if;

  select a.answers into v_step1 from public.wizard_answers a
   where a.session_id = v_session.id and a.owner_id = v_owner and a.step = 1;
  select a.answers into v_step2 from public.wizard_answers a
   where a.session_id = v_session.id and a.owner_id = v_owner and a.step = 2;
  select a.answers into v_step3 from public.wizard_answers a
   where a.session_id = v_session.id and a.owner_id = v_owner and a.step = 3;
  select a.answers into v_step4 from public.wizard_answers a
   where a.session_id = v_session.id and a.owner_id = v_owner and a.step = 4;

  if v_step1 is null or v_step2 is null or v_step3 is null or v_step4 is null then
    raise exception 'review session is missing saved answers for steps 1-4'
      using errcode = 'AMO11';
  end if;

  -- Rebuild the exact snapshot from the locked, persisted answers and prove the
  -- frozen snapshot is that review (everything except the capturedAt metadata
  -- timestamp) at the reviewed revision. This guarantees an approved project
  -- can only ever be the reviewed answers; rejected recommendations and
  -- unselected services are re-rejected here as well.
  v_built := private.build_review_snapshot(v_session.reviewed_revision, v_now, v_step1, v_step2, v_step3, v_step4);
  if not (v_session.review_snapshot ? 'capturedAt')
     or (v_session.review_snapshot - 'capturedAt') is distinct from (v_built - 'capturedAt') then
    raise exception 'frozen review snapshot does not match the saved answers / reviewed revision'
      using errcode = 'AMO11';
  end if;

  -- Deterministic project name from the confirmed profile company name.
  v_name := left(
    coalesce(
      nullif(btrim(v_session.review_snapshot -> 'profile' -> 'company' ->> 'name'), ''),
      'Approved plan'
    ) || ' — AI rollout plan',
    200
  );

  -- 1. Project (frozen approved_brief = the reviewed snapshot).
  insert into public.projects
    (owner_id, source_session_id, source_revision, name, status, approved_brief, approved_at)
  values
    (v_owner, v_session.id, v_session.reviewed_revision, v_name, 'active',
     v_session.review_snapshot, v_now)
  returning * into v_project;

  -- 2. Ordered phases and tasks from the frozen roadmap. Structural fields
  -- come from the snapshot; the snapshot's phase/task positions are preserved
  -- (AMO-39 CHECKs roll the whole transaction back if they violate bounds or
  -- uniqueness).
  for v_phase, v_phase_ord in
    select value, ordinality
      from jsonb_array_elements(v_session.review_snapshot -> 'strategyBrief' -> 'roadmap' -> 'phases')
           with ordinality
  loop
    insert into public.roadmap_phases
      (owner_id, project_id, position, title, target_date, status)
    values
      (v_owner, v_project.id,
       coalesce((v_phase ->> 'position')::integer, v_phase_ord::integer),
       v_phase ->> 'title',
       nullif(v_phase ->> 'targetDate', '')::date,
       coalesce(nullif(v_phase ->> 'status', ''), 'planned'))
    returning * into v_phase_row;

    for v_task, v_task_ord in
      select value, ordinality
        from jsonb_array_elements(v_phase -> 'tasks')
             with ordinality
    loop
      v_task_status := coalesce(nullif(v_task ->> 'status', ''), 'todo');
      insert into public.project_tasks
        (owner_id, phase_id, position, title, status, due_date, completed_at)
      values
        (v_owner, v_phase_row.id,
         coalesce((v_task ->> 'position')::integer, v_task_ord::integer),
         v_task ->> 'title',
         v_task_status,
         nullif(v_task ->> 'dueDate', '')::date,
         case
           when v_task_status = 'done'
             then coalesce(nullif(v_task ->> 'completedAt', '')::timestamptz, v_now)
           else null
         end);
    end loop;
  end loop;

  -- 3. The single review -> approved session UPDATE (OLD status is review, so
  -- the terminal guard allows it; approved_at is set here and never touched
  -- again). The approved session row is not updated on any retry.
  update public.wizard_sessions
     set status = 'approved',
         approved_at = v_now
   where id = v_session.id
     and owner_id = v_owner
     and status = 'review'
     and revision = v_session.revision
   returning * into v_session;
  if not found then
    raise exception 'wizard session changed during approval'
      using errcode = 'AMO03';
  end if;

  return private.approved_project_json(v_project.id);
end;
$$;

-- ===========================================================================
-- 4. Private helper grants
-- ===========================================================================
-- Explicit revoke on every helper (belt and braces over the AMO-37 defaults):
-- PUBLIC, anon and service_role get nothing. `authenticated` gets EXECUTE only
-- on the four RPC helpers so the public SECURITY INVOKER wrappers can reach
-- them in the same call chain (private is not exposed; the helpers enforce all
-- checks when called directly). Internal helpers are executable only by their
-- owner (amo_app_writer), which is the role the four RPC helpers run as.
revoke all on function private.require_owner_id() from public, anon, authenticated, service_role;
revoke all on function private.build_review_snapshot(integer, timestamptz, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.wizard_draft_json(public.wizard_sessions) from public, anon, authenticated, service_role;
revoke all on function private.approved_project_json(uuid) from public, anon, authenticated, service_role;
revoke all on function private.start_wizard(uuid) from public, anon, authenticated, service_role;
revoke all on function private.save_wizard_step(uuid, integer, integer, jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.prepare_review(uuid, integer) from public, anon, authenticated, service_role;
revoke all on function private.approve_wizard(uuid, integer, integer) from public, anon, authenticated, service_role;

grant execute on function private.start_wizard(uuid) to authenticated;
grant execute on function private.save_wizard_step(uuid, integer, integer, jsonb, jsonb) to authenticated;
grant execute on function private.prepare_review(uuid, integer) to authenticated;
grant execute on function private.approve_wizard(uuid, integer, integer) to authenticated;

-- ===========================================================================
-- 5. Public SECURITY INVOKER wrappers (the only RPC surface for authenticated)
-- ===========================================================================
-- Thin forwarders: the SECURITY INVOKER wrapper runs as `authenticated`; the
-- private helper it calls is SECURITY DEFINER owned by amo_app_writer, so RLS
-- and the writer grants apply. The wrappers add no logic and no owner input.

create function public.start_wizard(p_session_id uuid default null)
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select private.start_wizard(p_session_id);
$$;

create function public.save_wizard_step(
  p_session_id uuid,
  p_step integer,
  p_expected_revision integer,
  p_answers jsonb,
  p_suggestions jsonb default null
)
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select private.save_wizard_step(p_session_id, p_step, p_expected_revision, p_answers, p_suggestions);
$$;

create function public.prepare_review(
  p_session_id uuid,
  p_expected_revision integer
)
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select private.prepare_review(p_session_id, p_expected_revision);
$$;

create function public.approve_wizard(
  p_session_id uuid,
  p_expected_revision integer,
  p_expected_reviewed_revision integer default null
)
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select private.approve_wizard(p_session_id, p_expected_revision, p_expected_reviewed_revision);
$$;

-- Explicit per-object revokes: Supabase's supabase_admin defaults can auto-grant
-- new public objects, so never rely on defaults for the exposed wrappers.
revoke all on function public.start_wizard(uuid) from public, anon, authenticated, service_role;
revoke all on function public.save_wizard_step(uuid, integer, integer, jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.prepare_review(uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.approve_wizard(uuid, integer, integer) from public, anon, authenticated, service_role;

grant execute on function public.start_wizard(uuid) to authenticated;
grant execute on function public.save_wizard_step(uuid, integer, integer, jsonb, jsonb) to authenticated;
grant execute on function public.prepare_review(uuid, integer) to authenticated;
grant execute on function public.approve_wizard(uuid, integer, integer) to authenticated;

-- ===========================================================================
-- 6. Documentation comments (introspection / handoff)
-- ===========================================================================
comment on function public.start_wizard(uuid) is
  'AMO-40 create-or-resume the caller''s wizard draft (p_session_id NULL resumes newest draft/review or creates one; a supplied free id creates with that id). Owner from JWT via private.current_owner_id(); returns a WizardDraft JSON. Errors: AMO01, AMO02, AMO05.';
comment on function public.save_wizard_step(uuid, integer, integer, jsonb, jsonb) is
  'AMO-40 save step 1-4 answers (+ optional separate AI suggestions) with optimistic revision check; bumps revision once per changed answer, clears/invalidates a frozen review on edits, rejects approved/abandoned. Errors: AMO01-AMO05, AMO07, AMO08.';
comment on function public.prepare_review(uuid, integer) is
  'AMO-40 freeze the review snapshot (accepted recommendations only) from saved answers, bump revision once, set status review and reviewed_revision = revision = snapshot.revision; idempotent at the frozen revision. Errors: AMO01-AMO04, AMO08, AMO09, AMO11.';
comment on function public.approve_wizard(uuid, integer, integer) is
  'AMO-41 explicit atomic approval: locks the reviewed session, creates project + phases + tasks from the frozen snapshot, marks the session approved; idempotent retry/concurrent approval returns the existing project; mismatched retries rejected. Errors: AMO01-AMO06, AMO10, AMO11.';
comment on function private.start_wizard(uuid) is
  'AMO-40 SECURITY DEFINER helper owned by amo_app_writer; call through public.start_wizard.';
comment on function private.save_wizard_step(uuid, integer, integer, jsonb, jsonb) is
  'AMO-40 SECURITY DEFINER helper owned by amo_app_writer; call through public.save_wizard_step.';
comment on function private.prepare_review(uuid, integer) is
  'AMO-40 SECURITY DEFINER helper owned by amo_app_writer; call through public.prepare_review.';
comment on function private.approve_wizard(uuid, integer, integer) is
  'AMO-41 SECURITY DEFINER helper owned by amo_app_writer; call through public.approve_wizard.';

-- ===========================================================================
-- 7. Ownership transfer to the NOLOGIN/NOBYPASSRLS writer
-- ===========================================================================
-- Done last, after every GRANT/REVOKE above, because once a helper is owned by
-- amo_app_writer the postgres runner cannot change its ACL without SET ROLE.
-- See the header for the platform finding: CREATE on `private` is granted only
-- for the ALTER OWNER step and revoked again afterwards; the temporary
-- membership for postgres is removed again, leaving supabase_admin's
-- pre-existing ADMIN grant intact. Both the CREATE privilege and the temporary
-- membership are transaction-local to this migration (rolled back on failure)
-- and re-applied idempotently on every replay.
grant create on schema private to amo_app_writer;
grant amo_app_writer to postgres;

alter function private.require_owner_id() owner to amo_app_writer;
alter function private.build_review_snapshot(integer, timestamptz, jsonb, jsonb, jsonb, jsonb) owner to amo_app_writer;
alter function private.wizard_draft_json(public.wizard_sessions) owner to amo_app_writer;
alter function private.approved_project_json(uuid) owner to amo_app_writer;
alter function private.start_wizard(uuid) owner to amo_app_writer;
alter function private.save_wizard_step(uuid, integer, integer, jsonb, jsonb) owner to amo_app_writer;
alter function private.prepare_review(uuid, integer) owner to amo_app_writer;
alter function private.approve_wizard(uuid, integer, integer) owner to amo_app_writer;

revoke amo_app_writer from postgres;
revoke create on schema private from amo_app_writer;

commit;
