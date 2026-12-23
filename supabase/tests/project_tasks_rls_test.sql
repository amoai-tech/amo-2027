-- AMO-39 — project_tasks: owner-only reads, task status/completion trigger,
-- completed_at iff done, structural immutability, unique positions, open-due
-- index shape and composite ownership FK.
BEGIN;
SELECT plan(35);

grant amo_app_writer to postgres;
grant usage on schema extensions to amo_app_writer;

INSERT INTO public.wizard_sessions
  (id, owner_id, current_step, status, revision, reviewed_revision, review_snapshot, approved_at)
VALUES
  ('a1000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 4, 'approved', 3, 3, '{"schemaVersion":1,"revision":3}', '2026-12-23T00:00:00Z'),
  ('b1000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000002', 4, 'approved', 1, 1, '{"schemaVersion":1,"revision":1}', '2026-12-23T00:00:00Z');

INSERT INTO public.projects (id, owner_id, source_session_id, source_revision, name, approved_brief)
VALUES
  ('a2000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003', 3, 'A Project', '{"schemaVersion":1,"revision":3}'),
  ('b2000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000003', 1, 'B Project', '{"schemaVersion":1,"revision":1}');

INSERT INTO public.roadmap_phases (id, owner_id, project_id, position, title)
VALUES
  ('a3000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 1, 'A Phase One'),
  ('a3000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 2, 'A Phase Two'),
  ('b3000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'b2000000-0000-4000-8000-000000000001', 1, 'B Phase One');

INSERT INTO public.project_tasks (id, owner_id, phase_id, position, title, status, due_date, completed_at, updated_at)
VALUES
  ('a4000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 1, 'A Task 1', 'todo', '2027-01-15', NULL, '2000-01-01T00:00:00Z'),
  ('a4000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 2, 'A Task 2', 'doing', NULL, NULL, '2000-01-01T00:00:00Z'),
  ('a4000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000002', 1, 'A Task 3', 'done', NULL, '2026-12-20T00:00:00Z', '2000-01-01T00:00:00Z'),
  ('b4000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'b3000000-0000-4000-8000-000000000001', 1, 'B Task 1', 'todo', '2027-02-01', NULL, '2000-01-01T00:00:00Z');

-- --- anon ----------------------------------------------------------------
SET LOCAL ROLE anon;
SELECT throws_ok('SELECT count(*) FROM public.project_tasks', '42501', NULL,
  'anon cannot SELECT project_tasks');
RESET ROLE;

-- --- authenticated reads / no DML ----------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.project_tasks), 3, 'A sees only its own three tasks');
SELECT is((SELECT count(*)::int FROM public.project_tasks WHERE id = 'b4000000-0000-4000-8000-000000000001'), 0,
  'A cannot see B''s task even with the exact id');
SELECT throws_ok($$ INSERT INTO public.project_tasks (owner_id, phase_id, position, title)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 3, 'x') $$,
  '42501', NULL, 'authenticated cannot INSERT tasks');
SELECT throws_ok($$ UPDATE public.project_tasks SET status = 'done' WHERE id = 'a4000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'authenticated cannot UPDATE tasks');
SELECT throws_ok($$ DELETE FROM public.project_tasks WHERE id = 'a4000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'authenticated cannot DELETE tasks');
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.project_tasks), 1, 'B sees only its own task');
SELECT is((SELECT count(*)::int FROM public.project_tasks WHERE id = 'a4000000-0000-4000-8000-000000000001'), 0,
  'B cannot see A''s task even with the exact id');
RESET ROLE;

-- --- writer A: structural immutability + completed_at trigger ------------
SET LOCAL ROLE amo_app_writer;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';

SELECT throws_ok($$ UPDATE public.project_tasks SET title = 'Renamed' WHERE id = 'a4000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot rewrite task title');
SELECT throws_ok($$ UPDATE public.project_tasks SET position = 5 WHERE id = 'a4000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot rewrite task position');
SELECT throws_ok($$ UPDATE public.project_tasks SET due_date = '2027-12-31' WHERE id = 'a4000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot rewrite task due_date');
SELECT throws_ok($$ UPDATE public.project_tasks SET phase_id = 'a3000000-0000-4000-8000-000000000002' WHERE id = 'a4000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot move a task to another phase');
SELECT throws_ok($$ UPDATE public.project_tasks SET owner_id = 'b0000000-0000-4000-8000-000000000002' WHERE id = 'a4000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot reassign task owner_id');
SELECT throws_ok($$ DELETE FROM public.project_tasks WHERE id = 'a4000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer has no DELETE grant on project_tasks');

-- todo -> doing: no completion timestamp, updated_at refreshes.
UPDATE public.project_tasks SET status = 'doing' WHERE id = 'a4000000-0000-4000-8000-000000000001';
SELECT ok(
  (SELECT status = 'doing' AND completed_at IS NULL AND updated_at = now()
     FROM public.project_tasks WHERE id = 'a4000000-0000-4000-8000-000000000001'),
  'todo -> doing leaves completed_at NULL and refreshes updated_at');
-- doing -> done: completion clock starts at now().
UPDATE public.project_tasks SET status = 'done' WHERE id = 'a4000000-0000-4000-8000-000000000001';
SELECT ok(
  (SELECT status = 'done' AND completed_at = now() AND updated_at = now()
     FROM public.project_tasks WHERE id = 'a4000000-0000-4000-8000-000000000001'),
  'doing -> done stamps completed_at with now()');
-- done -> doing: completion timestamp is cleared.
UPDATE public.project_tasks SET status = 'doing' WHERE id = 'a4000000-0000-4000-8000-000000000001';
SELECT ok(
  (SELECT status = 'doing' AND completed_at IS NULL
     FROM public.project_tasks WHERE id = 'a4000000-0000-4000-8000-000000000001'),
  'done -> doing clears completed_at');
-- done -> done preserves the original completion timestamp and refreshes updated_at.
UPDATE public.project_tasks SET status = 'done' WHERE id = 'a4000000-0000-4000-8000-000000000003';
SELECT ok(
  (SELECT status = 'done' AND completed_at = '2026-12-20T00:00:00Z'::timestamptz AND updated_at = now()
     FROM public.project_tasks WHERE id = 'a4000000-0000-4000-8000-000000000003'),
  'done -> done preserves the original completed_at and refreshes updated_at');
-- doing -> canceled: no completion timestamp.
UPDATE public.project_tasks SET status = 'canceled' WHERE id = 'a4000000-0000-4000-8000-000000000001';
SELECT ok(
  (SELECT status = 'canceled' AND completed_at IS NULL
     FROM public.project_tasks WHERE id = 'a4000000-0000-4000-8000-000000000001'),
  'doing -> canceled leaves completed_at NULL');

-- Writer insert allowed at a free position; cross-owner update filtered out.
INSERT INTO public.project_tasks (id, owner_id, phase_id, position, title, status)
VALUES ('a4000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001',
        'a3000000-0000-4000-8000-000000000002', 4, 'A Task 4', 'todo');
SELECT is((SELECT count(*)::int FROM public.project_tasks WHERE id = 'a4000000-0000-4000-8000-000000000004'), 1,
  'writer A can insert an owned task');
WITH u AS (
  UPDATE public.project_tasks SET status = 'done' WHERE id = 'b4000000-0000-4000-8000-000000000001' RETURNING 1
)
SELECT is((SELECT count(*)::int FROM u), 0, 'writer A cannot update B''s task');
SELECT is((SELECT count(*)::int FROM public.project_tasks WHERE owner_id = 'b0000000-0000-4000-8000-000000000002'), 0,
  'writer A cannot read B''s tasks');

-- --- writer B: cross-owner writes blocked --------------------------------
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
WITH u AS (
  UPDATE public.project_tasks SET status = 'done' WHERE id = 'a4000000-0000-4000-8000-000000000002' RETURNING 1
)
SELECT is((SELECT count(*)::int FROM u), 0, 'writer B cannot update A''s task');
SELECT throws_ok($$ INSERT INTO public.project_tasks (owner_id, phase_id, position, title)
  VALUES ('b0000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000001', 3, 'Forged Task') $$,
  '23503', NULL, 'writer B cannot insert a task under A''s phase (composite FK)');
RESET ROLE;

-- --- trigger + CHECK behavior (as postgres) ------------------------------
SELECT throws_ok($$ INSERT INTO public.project_tasks (owner_id, phase_id, position, title)
  VALUES ('b0000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000001', 3, 'Forged Task') $$,
  '23503', NULL, 'forged task owned by B under A''s phase fails the composite FK');

INSERT INTO public.project_tasks (id, owner_id, phase_id, position, title, status)
VALUES ('a4000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001',
        'a3000000-0000-4000-8000-000000000002', 2, 'Inserted Done', 'done');
SELECT is(
  (SELECT completed_at IS NOT NULL FROM public.project_tasks WHERE id = 'a4000000-0000-4000-8000-000000000005'),
  true,
  'inserting a done task without completed_at lets the trigger stamp now()');

INSERT INTO public.project_tasks (id, owner_id, phase_id, position, title, status, completed_at)
VALUES ('a4000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001',
        'a3000000-0000-4000-8000-000000000002', 3, 'Inserted Todo With Completion', 'todo', now());
SELECT is(
  (SELECT completed_at IS NULL FROM public.project_tasks WHERE id = 'a4000000-0000-4000-8000-000000000006'),
  true,
  'inserting a non-done task clears any supplied completed_at');

-- The CHECK constraint enforces completed_at iff done even with triggers off.
ALTER TABLE public.project_tasks DISABLE TRIGGER USER;
SELECT throws_ok($$ INSERT INTO public.project_tasks (id, owner_id, phase_id, position, title, status, completed_at)
  VALUES ('a4000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001',
          'a3000000-0000-4000-8000-000000000002', 5, 'Check Only', 'done', NULL) $$,
  '23514', NULL, 'CHECK rejects done without completed_at when the trigger is disabled');
ALTER TABLE public.project_tasks ENABLE TRIGGER USER;

-- Unique positions, bounds, status and title checks.
SELECT throws_ok($$ INSERT INTO public.project_tasks (owner_id, phase_id, position, title)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 1, 'Duplicate Position') $$,
  '23505', NULL, 'duplicate task position within a phase is rejected');
SELECT throws_ok($$ INSERT INTO public.project_tasks (owner_id, phase_id, position, title)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 0, 'Zero Position') $$,
  '23514', NULL, 'task position below 1 is rejected');
SELECT throws_ok($$ INSERT INTO public.project_tasks (owner_id, phase_id, position, title)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 13, 'Too High') $$,
  '23514', NULL, 'task position above 12 is rejected');
SELECT throws_ok($$ INSERT INTO public.project_tasks (owner_id, phase_id, position, title, status)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 5, 'Bad Status', 'bogus') $$,
  '23514', NULL, 'task status must be todo/doing/done/canceled');
SELECT throws_ok($$ INSERT INTO public.project_tasks (owner_id, phase_id, position, title)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 6, '') $$,
  '23514', NULL, 'empty task title is rejected');
SELECT throws_ok($$ INSERT INTO public.project_tasks (owner_id, phase_id, position, title)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 7, repeat('t', 201)) $$,
  '23514', NULL, 'task title over 200 characters is rejected');
SELECT throws_ok($$ DELETE FROM public.roadmap_phases WHERE id = 'a3000000-0000-4000-8000-000000000001' $$,
  '23503', NULL, 'deleting a phase with tasks is restricted');

SELECT * FROM finish();
ROLLBACK;
