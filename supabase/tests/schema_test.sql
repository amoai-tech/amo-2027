-- AMO-39 — structural catalog tests: tables, columns, constraints, indexes,
-- triggers, functions, grants and policies. Runs as the migration runner
-- (postgres); no rows are committed (all DDL fixtures run in this transaction
-- and ROLLBACK at the end).
BEGIN;
SELECT plan(50);

-- ---------------------------------------------------------------------------
-- Tables, ownership, RLS
-- ---------------------------------------------------------------------------
SELECT is(
  (SELECT array_agg(tablename::text ORDER BY tablename) FROM pg_tables WHERE schemaname = 'public'),
  ARRAY['ai_inference_usage', 'ai_model_call_usage', 'project_tasks', 'projects', 'roadmap_phases', 'strategy_workspaces', 'wizard_answers', 'wizard_sessions']::text[],
  'public contains the five AMO-39 application tables plus the AI request/call ledgers and strategy workspace draft'
);

SELECT is(
  (SELECT array_agg(DISTINCT tableowner::text) FROM pg_tables WHERE schemaname = 'public'),
  ARRAY['postgres']::text[],
  'all eight tables are owned by the migration runner (postgres)'
);

SELECT is(
  (SELECT count(*)::int FROM pg_tables WHERE schemaname = 'public' AND tableowner = 'amo_app_writer'),
  0,
  'amo_app_writer owns no tables (RLS cannot be bypassed by ownership)'
);

SELECT is(
  (SELECT count(*)::int
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND c.relrowsecurity AND c.relforcerowsecurity),
  8,
  'RLS is enabled and forced on all five AMO-39 tables, the AI ledgers and the strategy workspace draft'
);

-- ---------------------------------------------------------------------------
-- Columns (exact names and order; mapping to contracts)
-- ---------------------------------------------------------------------------
SELECT is(
  (SELECT array_agg(a.attname::text ORDER BY a.attnum)
     FROM pg_attribute a
    WHERE a.attrelid = 'public.wizard_sessions'::regclass AND a.attnum > 0 AND NOT a.attisdropped),
  ARRAY['id', 'owner_id', 'current_step', 'status', 'revision', 'schema_version',
        'reviewed_revision', 'review_snapshot', 'approved_at', 'created_at', 'updated_at']::text[],
  'wizard_sessions columns match the AMO-39 plan/contracts'
);

SELECT is(
  (SELECT array_agg(a.attname::text ORDER BY a.attnum)
     FROM pg_attribute a
    WHERE a.attrelid = 'public.wizard_answers'::regclass AND a.attnum > 0 AND NOT a.attisdropped),
  ARRAY['id', 'session_id', 'owner_id', 'step', 'answers', 'suggestions', 'created_at', 'updated_at']::text[],
  'wizard_answers columns match the AMO-39 plan/contracts'
);

SELECT is(
  (SELECT array_agg(a.attname::text ORDER BY a.attnum)
     FROM pg_attribute a
    WHERE a.attrelid = 'public.projects'::regclass AND a.attnum > 0 AND NOT a.attisdropped),
  ARRAY['id', 'owner_id', 'source_session_id', 'source_revision', 'name', 'status',
        'approved_brief', 'approved_at', 'created_at', 'updated_at']::text[],
  'projects columns match the AMO-39 plan/contracts'
);

SELECT is(
  (SELECT array_agg(a.attname::text ORDER BY a.attnum)
     FROM pg_attribute a
    WHERE a.attrelid = 'public.roadmap_phases'::regclass AND a.attnum > 0 AND NOT a.attisdropped),
  ARRAY['id', 'owner_id', 'project_id', 'position', 'title', 'target_date', 'status',
        'created_at', 'updated_at']::text[],
  'roadmap_phases columns match the AMO-39 plan/contracts'
);

SELECT is(
  (SELECT array_agg(a.attname::text ORDER BY a.attnum)
     FROM pg_attribute a
    WHERE a.attrelid = 'public.project_tasks'::regclass AND a.attnum > 0 AND NOT a.attisdropped),
  ARRAY['id', 'owner_id', 'phase_id', 'position', 'title', 'status', 'due_date',
        'completed_at', 'created_at', 'updated_at']::text[],
  'project_tasks columns match the AMO-39 plan/contracts'
);

-- ---------------------------------------------------------------------------
-- Primary keys, unique constraints and ownership foreign keys
-- ---------------------------------------------------------------------------
SELECT is(
  (SELECT count(*)::int
     FROM pg_constraint con JOIN pg_namespace n ON n.oid = con.connamespace
    WHERE n.nspname = 'public' AND con.contype = 'p' AND array_length(con.conkey, 1) = 1),
  8,
  'every public table has a single-column primary key'
);

SELECT is(
  (SELECT array_agg(con.conname::text ORDER BY con.conname)
     FROM pg_constraint con JOIN pg_namespace n ON n.oid = con.connamespace
    WHERE n.nspname = 'public' AND con.contype = 'u'),
  ARRAY['project_tasks_phase_position_key', 'projects_id_owner_key', 'projects_source_session_key',
        'roadmap_phases_id_owner_key', 'roadmap_phases_project_position_key',
        'wizard_answers_session_step_key', 'wizard_sessions_id_owner_key']::text[],
  'unique constraints cover id+owner pairs, one project per session, session+step and unique positions'
);

SELECT is(
  (SELECT count(*)::int
     FROM pg_constraint con JOIN pg_namespace n ON n.oid = con.connamespace
    WHERE n.nspname = 'public' AND con.contype = 'f'),
  12,
  'twelve foreign keys: eight owner_id -> auth.users (five AMO-39 tables plus the ledgers/workspace) plus four composite ownership FKs'
);

SELECT is(
  (SELECT count(*)::int
     FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND con.contype = 'f' AND con.confrelid = 'auth.users'::regclass),
  8,
  'every owner-scoped public table references auth.users(id) via owner_id'
);

SELECT is(
  (SELECT array_agg(pg_get_constraintdef(con.oid) ORDER BY con.conname)
     FROM pg_constraint con JOIN pg_namespace n ON n.oid = con.connamespace
    WHERE n.nspname = 'public' AND con.contype = 'f'
      AND con.conname IN ('wizard_answers_session_owner_fkey', 'projects_source_session_owner_fkey',
                          'roadmap_phases_project_owner_fkey', 'project_tasks_phase_owner_fkey')),
  ARRAY[
    'FOREIGN KEY (phase_id, owner_id) REFERENCES roadmap_phases(id, owner_id) ON DELETE RESTRICT',
    'FOREIGN KEY (source_session_id, owner_id) REFERENCES wizard_sessions(id, owner_id) ON DELETE RESTRICT',
    'FOREIGN KEY (project_id, owner_id) REFERENCES projects(id, owner_id) ON DELETE RESTRICT',
    'FOREIGN KEY (session_id, owner_id) REFERENCES wizard_sessions(id, owner_id) ON DELETE CASCADE'
  ]::text[],
  'composite (parent_id, owner_id) FKs enforce owner consistency; answers cascade for draft cleanup, approved rows restrict deletes'
);

-- ---------------------------------------------------------------------------
-- CHECK constraints and indexes
-- ---------------------------------------------------------------------------
SELECT is(
  (SELECT count(*)::int
     FROM pg_constraint con JOIN pg_namespace n ON n.oid = con.connamespace
    WHERE n.nspname = 'public' AND con.contype = 'c'),
  37,
  'CHECK constraints cover status enums, state pairing, positions, text bounds, JSON shape/revision/size and AI budget/workspace invariants'
);

SELECT ok(
  (SELECT pg_get_constraintdef(con.oid) FROM pg_constraint con
    WHERE con.conrelid = 'public.project_tasks'::regclass AND con.conname = 'project_tasks_completed_at_check')
    LIKE '%completed_at IS NOT NULL%',
  'project_tasks enforces completed_at iff status = done'
);

SELECT ok(
  (SELECT pg_get_constraintdef(con.oid) FROM pg_constraint con
    WHERE con.conrelid = 'public.wizard_sessions'::regclass AND con.conname = 'wizard_sessions_review_state_check')
    LIKE '%approved_at IS NOT NULL%'
  AND (SELECT pg_get_constraintdef(con.oid) FROM pg_constraint con
    WHERE con.conrelid = 'public.wizard_sessions'::regclass AND con.conname = 'wizard_sessions_review_state_check')
    LIKE '%reviewed_revision = revision%',
  'wizard_sessions enforces review/approval state, approved_at and reviewed_revision = revision'
);

SELECT is(
  (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'i'),
  27,
  'public has exactly the planned index set (8 PK + 7 unique + 12 query indexes)'
);

SELECT ok(
  pg_get_indexdef('public.wizard_sessions_owner_recent_idx'::regclass)
    LIKE '%(owner_id, updated_at DESC, id DESC) WHERE%',
  'resume-draft index is owner/recent and partial on draft/review'
);

SELECT ok(
  pg_get_indexdef('public.projects_owner_recent_idx'::regclass)
    LIKE '%(owner_id, updated_at DESC, id DESC)',
  'recent-project index is owner/updated/id'
);

SELECT ok(
  pg_get_indexdef('public.project_tasks_open_due_idx'::regclass)
    LIKE '%(owner_id, due_date, id) WHERE%',
  'open-due index covers todo/doing dated tasks per owner'
);

SELECT is(
  to_regclass('public.wizard_answers_owner_idx') IS NOT NULL
    AND to_regclass('public.roadmap_phases_owner_idx') IS NOT NULL
    AND to_regclass('public.wizard_sessions_owner_idx') IS NOT NULL
    AND to_regclass('public.project_tasks_owner_idx') IS NOT NULL,
  true,
  'plain owner-leading indexes exist on sessions, answers, phases and tasks'
);

-- ---------------------------------------------------------------------------
-- Triggers and private helper functions
-- ---------------------------------------------------------------------------
SELECT is(
  (SELECT array_agg(t.tgname::text ORDER BY t.tgname)
     FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND NOT t.tgisinternal),
  ARRAY['project_tasks_completed_at_trg', 'project_tasks_updated_at_trg', 'projects_updated_at_trg',
        'roadmap_phases_updated_at_trg', 'wizard_answers_updated_at_trg',
        'wizard_sessions_guard_immutable_trg', 'wizard_sessions_updated_at_trg']::text[],
  'only updated_at triggers (all five tables), the completed_at trigger (tasks) and the terminal-session guard exist'
);

SELECT is(
  (SELECT count(*)::int
     FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE NOT t.tgisinternal
      AND (position('revision' in lower(pg_get_functiondef(p.oid))) > 0
           OR position('wizard_sessions' in lower(pg_get_functiondef(p.oid))) > 0)),
  0,
  'trigger and guard functions never bump revision or query table rows'
);

SELECT is(
  (SELECT array_agg(p.proname::text ORDER BY p.proname)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private'),
  ARRAY['approve_wizard', 'approved_project_json', 'build_review_snapshot', 'current_owner_id',
        'get_strategy_workspace', 'guard_wizard_session_immutable', 'prepare_review', 'require_owner_id',
        'reserve_ai_inference', 'reserve_ai_model_call', 'save_strategy_workspace', 'save_wizard_step',
        'set_task_completed_at', 'set_updated_at', 'settle_ai_model_call', 'start_wizard', 'wizard_draft_json']::text[],
  'private holds the AMO-39 trigger/guard functions + claim reader, the AMO-40/41 RPC helpers, the AI budget helpers and the strategy workspace helpers'
);

SELECT is(
  (SELECT array_agg(p.proname::text ORDER BY p.proname)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     JOIN pg_roles r ON r.oid = p.proowner
    WHERE n.nspname = 'private' AND p.prosecdef AND r.rolname = 'amo_app_writer'),
  ARRAY['approve_wizard', 'get_strategy_workspace', 'prepare_review', 'reserve_ai_inference', 'reserve_ai_model_call', 'save_strategy_workspace', 'save_wizard_step', 'settle_ai_model_call', 'start_wizard']::text[],
  'AMO-40/41 and AMO-2027 SECURITY DEFINER helpers are all owned by amo_app_writer'
);

SELECT ok(
  (SELECT bool_and(array_to_string(p.proconfig, ',') LIKE '%search_path=%')
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private'),
  'every private function pins an empty search_path'
);

SELECT is(
  (SELECT count(*)::int
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private' AND p.proname IN ('set_updated_at', 'set_task_completed_at', 'guard_wizard_session_immutable')
      AND (has_function_privilege('anon', p.oid, 'EXECUTE')
           OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
           OR has_function_privilege('service_role', p.oid, 'EXECUTE')
           OR has_function_privilege('amo_app_writer', p.oid, 'EXECUTE'))),
  0,
  'trigger and guard functions are not executable by anon, authenticated, service_role or the writer'
);

SELECT ok(
  has_function_privilege('amo_app_writer', 'private.current_owner_id()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.current_owner_id()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'private.current_owner_id()', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'private.current_owner_id()', 'EXECUTE'),
  'writer claim reader is executable only by amo_app_writer'
);

-- ---------------------------------------------------------------------------
-- Grants: anon, authenticated, service_role, PUBLIC, writer
-- ---------------------------------------------------------------------------
SELECT is(
  (SELECT count(*)::int
     FROM unnest(ARRAY['public.wizard_sessions', 'public.wizard_answers', 'public.projects',
                       'public.roadmap_phases', 'public.project_tasks']) AS t(name)
    WHERE has_table_privilege('anon', t.name, 'SELECT') OR has_table_privilege('anon', t.name, 'INSERT')
       OR has_table_privilege('anon', t.name, 'UPDATE') OR has_table_privilege('anon', t.name, 'DELETE')
       OR has_table_privilege('anon', t.name, 'TRUNCATE')),
  0,
  'anon has no table privileges on any of the five tables'
);

SELECT is(
  (SELECT count(*)::int
     FROM unnest(ARRAY['public.wizard_sessions', 'public.wizard_answers', 'public.projects',
                       'public.roadmap_phases', 'public.project_tasks']) AS t(name)
    WHERE has_table_privilege('authenticated', t.name, 'SELECT')),
  5,
  'authenticated can SELECT all five tables'
);

SELECT is(
  (SELECT count(*)::int
     FROM unnest(ARRAY['public.wizard_sessions', 'public.wizard_answers', 'public.projects',
                       'public.roadmap_phases', 'public.project_tasks']) AS t(name)
    WHERE has_table_privilege('authenticated', t.name, 'INSERT')
       OR has_table_privilege('authenticated', t.name, 'UPDATE')
       OR has_table_privilege('authenticated', t.name, 'DELETE')
       OR has_table_privilege('authenticated', t.name, 'TRUNCATE')
       OR has_any_column_privilege('authenticated', t.name, 'UPDATE')),
  0,
  'authenticated has no INSERT/UPDATE/DELETE/TRUNCATE or column UPDATE privilege'
);

SELECT is(
  (SELECT count(*)::int
     FROM unnest(ARRAY['public.wizard_sessions', 'public.wizard_answers', 'public.projects',
                       'public.roadmap_phases', 'public.project_tasks']) AS t(name)
    WHERE has_table_privilege('service_role', t.name, 'SELECT') OR has_table_privilege('service_role', t.name, 'INSERT')
       OR has_table_privilege('service_role', t.name, 'UPDATE') OR has_table_privilege('service_role', t.name, 'DELETE')
       OR has_table_privilege('service_role', t.name, 'TRUNCATE')),
  0,
  'service_role has no direct table grants (service credentials bypass RLS and are not used in user paths)'
);

SELECT ok(
  NOT EXISTS (
    SELECT 1
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
           LATERAL aclexplode(c.relacl) a
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.grantee = 0
  )
  AND NOT EXISTS (
    SELECT 1
      FROM pg_attribute att JOIN pg_class c ON c.oid = att.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace,
           LATERAL aclexplode(att.attacl) a
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND att.attnum > 0 AND NOT att.attisdropped AND a.grantee = 0
  ),
  'PUBLIC holds no table or column ACL entries on the five tables'
);

SELECT ok(
  (SELECT bool_and(has_table_privilege('amo_app_writer', t.name, 'SELECT')
                   AND has_table_privilege('amo_app_writer', t.name, 'INSERT')
                   AND NOT has_table_privilege('amo_app_writer', t.name, 'UPDATE')
                   AND NOT has_table_privilege('amo_app_writer', t.name, 'DELETE')
                   AND NOT has_table_privilege('amo_app_writer', t.name, 'TRUNCATE'))
     FROM unnest(ARRAY['public.wizard_sessions', 'public.wizard_answers', 'public.projects',
                       'public.roadmap_phases', 'public.project_tasks']) AS t(name)),
  'amo_app_writer can SELECT/INSERT all five tables, with no table-level UPDATE, DELETE or TRUNCATE'
);

SELECT is(
  (SELECT array_agg(att.attname::text ORDER BY att.attname)
     FROM pg_attribute att
    WHERE att.attrelid = 'public.wizard_sessions'::regclass AND att.attnum > 0 AND NOT att.attisdropped
      AND has_column_privilege('amo_app_writer', att.attrelid, att.attname, 'UPDATE')),
  ARRAY['approved_at', 'current_step', 'review_snapshot', 'reviewed_revision', 'revision', 'status', 'updated_at']::text[],
  'writer session UPDATE is limited to wizard progress/review columns (id, owner, schema_version, created_at immutable)'
);

SELECT is(
  (SELECT array_agg(att.attname::text ORDER BY att.attname)
     FROM pg_attribute att
    WHERE att.attrelid = 'public.wizard_answers'::regclass AND att.attnum > 0 AND NOT att.attisdropped
      AND has_column_privilege('amo_app_writer', att.attrelid, att.attname, 'UPDATE')),
  ARRAY['answers', 'suggestions', 'updated_at']::text[],
  'writer answer UPDATE is limited to answers/suggestions/updated_at (session_id, step, owner immutable)'
);

SELECT is(
  (SELECT array_agg(att.attname::text ORDER BY att.attname)
     FROM pg_attribute att
    WHERE att.attrelid = 'public.projects'::regclass AND att.attnum > 0 AND NOT att.attisdropped
      AND has_column_privilege('amo_app_writer', att.attrelid, att.attname, 'UPDATE')),
  ARRAY['status', 'updated_at']::text[],
  'writer project UPDATE is limited to status/updated_at; approved_brief, name, source_* and approved_at are immutable'
);

SELECT is(
  (SELECT array_agg(att.attname::text ORDER BY att.attname)
     FROM pg_attribute att
    WHERE att.attrelid = 'public.roadmap_phases'::regclass AND att.attnum > 0 AND NOT att.attisdropped
      AND has_column_privilege('amo_app_writer', att.attrelid, att.attname, 'UPDATE')),
  ARRAY['status', 'updated_at']::text[],
  'writer phase UPDATE is limited to status/updated_at (position, title, target_date, project immutable)'
);

SELECT is(
  (SELECT array_agg(att.attname::text ORDER BY att.attname)
     FROM pg_attribute att
    WHERE att.attrelid = 'public.project_tasks'::regclass AND att.attnum > 0 AND NOT att.attisdropped
      AND has_column_privilege('amo_app_writer', att.attrelid, att.attname, 'UPDATE')),
  ARRAY['completed_at', 'status', 'updated_at']::text[],
  'writer task UPDATE is limited to status/completed_at/updated_at (position, title, due_date, phase immutable)'
);

SELECT ok(
  NOT has_schema_privilege('amo_app_writer', 'auth', 'USAGE')
  AND NOT has_table_privilege('amo_app_writer', 'auth.users', 'SELECT')
  AND has_schema_privilege('amo_app_writer', 'private', 'USAGE'),
  'writer has no access to auth (the auth schema USAGE grant is impossible for the postgres runner; private.current_owner_id() is the claim reader)'
);

-- ---------------------------------------------------------------------------
-- RLS policies
-- ---------------------------------------------------------------------------
SELECT is(
  (SELECT count(*)::int FROM pg_policies WHERE schemaname = 'public'),
  28,
  '28 policies exist: AMO-39 authenticated SELECT policies plus writer policies for the tables, ledgers and workspace draft'
);

SELECT is(
  (SELECT count(*)::int
     FROM pg_policies p
    WHERE p.schemaname = 'public'
      AND EXISTS (SELECT 1 FROM unnest(p.roles) r WHERE r IN ('anon', 'public'))),
  0,
  'no policy targets anon or PUBLIC'
);

SELECT is(
  (SELECT count(*)::int FROM pg_policies WHERE schemaname = 'public'
    AND 'authenticated' = ANY(roles) AND cmd = 'SELECT'),
  5,
  'authenticated has exactly one SELECT policy per table'
);

SELECT is(
  (SELECT count(*)::int FROM pg_policies WHERE schemaname = 'public'
    AND 'authenticated' = ANY(roles) AND cmd <> 'SELECT'),
  0,
  'authenticated has no INSERT/UPDATE/DELETE policy'
);

SELECT is(
  (SELECT count(*)::int FROM pg_policies WHERE schemaname = 'public'
    AND 'authenticated' = ANY(roles) AND qual LIKE '%auth.uid()%'),
  5,
  'authenticated policies read owner_id = (select auth.uid())'
);

SELECT is(
  (SELECT count(*)::int FROM pg_policies WHERE schemaname = 'public'
    AND 'amo_app_writer' = ANY(roles)),
  23,
  'amo_app_writer has SELECT/INSERT/UPDATE policies on every AMO-39 table, both ledgers and the workspace draft'
);

SELECT is(
  (SELECT array_agg(DISTINCT cmd::text ORDER BY cmd::text) FROM pg_policies
    WHERE schemaname = 'public' AND 'amo_app_writer' = ANY(roles)),
  ARRAY['INSERT', 'SELECT', 'UPDATE']::text[],
  'writer has no DELETE policy'
);

SELECT is(
  (SELECT count(*)::int FROM pg_policies
    WHERE schemaname = 'public' AND 'amo_app_writer' = ANY(roles)
      AND coalesce(qual, '') NOT LIKE '%current_owner_id()%'
      AND coalesce(with_check, '') NOT LIKE '%current_owner_id()%'),
  0,
  'every writer policy enforces the owner claim (private.current_owner_id())'
);

SELECT is(
  (SELECT count(*)::int FROM pg_policies
    WHERE schemaname = 'public'
      AND coalesce(qual, '') NOT LIKE '%owner_id%'
      AND coalesce(with_check, '') NOT LIKE '%owner_id%'),
  0,
  'no policy is a role-only policy without an ownership predicate'
);

SELECT * FROM finish();
ROLLBACK;
