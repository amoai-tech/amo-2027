-- AMO-39 — roadmap_phases: owner-only reads, phase/task ordering uniqueness,
-- structural-field immutability, status progression and composite ownership FK.
BEGIN;
SELECT plan(30);

grant amo_app_writer to postgres;
grant usage on schema extensions to amo_app_writer;

INSERT INTO public.wizard_sessions
  (id, owner_id, current_step, status, revision, reviewed_revision, review_snapshot, approved_at)
VALUES
  ('a1000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 4, 'approved', 3, 3, '{"schemaVersion":1,"revision":3}', '2026-12-23T00:00:00Z'),
  ('a1000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', 4, 'approved', 1, 1, '{"schemaVersion":1,"revision":1}', '2026-12-23T00:00:00Z'),
  ('b1000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000002', 4, 'approved', 1, 1, '{"schemaVersion":1,"revision":1}', '2026-12-23T00:00:00Z');

INSERT INTO public.projects (id, owner_id, source_session_id, source_revision, name, approved_brief)
VALUES
  ('a2000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003', 3, 'A Project', '{"schemaVersion":1,"revision":3}'),
  ('a2000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000009', 1, 'A Empty Project', '{"schemaVersion":1,"revision":1}'),
  ('b2000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000003', 1, 'B Project', '{"schemaVersion":1,"revision":1}');

INSERT INTO public.roadmap_phases (id, owner_id, project_id, position, title, target_date, status, updated_at)
VALUES
  ('a3000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 1, 'Phase One', '2027-01-31', 'planned', '2000-01-01T00:00:00Z'),
  ('a3000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 2, 'Phase Two', NULL, 'planned', '2000-01-01T00:00:00Z'),
  ('b3000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'b2000000-0000-4000-8000-000000000001', 1, 'B Phase', NULL, 'planned', '2000-01-01T00:00:00Z');

-- --- anon ----------------------------------------------------------------
SET LOCAL ROLE anon;
SELECT throws_ok('SELECT count(*) FROM public.roadmap_phases', '42501', NULL,
  'anon cannot SELECT roadmap_phases');
RESET ROLE;

-- --- authenticated reads / no DML ----------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.roadmap_phases), 2, 'A sees only its own phases');
SELECT is((SELECT count(*)::int FROM public.roadmap_phases WHERE id = 'b3000000-0000-4000-8000-000000000001'), 0,
  'A cannot see B''s phase even with the exact id');
SELECT throws_ok($$ INSERT INTO public.roadmap_phases (owner_id, project_id, position, title)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002', 1, 'x') $$,
  '42501', NULL, 'authenticated cannot INSERT phases');
SELECT throws_ok($$ UPDATE public.roadmap_phases SET status = 'in_progress' WHERE id = 'a3000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'authenticated cannot UPDATE phases');
SELECT throws_ok($$ DELETE FROM public.roadmap_phases WHERE id = 'a3000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'authenticated cannot DELETE phases');
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.roadmap_phases), 1, 'B sees only its own phase');
SELECT is((SELECT count(*)::int FROM public.roadmap_phases WHERE id = 'a3000000-0000-4000-8000-000000000001'), 0,
  'B cannot see A''s phase even with the exact id');
RESET ROLE;

-- --- writer A: status progression, structural immutability ---------------
SET LOCAL ROLE amo_app_writer;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';

UPDATE public.roadmap_phases SET status = 'in_progress' WHERE id = 'a3000000-0000-4000-8000-000000000001';
SELECT ok(
  (SELECT status = 'in_progress' AND updated_at = now() FROM public.roadmap_phases WHERE id = 'a3000000-0000-4000-8000-000000000001'),
  'writer A can move a phase to in_progress and updated_at refreshes');
UPDATE public.roadmap_phases SET status = 'complete' WHERE id = 'a3000000-0000-4000-8000-000000000001';
SELECT is((SELECT status FROM public.roadmap_phases WHERE id = 'a3000000-0000-4000-8000-000000000001'), 'complete',
  'writer A can complete a phase');

SELECT throws_ok($$ UPDATE public.roadmap_phases SET title = 'Renamed' WHERE id = 'a3000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot rewrite phase title');
SELECT throws_ok($$ UPDATE public.roadmap_phases SET position = 3 WHERE id = 'a3000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot rewrite phase position');
SELECT throws_ok($$ UPDATE public.roadmap_phases SET target_date = '2027-12-31' WHERE id = 'a3000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot rewrite phase target_date');
SELECT throws_ok($$ UPDATE public.roadmap_phases SET project_id = 'a2000000-0000-4000-8000-000000000002' WHERE id = 'a3000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot move a phase to another project');
SELECT throws_ok($$ UPDATE public.roadmap_phases SET owner_id = 'b0000000-0000-4000-8000-000000000002' WHERE id = 'a3000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot reassign phase owner_id');
SELECT throws_ok($$ DELETE FROM public.roadmap_phases WHERE id = 'a3000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer has no DELETE grant on roadmap_phases');

-- Insert positions 1..3 are allowed; 4 and duplicates are rejected.
INSERT INTO public.roadmap_phases (id, owner_id, project_id, position, title)
VALUES ('a3000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001',
        'a2000000-0000-4000-8000-000000000001', 3, 'Phase Three');
SELECT is((SELECT count(*)::int FROM public.roadmap_phases WHERE project_id = 'a2000000-0000-4000-8000-000000000001'), 3,
  'writer A can insert the third phase position');
SELECT throws_ok($$ INSERT INTO public.roadmap_phases (owner_id, project_id, position, title)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 4, 'Phase Four') $$,
  '23514', NULL, 'phase position above 3 is rejected');
SELECT throws_ok($$ INSERT INTO public.roadmap_phases (owner_id, project_id, position, title)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 1, 'Duplicate Position') $$,
  '23505', NULL, 'duplicate phase position within a project is rejected');

-- Cross-owner inserts fail the composite FK.
SELECT throws_ok($$ INSERT INTO public.roadmap_phases (owner_id, project_id, position, title)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', 2, 'Forged Phase') $$,
  '23503', NULL, 'writer A cannot insert a phase under B''s project (composite FK)');

SELECT is((SELECT count(*)::int FROM public.roadmap_phases WHERE owner_id = 'b0000000-0000-4000-8000-000000000002'), 0,
  'writer A cannot read B''s phases');

-- --- writer B: cross-owner writes blocked --------------------------------
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT throws_ok($$ INSERT INTO public.roadmap_phases (owner_id, project_id, position, title)
  VALUES ('b0000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000002', 1, 'Forged Phase') $$,
  '23503', NULL, 'writer B cannot insert a phase under A''s project (composite FK)');
WITH u AS (
  UPDATE public.roadmap_phases SET status = 'complete' WHERE id = 'a3000000-0000-4000-8000-000000000001' RETURNING 1
)
SELECT is((SELECT count(*)::int FROM u), 0, 'writer B cannot update A''s phase');
RESET ROLE;

-- --- constraints + destructive guards (as postgres) ----------------------
SELECT throws_ok($$ INSERT INTO public.roadmap_phases (owner_id, project_id, position, title)
  VALUES ('b0000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000002', 1, 'Forged Phase') $$,
  '23503', NULL, 'forged phase owned by B under A''s project fails the composite FK');
SELECT throws_ok($$ INSERT INTO public.roadmap_phases (owner_id, project_id, position, title)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', 2, 'Forged Phase') $$,
  '23503', NULL, 'forged phase owned by A under B''s project fails the composite FK');
SELECT throws_ok($$ INSERT INTO public.roadmap_phases (owner_id, project_id, position, title, status)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002', 1, 'Bad Status', 'bogus') $$,
  '23514', NULL, 'phase status must be planned/in_progress/complete');
SELECT throws_ok($$ INSERT INTO public.roadmap_phases (owner_id, project_id, position, title)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002', 0, 'Zero Position') $$,
  '23514', NULL, 'phase position below 1 is rejected');
SELECT throws_ok($$ INSERT INTO public.roadmap_phases (owner_id, project_id, position, title)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002', 2, '') $$,
  '23514', NULL, 'empty phase title is rejected');
SELECT throws_ok($$ INSERT INTO public.roadmap_phases (owner_id, project_id, position, title)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002', 2, repeat('t', 201)) $$,
  '23514', NULL, 'phase title over 200 characters is rejected');
SELECT throws_ok($$ DELETE FROM public.projects WHERE id = 'b2000000-0000-4000-8000-000000000001' $$,
  '23503', NULL, 'deleting a project with phases is restricted');

SELECT * FROM finish();
ROLLBACK;
