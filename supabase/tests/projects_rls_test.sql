-- AMO-39 — projects: owner-only reads, approved-brief immutability, status
-- progression, unique source_session_id and composite ownership FK.
BEGIN;
SELECT plan(35);

grant amo_app_writer to postgres;
grant usage on schema extensions to amo_app_writer;

INSERT INTO public.wizard_sessions
  (id, owner_id, current_step, status, revision, reviewed_revision, review_snapshot, approved_at)
VALUES
  ('a1000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 4, 'approved', 3, 3, '{"schemaVersion":1,"revision":3}', '2026-12-23T00:00:00Z'),
  ('a1000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', 4, 'approved', 1, 1, '{"schemaVersion":1,"revision":1}', '2026-12-23T00:00:00Z'),
  ('a1000000-0000-4000-8000-000000000010', 'a0000000-0000-4000-8000-000000000001', 4, 'approved', 1, 1, '{"schemaVersion":1,"revision":1}', '2026-12-23T00:00:00Z'),
  ('b1000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000002', 4, 'approved', 1, 1, '{"schemaVersion":1,"revision":1}', '2026-12-23T00:00:00Z');

INSERT INTO public.projects (id, owner_id, source_session_id, source_revision, name, approved_brief, approved_at, updated_at)
VALUES
  ('a2000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001',
   'a1000000-0000-4000-8000-000000000003', 3, 'A Approved Project', '{"schemaVersion":1,"revision":3}', '2026-12-23T00:00:00Z', '2000-01-01T00:00:00Z'),
  ('b2000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002',
   'b1000000-0000-4000-8000-000000000003', 1, 'B Approved Project', '{"schemaVersion":1,"revision":1}', '2026-12-23T00:00:00Z', '2000-01-01T00:00:00Z');

-- --- anon ----------------------------------------------------------------
SET LOCAL ROLE anon;
SELECT throws_ok('SELECT count(*) FROM public.projects', '42501', NULL,
  'anon cannot SELECT projects');
RESET ROLE;

-- --- authenticated reads / no DML ----------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.projects), 1, 'A sees only its own project');
SELECT is((SELECT count(*)::int FROM public.projects WHERE id = 'b2000000-0000-4000-8000-000000000001'), 0,
  'A cannot see B''s project even with the exact id');
SELECT throws_ok($$ INSERT INTO public.projects (owner_id, source_session_id, source_revision, name, approved_brief)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000009', 1, 'x', '{"revision":1}') $$,
  '42501', NULL, 'authenticated cannot INSERT projects');
SELECT throws_ok($$ UPDATE public.projects SET status = 'paused' WHERE id = 'a2000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'authenticated cannot UPDATE projects');
SELECT throws_ok($$ DELETE FROM public.projects WHERE id = 'a2000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'authenticated cannot DELETE projects');
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.projects), 1, 'B sees only its own project');
SELECT is((SELECT count(*)::int FROM public.projects WHERE id = 'a2000000-0000-4000-8000-000000000001'), 0,
  'B cannot see A''s project even with the exact id');
RESET ROLE;

-- --- writer A: mutable status only ---------------------------------------
SET LOCAL ROLE amo_app_writer;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';

UPDATE public.projects SET status = 'paused' WHERE id = 'a2000000-0000-4000-8000-000000000001';
SELECT ok(
  (SELECT status = 'paused' AND updated_at = now() FROM public.projects WHERE id = 'a2000000-0000-4000-8000-000000000001'),
  'writer A can move project status and updated_at refreshes');
SELECT is(
  (SELECT approved_brief FROM public.projects WHERE id = 'a2000000-0000-4000-8000-000000000001'),
  '{"schemaVersion":1,"revision":3}'::jsonb,
  'approved_brief is unchanged by a status update');

UPDATE public.projects SET status = 'complete' WHERE id = 'a2000000-0000-4000-8000-000000000001';
UPDATE public.projects SET status = 'archived' WHERE id = 'a2000000-0000-4000-8000-000000000001';
SELECT is((SELECT status FROM public.projects WHERE id = 'a2000000-0000-4000-8000-000000000001'), 'archived',
  'writer A can progress a project through complete to archived');

-- Frozen/approved fields are not in the writer UPDATE grant.
SELECT throws_ok($$ UPDATE public.projects SET approved_brief = '{"schemaVersion":1,"revision":3,"tampered":true}' WHERE id = 'a2000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot rewrite approved_brief');
SELECT throws_ok($$ UPDATE public.projects SET name = 'Renamed' WHERE id = 'a2000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot rewrite project name');
SELECT throws_ok($$ UPDATE public.projects SET source_revision = 99 WHERE id = 'a2000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot rewrite source_revision');
SELECT throws_ok($$ UPDATE public.projects SET source_session_id = 'a1000000-0000-4000-8000-000000000009' WHERE id = 'a2000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot rewrite source_session_id');
SELECT throws_ok($$ UPDATE public.projects SET approved_at = now() WHERE id = 'a2000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot rewrite approved_at');
SELECT throws_ok($$ UPDATE public.projects SET owner_id = 'b0000000-0000-4000-8000-000000000002' WHERE id = 'a2000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot reassign project owner_id');
SELECT throws_ok($$ UPDATE public.projects SET status = 'active', approved_brief = '{"schemaVersion":1,"revision":3,"tampered":true}' WHERE id = 'a2000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot smuggle an approved_brief rewrite alongside a status change');
SELECT ok(
  (SELECT status = 'archived' AND approved_brief = '{"schemaVersion":1,"revision":3}'::jsonb
     FROM public.projects WHERE id = 'a2000000-0000-4000-8000-000000000001'),
  'failed mixed update leaves status and approved_brief untouched');
SELECT throws_ok($$ DELETE FROM public.projects WHERE id = 'a2000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer has no DELETE grant on projects');

-- Allowed insert for a fresh owned approved session; duplicate source is rejected.
INSERT INTO public.projects (id, owner_id, source_session_id, source_revision, name, approved_brief)
VALUES ('a2000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001',
        'a1000000-0000-4000-8000-000000000009', 1, 'A Second Project', '{"schemaVersion":1,"revision":1}');
SELECT is((SELECT count(*)::int FROM public.projects WHERE source_session_id = 'a1000000-0000-4000-8000-000000000009'), 1,
  'writer A can insert one project for an owned approved session');
SELECT throws_ok($$ INSERT INTO public.projects (owner_id, source_session_id, source_revision, name, approved_brief)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000009', 1, 'Duplicate', '{"revision":1}') $$,
  '23505', NULL, 'a second project for the same source session is rejected (idempotent approval key)');

-- Cross-owner update with A's claims is filtered out.
WITH u AS (
  UPDATE public.projects SET status = 'paused' WHERE id = 'b2000000-0000-4000-8000-000000000001' RETURNING 1
)
SELECT is((SELECT count(*)::int FROM u), 0, 'writer A cannot update B''s project');

-- --- writer B: cross-owner insert fails the composite FK -----------------
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT throws_ok($$ INSERT INTO public.projects (owner_id, source_session_id, source_revision, name, approved_brief)
  VALUES ('b0000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000010', 1, 'Forged', '{"revision":1}') $$,
  '23503', NULL, 'writer B cannot create a project for A''s approved session (composite FK)');
WITH u AS (
  UPDATE public.projects SET status = 'paused' WHERE id = 'a2000000-0000-4000-8000-000000000001' RETURNING 1
)
SELECT is((SELECT count(*)::int FROM u), 0, 'writer B cannot update A''s project');
RESET ROLE;

-- --- constraints + destructive guards (as postgres) ----------------------
SELECT throws_ok($$ INSERT INTO public.projects (owner_id, source_session_id, source_revision, name, approved_brief)
  VALUES ('b0000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000010', 1, 'Forged', '{"revision":1}') $$,
  '23503', NULL, 'forged project owned by B under A''s session fails the composite FK');
SELECT throws_ok($$ INSERT INTO public.projects (owner_id, source_session_id, source_revision, name, approved_brief)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000010', 2, 'Mismatch', '{"revision":1}') $$,
  '23514', NULL, 'approved_brief.revision must equal source_revision');
SELECT throws_ok($$ INSERT INTO public.projects (owner_id, source_session_id, source_revision, name, approved_brief)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000010', 1, '', '{"revision":1}') $$,
  '23514', NULL, 'empty project name is rejected');
SELECT throws_ok($$ INSERT INTO public.projects (owner_id, source_session_id, source_revision, name, approved_brief)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000010', 1, '   ', '{"revision":1}') $$,
  '23514', NULL, 'whitespace-only project name is rejected');
SELECT throws_ok($$ INSERT INTO public.projects (owner_id, source_session_id, source_revision, name, approved_brief)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000010', 1, repeat('n', 201), '{"revision":1}') $$,
  '23514', NULL, 'project name over 200 characters is rejected');
SELECT throws_ok($$ INSERT INTO public.projects (owner_id, source_session_id, source_revision, name, status, approved_brief)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000010', 1, 'Bad Status', 'bogus', '{"revision":1}') $$,
  '23514', NULL, 'project status must be active/paused/complete/archived');
SELECT throws_ok($$ INSERT INTO public.projects (owner_id, source_session_id, source_revision, name, approved_brief)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000010', 1, 'Bad Brief', '[]'::jsonb) $$,
  '23514', NULL, 'approved_brief must be a JSON object');
SELECT throws_ok($$ INSERT INTO public.projects (owner_id, source_session_id, source_revision, name, approved_brief)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000010', -1, 'Negative Revision', '{"revision":-1}') $$,
  '23514', NULL, 'negative source_revision is rejected');
SELECT throws_ok($$ DELETE FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000003' $$,
  '23503', NULL, 'deleting an approved session is restricted by its project');

-- Owner A now sees both own projects, never B's.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.projects), 2,
  'owner A sees both own projects and never B''s through the authenticated read path');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
