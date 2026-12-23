-- AMO-39 — wizard_sessions: owner-only reads, no client DML, writer RPC
-- policies, FOR UPDATE retry semantics, terminal-state immutability guard,
-- owner reassignment, state CHECKs and the updated_at trigger (no revision
-- bump). Runs as postgres; all fixtures and role grants are transaction-local
-- and rolled back.
BEGIN;
SELECT plan(52);

-- Transaction-local test plumbing (rolled back):
--   * postgres is a member of amo_app_writer via ADMIN OPTION but SET is off;
--   * pgTAP lives in `extensions`, which amo_app_writer cannot resolve by
--     default, so grant USAGE only for this test transaction.
grant amo_app_writer to postgres;
grant usage on schema extensions to amo_app_writer;

INSERT INTO public.wizard_sessions
  (id, owner_id, current_step, status, revision, reviewed_revision, review_snapshot, approved_at, updated_at)
VALUES
  ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 1, 'draft', 0, NULL, NULL, NULL, '2000-01-01T00:00:00Z'),
  ('a1000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 4, 'review', 2, 2, '{"schemaVersion":1,"revision":2}', NULL, '2000-01-01T00:00:00Z'),
  ('a1000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 4, 'approved', 3, 3, '{"schemaVersion":1,"revision":3}', '2026-12-23T00:00:00Z', '2000-01-01T00:00:00Z'),
  ('a1000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 2, 'abandoned', 1, NULL, NULL, NULL, '2000-01-01T00:00:00Z'),
  ('a1000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 4, 'review', 4, 4, '{"schemaVersion":1,"revision":4}', NULL, '2000-01-01T00:00:00Z'),
  ('b1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 1, 'draft', 0, NULL, NULL, NULL, '2000-01-01T00:00:00Z');

-- One answer under A's approved session: proves approved answers stay immutable
-- after a rejected re-open attempt.
INSERT INTO public.wizard_answers (id, session_id, owner_id, step, answers)
VALUES ('a5000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003',
        'a0000000-0000-4000-8000-000000000001', 1, '{"schemaVersion":1,"probe":"approved"}');

-- --- anon: denied at the grant layer --------------------------------------
SET LOCAL ROLE anon;
SELECT throws_ok('SELECT count(*) FROM public.wizard_sessions', '42501', NULL,
  'anon cannot SELECT wizard_sessions');
RESET ROLE;

-- --- authenticated A: owner-only reads, no writes -------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.wizard_sessions), 5,
  'A sees only its own five sessions');
SELECT is((SELECT count(*)::int FROM public.wizard_sessions WHERE id = 'b1000000-0000-4000-8000-000000000001'), 0,
  'A cannot see B''s session even with the exact id');
SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id) VALUES ('a0000000-0000-4000-8000-000000000001') $$,
  '42501', NULL, 'authenticated cannot INSERT wizard_sessions');
SELECT throws_ok($$ UPDATE public.wizard_sessions SET current_step = 2 WHERE id = 'a1000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'authenticated cannot UPDATE wizard_sessions');
SELECT throws_ok($$ DELETE FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'authenticated cannot DELETE wizard_sessions');
SET LOCAL request.jwt.claims = '{}';
SELECT is((SELECT count(*)::int FROM public.wizard_sessions), 0,
  'authenticated without an owner claim sees zero rows');
RESET ROLE;

-- --- authenticated B: owner-only reads ------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.wizard_sessions), 1,
  'B sees only its own session');
SELECT is((SELECT count(*)::int FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000001'), 0,
  'B cannot see A''s session even with the exact id');
RESET ROLE;

-- --- amo_app_writer with A''s claims: RPC write path ----------------------
SET LOCAL ROLE amo_app_writer;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';

INSERT INTO public.wizard_sessions (id, owner_id, current_step, status)
VALUES ('a1000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 1, 'draft');
SELECT is((SELECT count(*)::int FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000005'), 1,
  'writer A can insert a draft owned by A');
SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id) VALUES ('b0000000-0000-4000-8000-000000000002') $$,
  '42501', NULL, 'writer A cannot insert a row owned by B (RLS WITH CHECK)');

UPDATE public.wizard_sessions SET current_step = 2
 WHERE id = 'a1000000-0000-4000-8000-000000000001';
SELECT is((SELECT current_step::int FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000001'), 2,
  'writer A can update own draft current_step');
SELECT is((SELECT revision FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000001'), 0,
  'updated_at trigger does not bump revision');
SELECT is((SELECT updated_at FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000001'), now(),
  'updated_at trigger refreshes updated_at on session update');

-- Editing a review session moves it back to draft and clears frozen fields.
UPDATE public.wizard_sessions
   SET status = 'draft', current_step = 2, revision = 5,
       reviewed_revision = NULL, review_snapshot = NULL, approved_at = NULL
 WHERE id = 'a1000000-0000-4000-8000-000000000006';
SELECT ok(
  (SELECT status = 'draft' AND reviewed_revision IS NULL AND review_snapshot IS NULL AND revision = 5
     FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000006'),
  'writer A can move review back to draft and clear frozen review fields');

-- Approval: approved_at is required; the transition review -> approved works.
SELECT throws_ok($$ UPDATE public.wizard_sessions SET status = 'approved' WHERE id = 'a1000000-0000-4000-8000-000000000002' $$,
  '23514', NULL, 'approved status without approved_at violates review_state check');
UPDATE public.wizard_sessions SET status = 'approved', approved_at = now()
 WHERE id = 'a1000000-0000-4000-8000-000000000002';
SELECT ok(
  (SELECT status = 'approved' AND approved_at IS NOT NULL FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000002'),
  'writer A can approve a reviewed session at the current revision');

-- PostgreSQL applies the UPDATE policy USING clause to SELECT ... FOR UPDATE.
-- AMO-41 needs to lock an already-approved session for idempotent retry.
SELECT is(
  (SELECT count(*)::int FROM (SELECT id FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000003' FOR UPDATE) x),
  1,
  'writer A can lock an approved session FOR UPDATE for idempotent approval retry');

-- Approved-session state is still constrained by review_state_check.
SELECT throws_ok($$ UPDATE public.wizard_sessions SET revision = revision + 1 WHERE id = 'a1000000-0000-4000-8000-000000000003' $$,
  '23514', NULL, 'writer cannot bump revision on an approved session (guard trigger)');
SELECT throws_ok($$ UPDATE public.wizard_sessions SET status = 'draft' WHERE id = 'a1000000-0000-4000-8000-000000000003' $$,
  '23514', NULL, 'writer cannot move an approved session back to draft (guard trigger)');

-- The original hole: an approved -> draft re-open with a fully self-consistent
-- draft payload used to pass every CHECK; the terminal-state guard now rejects
-- it, so the frozen review and its answers cannot be rewritten.
SELECT throws_ok($$ UPDATE public.wizard_sessions
  SET status = 'draft', current_step = 2, revision = 4,
      reviewed_revision = NULL, review_snapshot = NULL, approved_at = NULL
  WHERE id = 'a1000000-0000-4000-8000-000000000003' $$,
  '23514', NULL, 'approved session cannot be re-opened with a self-consistent draft payload');
SELECT ok(
  (SELECT status = 'approved' AND current_step = 4 AND revision = 3
          AND reviewed_revision = 3
          AND review_snapshot = '{"schemaVersion":1,"revision":3}'::jsonb
          AND approved_at IS NOT NULL
     FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000003'),
  'approved session row is unchanged after rejected re-open attempts');
SELECT throws_ok($$ UPDATE public.wizard_sessions SET approved_at = now() WHERE id = 'a1000000-0000-4000-8000-000000000003' $$,
  '23514', NULL, 'guard rejects any update to an approved session, not only status changes');

-- Abandoned is terminal too: a re-open to draft is rejected.
SELECT throws_ok($$ UPDATE public.wizard_sessions
  SET status = 'draft', current_step = 1, revision = 2
  WHERE id = 'a1000000-0000-4000-8000-000000000004' $$,
  '23514', NULL, 'abandoned session is terminal and cannot be reopened');
SELECT is((SELECT status FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000004'),
  'abandoned', 'abandoned session stays abandoned after the rejected reopen');

-- The guard must not block the legitimate pre-approval abandonment transition.
UPDATE public.wizard_sessions SET status = 'abandoned'
 WHERE id = 'a1000000-0000-4000-8000-000000000001';
SELECT is((SELECT status FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000001'),
  'abandoned', 'writer A can still abandon a draft session before approval');

-- Approved answers must stay immutable even after a rejected re-open attempt:
-- the parent is still approved, so UPDATE affects 0 rows and INSERT fails RLS.
WITH u AS (
  UPDATE public.wizard_answers SET answers = '{"schemaVersion":1,"probe":"tampered"}'
   WHERE session_id = 'a1000000-0000-4000-8000-000000000003' RETURNING 1
)
SELECT is((SELECT count(*)::int FROM u), 0,
  'approved answers remain immutable (UPDATE 0 rows) after a rejected re-open attempt');
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
  VALUES ('a1000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 2, '{"schemaVersion":1}') $$,
  '42501', NULL, 'approved answers remain immutable (INSERT denied) after a rejected re-open attempt');
SELECT is(
  (SELECT answers ->> 'probe' FROM public.wizard_answers WHERE id = 'a5000000-0000-4000-8000-000000000001'),
  'approved', 'approved answer content is unchanged after rejected tamper attempts');

-- Owner reassignment and delete are impossible for the writer.
SELECT throws_ok($$ UPDATE public.wizard_sessions SET owner_id = 'b0000000-0000-4000-8000-000000000002' WHERE id = 'a1000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot reassign owner_id (not in UPDATE grant)');
SELECT throws_ok($$ DELETE FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer has no DELETE grant on wizard_sessions');

-- Writer A cannot read B''s rows.
SELECT is((SELECT count(*)::int FROM public.wizard_sessions WHERE owner_id = 'b0000000-0000-4000-8000-000000000002'), 0,
  'writer A cannot read B''s sessions via RLS');

-- Writer B with B''s claims: cannot read/update A''s rows.
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000001'), 0,
  'writer B cannot read A''s session');
WITH u AS (
  UPDATE public.wizard_sessions SET current_step = 3 WHERE id = 'a1000000-0000-4000-8000-000000000001' RETURNING 1
)
SELECT is((SELECT count(*)::int FROM u), 0, 'writer B cannot update A''s session (RLS USING filters it out)');
RESET ROLE;

-- Owner A sees the helper-created draft through the client read path.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.wizard_sessions), 6,
  'owner A sees the helper-created draft through the authenticated read path');
RESET ROLE;

-- Deleting an auth user with owned rows is restricted.
SELECT throws_ok($$ DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000001' $$,
  '23503', NULL, 'account deletion is restricted while the user owns sessions');

-- --- CHECK constraints (as postgres; each failing statement is isolated) ---
-- The terminal-state guard is a trigger, so it also blocks the table owner
-- (postgres, which bypasses RLS and owns the tables); this is not just a
-- privilege/RLS restriction.
SELECT throws_ok($$ UPDATE public.wizard_sessions
  SET status = 'draft', current_step = 2, revision = 4,
      reviewed_revision = NULL, review_snapshot = NULL, approved_at = NULL
  WHERE id = 'a1000000-0000-4000-8000-000000000003' $$,
  '23514', NULL, 'terminal-session guard rejects an approved re-open even as postgres');
SELECT throws_ok($$ UPDATE public.wizard_sessions
  SET status = 'draft', revision = 2 WHERE id = 'a1000000-0000-4000-8000-000000000004' $$,
  '23514', NULL, 'terminal-session guard rejects an abandoned re-open even as postgres');
SELECT is((SELECT status FROM public.wizard_sessions WHERE id = 'a1000000-0000-4000-8000-000000000003'),
  'approved', 'approved session remains approved after the postgres reopen attempt');

SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id, status) VALUES ('a0000000-0000-4000-8000-000000000001', 'bogus') $$,
  '23514', NULL, 'status must be draft/review/approved/abandoned');
SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id, current_step) VALUES ('a0000000-0000-4000-8000-000000000001', 0) $$,
  '23514', NULL, 'current_step below 1 is rejected');
SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id, current_step) VALUES ('a0000000-0000-4000-8000-000000000001', 5) $$,
  '23514', NULL, 'current_step above 4 is rejected');
SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id, revision) VALUES ('a0000000-0000-4000-8000-000000000001', -1) $$,
  '23514', NULL, 'negative revision is rejected');
SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id, schema_version) VALUES ('a0000000-0000-4000-8000-000000000001', 0) $$,
  '23514', NULL, 'schema_version below 1 is rejected');
SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id, current_step, status, revision, reviewed_revision)
  VALUES ('a0000000-0000-4000-8000-000000000001', 4, 'review', 1, 1) $$,
  '23514', NULL, 'review state requires review_snapshot');
SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id, current_step, status, revision, reviewed_revision, review_snapshot)
  VALUES ('a0000000-0000-4000-8000-000000000001', 4, 'approved', 1, 1, '{"revision":1}') $$,
  '23514', NULL, 'approved state requires approved_at');
SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id, current_step, status, revision, reviewed_revision, review_snapshot, approved_at)
  VALUES ('a0000000-0000-4000-8000-000000000001', 4, 'approved', 2, 1, '{"revision":1}', now()) $$,
  '23514', NULL, 'approved state requires reviewed_revision = revision');
SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id, current_step, status, revision, reviewed_revision, review_snapshot)
  VALUES ('a0000000-0000-4000-8000-000000000001', 4, 'draft', 1, 1, '{"revision":1}') $$,
  '23514', NULL, 'draft state cannot carry review fields');
SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id, current_step, status, revision, reviewed_revision, review_snapshot)
  VALUES ('a0000000-0000-4000-8000-000000000001', 4, 'review', 2, 2, '{"revision":1}') $$,
  '23514', NULL, 'review_snapshot.revision must equal reviewed_revision');
SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id, current_step, status, revision, reviewed_revision, review_snapshot)
  VALUES ('a0000000-0000-4000-8000-000000000001', 4, 'review', 1, 1, '[]'::jsonb) $$,
  '23514', NULL, 'review_snapshot must be a JSON object');
SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id, current_step, status, revision, reviewed_revision, review_snapshot)
  VALUES ('a0000000-0000-4000-8000-000000000001', 4, 'review', 1, 1, '{"revision":"nope"}'::jsonb) $$,
  '23514', NULL, 'non-numeric review_snapshot.revision fails the CHECK cleanly');
SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id, current_step, status, approved_at)
  VALUES ('a0000000-0000-4000-8000-000000000001', 1, 'abandoned', now()) $$,
  '23514', NULL, 'abandoned state cannot carry approved_at');

SELECT * FROM finish();
ROLLBACK;
