-- AMO-39 — wizard_answers: owner-only reads, composite parent ownership FK,
-- approved-answer immutability, unique (session_id, step), no direct DML.
BEGIN;
SELECT plan(35);

grant amo_app_writer to postgres;
grant usage on schema extensions to amo_app_writer;

INSERT INTO public.wizard_sessions
  (id, owner_id, current_step, status, revision, reviewed_revision, review_snapshot, approved_at, updated_at)
VALUES
  ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 2, 'draft', 0, NULL, NULL, NULL, '2000-01-01T00:00:00Z'),
  ('a1000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 4, 'review', 2, 2, '{"schemaVersion":1,"revision":2}', NULL, '2000-01-01T00:00:00Z'),
  ('a1000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 4, 'approved', 3, 3, '{"schemaVersion":1,"revision":3}', '2026-12-23T00:00:00Z', '2000-01-01T00:00:00Z'),
  ('a1000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 1, 'draft', 0, NULL, NULL, NULL, '2000-01-01T00:00:00Z'),
  ('a1000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', 4, 'approved', 1, 1, '{"schemaVersion":1,"revision":1}', '2026-12-23T00:00:00Z', '2000-01-01T00:00:00Z'),
  ('b1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 1, 'draft', 0, NULL, NULL, NULL, '2000-01-01T00:00:00Z');

-- A project referencing the approved session: deleting that session must be restricted.
INSERT INTO public.projects (id, owner_id, source_session_id, source_revision, name, approved_brief, approved_at)
VALUES ('a2000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001',
        'a1000000-0000-4000-8000-000000000003', 3, 'A Project', '{"schemaVersion":1,"revision":3}', '2026-12-23T00:00:00Z');

INSERT INTO public.wizard_answers (id, session_id, owner_id, step, answers, suggestions, updated_at)
VALUES
  ('a5000000-0000-4000-8000-000000000011', 'a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 1, '{"schemaVersion":1,"probe":"draft1"}', NULL, '2000-01-01T00:00:00Z'),
  ('a5000000-0000-4000-8000-000000000012', 'a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 2, '{"schemaVersion":1,"probe":"draft2"}', NULL, '2000-01-01T00:00:00Z'),
  ('a5000000-0000-4000-8000-000000000021', 'a1000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 1, '{"schemaVersion":1,"probe":"review1"}', NULL, '2000-01-01T00:00:00Z'),
  ('a5000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 1, '{"schemaVersion":1}', NULL, '2000-01-01T00:00:00Z'),
  ('a5000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 2, '{"schemaVersion":1}', NULL, '2000-01-01T00:00:00Z'),
  ('a5000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 3, '{"schemaVersion":1}', NULL, '2000-01-01T00:00:00Z'),
  ('a5000000-0000-4000-8000-000000000004', 'a1000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 4, '{"schemaVersion":1}', NULL, '2000-01-01T00:00:00Z'),
  ('a5000000-0000-4000-8000-000000000071', 'a1000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 1, '{"schemaVersion":1}', NULL, '2000-01-01T00:00:00Z'),
  ('b5000000-0000-4000-8000-000000000011', 'b1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 1, '{"schemaVersion":1,"probe":"b"}', NULL, '2000-01-01T00:00:00Z');

-- --- anon ----------------------------------------------------------------
SET LOCAL ROLE anon;
SELECT throws_ok('SELECT count(*) FROM public.wizard_answers', '42501', NULL,
  'anon cannot SELECT wizard_answers');
RESET ROLE;

-- --- authenticated reads / no DML ----------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.wizard_answers), 8,
  'A sees only its own eight answers');
SELECT is((SELECT count(*)::int FROM public.wizard_answers WHERE id = 'b5000000-0000-4000-8000-000000000011'), 0,
  'A cannot see B''s answer even with the exact id');
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
  VALUES ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 4, '{}') $$,
  '42501', NULL, 'authenticated cannot INSERT wizard_answers');
SELECT throws_ok($$ UPDATE public.wizard_answers SET answers = '{"x":1}' WHERE id = 'a5000000-0000-4000-8000-000000000011' $$,
  '42501', NULL, 'authenticated cannot UPDATE wizard_answers');
SELECT throws_ok($$ DELETE FROM public.wizard_answers WHERE id = 'a5000000-0000-4000-8000-000000000011' $$,
  '42501', NULL, 'authenticated cannot DELETE wizard_answers');
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.wizard_answers), 1,
  'B sees only its own answer');
SELECT is((SELECT count(*)::int FROM public.wizard_answers WHERE id = 'a5000000-0000-4000-8000-000000000011'), 0,
  'B cannot see A''s answer even with the exact id');
RESET ROLE;

-- --- writer A: draft write path ------------------------------------------
SET LOCAL ROLE amo_app_writer;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';

INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
VALUES ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 3, '{"schemaVersion":1}');
SELECT is((SELECT count(*)::int FROM public.wizard_answers WHERE session_id = 'a1000000-0000-4000-8000-000000000001'), 3,
  'writer A can insert a step answer into a draft session');

UPDATE public.wizard_answers
   SET answers = '{"schemaVersion":1,"probe":"updated"}', suggestions = '{"inputRevision":0}'
 WHERE id = 'a5000000-0000-4000-8000-000000000011';
SELECT ok(
  (SELECT answers ->> 'probe' = 'updated' AND suggestions ->> 'inputRevision' = '0'
     FROM public.wizard_answers WHERE id = 'a5000000-0000-4000-8000-000000000011'),
  'writer A can update own draft answers and suggestions');
SELECT is((SELECT updated_at FROM public.wizard_answers WHERE id = 'a5000000-0000-4000-8000-000000000011'), now(),
  'updated_at trigger refreshes updated_at on answer update');

INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
VALUES ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 1,
        '{"schemaVersion":1,"probe":"upserted"}')
ON CONFLICT (session_id, step) DO UPDATE SET answers = excluded.answers;
SELECT is((SELECT answers ->> 'probe' FROM public.wizard_answers
            WHERE session_id = 'a1000000-0000-4000-8000-000000000001' AND step = 1),
  'upserted', 'writer A can upsert (session_id, step) on a draft session');

SELECT is((SELECT count(*)::int FROM public.wizard_answers WHERE session_id = 'a1000000-0000-4000-8000-000000000003'), 4,
  'writer A can read the four answers of its approved session');

-- Owner reassignment / immutable identity columns / delete are blocked.
SELECT throws_ok($$ UPDATE public.wizard_answers SET owner_id = 'b0000000-0000-4000-8000-000000000002' WHERE id = 'a5000000-0000-4000-8000-000000000011' $$,
  '42501', NULL, 'writer cannot reassign answer owner_id');
SELECT throws_ok($$ UPDATE public.wizard_answers SET step = 4 WHERE id = 'a5000000-0000-4000-8000-000000000011' $$,
  '42501', NULL, 'writer cannot change an answer step');
SELECT throws_ok($$ UPDATE public.wizard_answers SET session_id = 'a1000000-0000-4000-8000-000000000002' WHERE id = 'a5000000-0000-4000-8000-000000000011' $$,
  '42501', NULL, 'writer cannot move an answer to another session');
SELECT throws_ok($$ DELETE FROM public.wizard_answers WHERE id = 'a5000000-0000-4000-8000-000000000011' $$,
  '42501', NULL, 'writer has no DELETE grant on wizard_answers');

-- --- writer B: cross-owner writes blocked --------------------------------
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
  VALUES ('a1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 4, '{}') $$,
  '42501', NULL, 'writer B cannot add an answer to A''s draft (parent ownership in WITH CHECK)');
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
  VALUES ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 4, '{}') $$,
  '42501', NULL, 'writer B cannot insert a row owned by A');
WITH u AS (
  UPDATE public.wizard_answers SET answers = '{"x":1}' WHERE id = 'a5000000-0000-4000-8000-000000000011' RETURNING 1
)
SELECT is((SELECT count(*)::int FROM u), 0, 'writer B cannot update A''s answer (RLS USING)');
SELECT is((SELECT count(*)::int FROM public.wizard_answers WHERE owner_id = 'a0000000-0000-4000-8000-000000000001'), 0,
  'writer B cannot read A''s answers');

-- --- writer A: approved answers are immutable ----------------------------
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
WITH u AS (
  UPDATE public.wizard_answers SET answers = '{"x":1}'
   WHERE session_id = 'a1000000-0000-4000-8000-000000000003' RETURNING 1
)
SELECT is((SELECT count(*)::int FROM u), 0,
  'writer cannot update answers of an approved session (RLS USING filters parent status)');
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
  VALUES ('a1000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', 1, '{"schemaVersion":1}') $$,
  '42501', NULL, 'writer cannot insert an answer under an approved session');
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
  VALUES ('a1000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 1, '{"schemaVersion":1}')
  ON CONFLICT (session_id, step) DO UPDATE SET answers = excluded.answers $$,
  '42501', NULL, 'upsert against an approved session fails the WITH CHECK policy');
RESET ROLE;

-- --- composite ownership FK and constraints (as postgres) ----------------
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
  VALUES ('a1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 4, '{}') $$,
  '23503', NULL, 'forged child owned by B under A''s session fails the composite FK');
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
  VALUES ('b1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 2, '{}') $$,
  '23503', NULL, 'forged child owned by A under B''s session fails the composite FK');
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
  VALUES ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 1, '{}') $$,
  '23505', NULL, 'duplicate (session_id, step) is rejected');
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
  VALUES ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 0, '{}') $$,
  '23514', NULL, 'step below 1 is rejected');
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
  VALUES ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 5, '{}') $$,
  '23514', NULL, 'step above 4 is rejected');
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
  VALUES ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 4, '[]'::jsonb) $$,
  '23514', NULL, 'answers must be a JSON object');
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers, suggestions)
  VALUES ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 4, '{}', '[]'::jsonb) $$,
  '23514', NULL, 'suggestions must be a JSON object when present');
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
  VALUES ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 4,
          jsonb_build_object('schemaVersion', 1, 'blob', repeat('x', 600000))) $$,
  '23514', NULL, 'oversized answers payload is rejected by the coarse size ceiling');

-- Draft cleanup cascades to answers; approved sessions are restricted by projects.
DELETE FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000007';
SELECT is((SELECT count(*)::int FROM public.wizard_answers WHERE session_id = 'a1000000-0000-4000-8000-000000000007'), 0,
  'deleting a draft session cascades to its answers');
SELECT throws_ok($$ DELETE FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000003' $$,
  '23503', NULL, 'approved session cannot be deleted while its project exists');

-- Owner A still sees all own answers (temp draft removed): 3+1+4 = 8.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.wizard_answers), 8,
  'owner A sees its remaining answers through the authenticated read path');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
