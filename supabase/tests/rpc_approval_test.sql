-- AMO-41 — atomic approval: approve_wizard.
--
-- Covers: owner mismatch (B cannot approve/read A's session or project),
-- missing identity, explicit approval only (draft -> APPROVAL_NOT_READY; no
-- auto-create), abandoned rejected, stale / mismatched expected revision and
-- expected reviewed revision rejected, tampered review snapshot rejected
-- (AMO11), approved session without project (AMO06), project + ordered
-- phases/tasks created atomically from the frozen accepted-only snapshot with
-- serviceIds re-attached, idempotent retry returns the identical project with
-- no duplicate rows and no UPDATE to the approved session, mismatched retries
-- rejected, one-project-per-session unique backstop, approved session /
-- answers / approved_brief immutability, rollback of project+phase rows when a
-- task insert fails mid-transaction (injected trigger), and a retry after the
-- rolled-back attempt succeeds. Runs as postgres; fixtures/role switches are
-- transaction-local and rolled back at the end.
BEGIN;
SELECT plan(81);

-- Transaction-local test plumbing (rolled back).
grant amo_app_writer to postgres;
grant usage on schema extensions to amo_app_writer;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
SELECT set_config('amo.profile', $j${
  "schemaVersion": 1,
  "company": {"name": "Harbourview Realty", "website": null},
  "industry": "Real estate",
  "offerings": ["Home sales"],
  "segments": ["First-time buyers"],
  "geography": ["Austin"],
  "objectives": ["Qualify leads"],
  "unknowns": [],
  "evidence": [],
  "fieldConfirmation": {
    "companyName": "confirmed", "industry": "confirmed", "offerings": "confirmed",
    "segments": "confirmed", "geography": "confirmed", "objectives": "confirmed"
  }
}$j$, true);
SELECT set_config('amo.diagnostics', $j${
  "schemaVersion": 1,
  "goals": ["Qualify leads before booking viewings"],
  "tools": ["WhatsApp Business"],
  "volume": {"monthlyInquiries": 120},
  "budget": {"minMinor": 50000, "maxMinor": 150000, "currency": "USD"},
  "constraints": ["Two-person team"],
  "readiness": "medium"
}$j$, true);
SELECT set_config('amo.recommendations', $j${
  "schemaVersion": 1,
  "recommendations": [
    {"serviceId": "lead-qualification", "decision": "accepted", "rationale": "Qualify before booking."},
    {"serviceId": "crm-integration", "decision": "rejected", "rationale": "Not needed yet."}
  ]
}$j$, true);
SELECT set_config('amo.suggestions', $j${
  "schemaVersion": 1,
  "inputRevision": 0,
  "generatedAt": "2026-12-23T00:00:00Z",
  "recommendations": [{"serviceId": "viewing-scheduling", "rationale": "ai-proposal-only"}]
}$j$, true);
SELECT set_config('amo.step4', $j${
  "schemaVersion": 1,
  "executiveSummary": "Roll out lead qualification first, then scale.",
  "selectedServiceIds": ["lead-qualification"],
  "readiness": {
    "level": "medium",
    "rationale": "Small team with clear volume.",
    "risks": [],
    "prerequisites": [],
    "scope": {"included": [], "excluded": []}
  },
  "roadmap": {
    "schemaVersion": 1,
    "phases": [
      {
        "id": "11111111-1111-4111-8111-111111111111",
        "position": 1,
        "title": "Foundation",
        "targetDate": "2027-02-01",
        "status": "planned",
        "serviceIds": ["lead-qualification"],
        "tasks": [
          {"id": "21111111-1111-4111-8111-111111111111", "position": 1, "title": "Map CRM fields", "status": "todo", "dueDate": "2027-01-20"},
          {"id": "21111111-1111-4111-8111-111111111112", "position": 2, "title": "Train the team", "status": "done", "dueDate": "2027-01-10", "completedAt": "2026-12-20T12:00:00Z"}
        ]
      },
      {
        "id": "11111111-1111-4111-8111-111111111112",
        "position": 2,
        "title": "Scale",
        "targetDate": null,
        "status": "planned",
        "tasks": [
          {"id": "21111111-1111-4111-8111-111111111113", "position": 1, "title": "Review weekly metrics", "status": "todo", "dueDate": "2027-02-15"}
        ]
      }
    ],
    "milestones": [],
    "successCriteria": [
      {"id": "31111111-1111-4111-8111-111111111111", "description": "Every inquiry gets a first response within 15 minutes.", "serviceId": "lead-qualification"}
    ]
  },
  "nextAction": "Map the CRM",
  "assumptions": ["Owner can review leads daily"]
}$j$, true);

-- Direct fixtures (inserted as postgres, bypassing RLS; test-only, rolled back):
--   a5...1: S1 draft at step 4 with all answers + AI suggestion (approved in test).
--   a5...2: S2 draft at step 4 with all answers (rollback injection test).
--   a5...3: D1 draft at step 2 (never reviewed).
--   a5...4: X1 abandoned.
--   a5...5: A1 approved row with a frozen review but NO project (invariant break).
--   a5...6: T1 review row whose frozen snapshot does not match its answers.
INSERT INTO public.wizard_sessions
  (id, owner_id, current_step, status, revision, reviewed_revision, review_snapshot, approved_at)
VALUES
  ('a5000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 4, 'draft', 0, NULL, NULL, NULL),
  ('a5000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 4, 'draft', 0, NULL, NULL, NULL),
  ('a5000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 2, 'draft', 0, NULL, NULL, NULL),
  ('a5000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 2, 'abandoned', 1, NULL, NULL, NULL),
  ('a5000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 4, 'approved', 3, 3,
   '{"schemaVersion":1,"revision":3,"capturedAt":"2026-12-23T00:00:00Z"}', '2026-12-23T00:00:00Z'),
  ('a5000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 4, 'review', 1, 1,
   '{"schemaVersion":1,"revision":1,"capturedAt":"2026-12-23T00:00:00Z","profile":{},"diagnostics":{},"recommendations":[],"strategyBrief":{}}', NULL);

INSERT INTO public.wizard_answers (session_id, owner_id, step, answers, suggestions)
VALUES
  ('a5000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 1, current_setting('amo.profile')::jsonb, NULL),
  ('a5000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 2, current_setting('amo.diagnostics')::jsonb, NULL),
  ('a5000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 3, current_setting('amo.recommendations')::jsonb, current_setting('amo.suggestions')::jsonb),
  ('a5000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 4, current_setting('amo.step4')::jsonb, NULL),
  ('a5000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 1, current_setting('amo.profile')::jsonb, NULL),
  ('a5000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 2, current_setting('amo.diagnostics')::jsonb, NULL),
  ('a5000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 3, current_setting('amo.recommendations')::jsonb, NULL),
  ('a5000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 4, current_setting('amo.step4')::jsonb, NULL),
  ('a5000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 1, current_setting('amo.profile')::jsonb, NULL),
  ('a5000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 1, current_setting('amo.profile')::jsonb, NULL),
  ('a5000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 2, current_setting('amo.diagnostics')::jsonb, NULL),
  ('a5000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 3, current_setting('amo.recommendations')::jsonb, NULL),
  ('a5000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 4, current_setting('amo.step4')::jsonb, NULL);

-- Freeze S1 and S2 through the real AMO-40 review RPC (revision 0 -> 1).
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT is((public.prepare_review('a5000000-0000-4000-8000-000000000001'::uuid, 0) ->> 'revision')::int, 1,
  'setup: S1 review frozen at revision 1');
SELECT is((public.prepare_review('a5000000-0000-4000-8000-000000000002'::uuid, 0) ->> 'revision')::int, 1,
  'setup: S2 review frozen at revision 1');

-- ---------------------------------------------------------------------------
-- 1. Owner mismatch, missing identity, explicit-approval-only
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000001''::uuid, 1)', 'AMO02', NULL,
  'B cannot approve A''s reviewed session');
SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000001''::uuid, 0)', 'AMO02', NULL,
  'B cannot probe A''s session even with a stale revision');
SELECT is((SELECT count(*)::int FROM public.projects WHERE source_session_id = 'a5000000-0000-4000-8000-000000000001'), 0,
  'B''s denied approvals created no project');

SET LOCAL request.jwt.claims = '{}';
SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000001''::uuid, 0)', 'AMO01', NULL,
  'approve_wizard rejects a missing owner claim');
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';

SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000003''::uuid, 0)', 'AMO10', NULL,
  'a draft session cannot be approved (explicit approval only, AMO10)');
SELECT is((SELECT count(*)::int FROM public.projects WHERE source_session_id = 'a5000000-0000-4000-8000-000000000003'), 0,
  'a draft session never auto-creates a project');
SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000004''::uuid, 1)', 'AMO04', NULL,
  'an abandoned session cannot be approved');
SELECT throws_ok('SELECT public.approve_wizard(NULL, 0)', 'AMO05', NULL,
  'a NULL session id is rejected as invalid input');
SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000001''::uuid, -1)', 'AMO05', NULL,
  'a negative expected revision is rejected as invalid input');

-- ---------------------------------------------------------------------------
-- 2. Stale / mismatched revisions and inconsistent review state are rejected
-- ---------------------------------------------------------------------------
SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000001''::uuid, 0)', 'AMO03', NULL,
  'approve_wizard rejects a stale expected revision (0 vs current 1)');
SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000001''::uuid, 2)', 'AMO03', NULL,
  'approve_wizard rejects a future/mismatched expected revision (2 vs current 1)');
SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000001''::uuid, 1, 0)', 'AMO03', NULL,
  'approve_wizard rejects a mismatched expected reviewed revision when supplied');
SELECT is((SELECT count(*)::int FROM public.projects WHERE source_session_id = 'a5000000-0000-4000-8000-000000000001'), 0,
  'stale/mismatched approvals created no project');
SELECT is((SELECT status FROM public.wizard_sessions WHERE id = 'a5000000-0000-4000-8000-000000000001'), 'review',
  'the reviewed session is unchanged after rejected approvals');

SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000006''::uuid, 1)', 'AMO11', NULL,
  'a frozen snapshot that no longer matches the saved answers is rejected (AMO11)');
SELECT is((SELECT count(*)::int FROM public.projects WHERE source_session_id = 'a5000000-0000-4000-8000-000000000006'), 0,
  'the tampered review created no project');

SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000005''::uuid, 3)', 'AMO06', NULL,
  'an approved session without its project reports an approval conflict (AMO06)');
SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000005''::uuid, 2)', 'AMO03', NULL,
  'an approved session retried at a different revision is a stale/conflict rejection (AMO03)');

-- ---------------------------------------------------------------------------
-- 3. Successful atomic approval of S1
-- ---------------------------------------------------------------------------
SELECT set_config('amo.project_json', public.approve_wizard('a5000000-0000-4000-8000-000000000001'::uuid, 1)::text, true);

SELECT ok(
  (current_setting('amo.project_json')::jsonb ->> 'id') IS NOT NULL
  AND (current_setting('amo.project_json')::jsonb ->> 'id') ~ '^[0-9a-f-]{36}$',
  'approve_wizard returns the committed project id'
);
SELECT is(
  (current_setting('amo.project_json')::jsonb ->> 'sourceSessionId')::uuid,
  'a5000000-0000-4000-8000-000000000001'::uuid,
  'the project sourceSessionId is the approved session'
);
SELECT is(
  (current_setting('amo.project_json')::jsonb ->> 'sourceRevision')::int,
  1,
  'the project sourceRevision equals the reviewed revision'
);
SELECT is(
  current_setting('amo.project_json')::jsonb ->> 'name',
  'Harbourview Realty — AI rollout plan',
  'the project name is derived deterministically from the confirmed profile'
);
SELECT ok(
  current_setting('amo.project_json')::jsonb ->> 'status' = 'active'
  AND current_setting('amo.project_json')::jsonb ->> 'approvedAt' IS NOT NULL,
  'the project starts active with an approvedAt timestamp'
);
SELECT ok(
  (current_setting('amo.project_json')::jsonb -> 'approvedBrief')
    = (SELECT review_snapshot FROM public.wizard_sessions WHERE id = 'a5000000-0000-4000-8000-000000000001'),
  'approvedBrief is exactly the frozen review snapshot'
);
SELECT ok(
  (current_setting('amo.project_json')::jsonb -> 'approvedBrief' ->> 'revision')::int = 1
  AND jsonb_array_length(current_setting('amo.project_json')::jsonb -> 'approvedBrief' -> 'recommendations') = 1
  AND (current_setting('amo.project_json')::jsonb -> 'approvedBrief' -> 'recommendations' -> 0 ->> 'serviceId') = 'lead-qualification',
  'the approved brief carries only the accepted recommendation at the reviewed revision'
);
SELECT ok(
  position('crm-integration' in current_setting('amo.project_json')) = 0
  AND position('viewing-scheduling' in current_setting('amo.project_json')) = 0
  AND position('ai-proposal-only' in current_setting('amo.project_json')) = 0,
  'rejected recommendations and AI suggestions are excluded from the approved project'
);
SELECT ok(
  jsonb_array_length(current_setting('amo.project_json')::jsonb -> 'phases') = 2
  AND (current_setting('amo.project_json')::jsonb -> 'phases' -> 0 ->> 'position')::int = 1
  AND (current_setting('amo.project_json')::jsonb -> 'phases' -> 0 ->> 'title') = 'Foundation'
  AND (current_setting('amo.project_json')::jsonb -> 'phases' -> 0 ->> 'targetDate') = '2027-02-01'
  AND (current_setting('amo.project_json')::jsonb -> 'phases' -> 0 ->> 'status') = 'planned'
  AND (current_setting('amo.project_json')::jsonb -> 'phases' -> 1 ->> 'position')::int = 2
  AND (current_setting('amo.project_json')::jsonb -> 'phases' -> 1 ->> 'title') = 'Scale',
  'the returned project has the two ordered phases from the approved roadmap'
);
SELECT ok(
  (current_setting('amo.project_json')::jsonb -> 'phases' -> 0 -> 'serviceIds') = '["lead-qualification"]'::jsonb
  AND NOT ((current_setting('amo.project_json')::jsonb -> 'phases' -> 1) ? 'serviceIds'),
  'phase serviceIds are re-attached from the approved brief (and omitted when the phase had none)'
);
SELECT ok(
  jsonb_array_length(current_setting('amo.project_json')::jsonb -> 'phases' -> 0 -> 'tasks') = 2
  AND jsonb_array_length(current_setting('amo.project_json')::jsonb -> 'phases' -> 1 -> 'tasks') = 1,
  'the returned project has the approved task counts per phase'
);
SELECT ok(
  (current_setting('amo.project_json')::jsonb -> 'phases' -> 0 -> 'tasks' -> 0 ->> 'position')::int = 1
  AND (current_setting('amo.project_json')::jsonb -> 'phases' -> 0 -> 'tasks' -> 0 ->> 'title') = 'Map CRM fields'
  AND (current_setting('amo.project_json')::jsonb -> 'phases' -> 0 -> 'tasks' -> 0 ->> 'status') = 'todo'
  AND (current_setting('amo.project_json')::jsonb -> 'phases' -> 0 -> 'tasks' -> 0 ->> 'dueDate') = '2027-01-20'
  AND (current_setting('amo.project_json')::jsonb -> 'phases' -> 0 -> 'tasks' -> 0 -> 'completedAt') = 'null'::jsonb,
  'todo tasks keep their position/title/dueDate and have null completedAt'
);
SELECT ok(
  (current_setting('amo.project_json')::jsonb -> 'phases' -> 0 -> 'tasks' -> 1 ->> 'status') = 'done'
  AND ((current_setting('amo.project_json')::jsonb -> 'phases' -> 0 -> 'tasks' -> 1 ->> 'completedAt')::timestamptz)
      = '2026-12-20T12:00:00Z'::timestamptz,
  'a done task keeps its completedAt timestamp from the approved snapshot'
);

-- Database rows written atomically.
SELECT is(
  (SELECT count(*)::int FROM public.projects WHERE source_session_id = 'a5000000-0000-4000-8000-000000000001'),
  1,
  'exactly one project row exists for the approved session'
);
SELECT ok(
  (SELECT p.owner_id = 'a0000000-0000-4000-8000-000000000001'
          AND p.source_revision = 1
          AND p.name = 'Harbourview Realty — AI rollout plan'
          AND p.status = 'active'
          AND p.approved_brief = s.review_snapshot
          AND p.approved_at = s.approved_at
     FROM public.projects p, public.wizard_sessions s
    WHERE p.source_session_id = s.id AND s.id = 'a5000000-0000-4000-8000-000000000001'),
  'the project row is owned by A, frozen at revision 1 with the review snapshot and the session approvedAt'
);
SELECT ok(
  (SELECT array_agg(rp.position::int ORDER BY rp.position) = ARRAY[1, 2]
          AND bool_and(rp.title IN ('Foundation', 'Scale') AND rp.status = 'planned' AND rp.owner_id = 'a0000000-0000-4000-8000-000000000001')
     FROM public.roadmap_phases rp
     JOIN public.projects p ON p.id = rp.project_id
    WHERE p.source_session_id = 'a5000000-0000-4000-8000-000000000001'),
  'two ordered roadmap_phases rows are created for the project, owned by A'
);
SELECT ok(
  (SELECT rp.target_date FROM public.roadmap_phases rp
     JOIN public.projects p ON p.id = rp.project_id
    WHERE p.source_session_id = 'a5000000-0000-4000-8000-000000000001' AND rp.position = 1) = DATE '2027-02-01'
  AND (SELECT rp.target_date FROM public.roadmap_phases rp
     JOIN public.projects p ON p.id = rp.project_id
    WHERE p.source_session_id = 'a5000000-0000-4000-8000-000000000001' AND rp.position = 2) IS NULL,
  'phase target dates are copied from the approved roadmap (nullable)'
);
SELECT ok(
  (SELECT count(*)::int FROM public.project_tasks pt
     JOIN public.roadmap_phases rp ON rp.id = pt.phase_id
     JOIN public.projects p ON p.id = rp.project_id
    WHERE p.source_session_id = 'a5000000-0000-4000-8000-000000000001') = 3
  AND (SELECT array_agg(pt.position::int ORDER BY pt.position) FROM public.project_tasks pt
     JOIN public.roadmap_phases rp ON rp.id = pt.phase_id
     JOIN public.projects p ON p.id = rp.project_id
    WHERE p.source_session_id = 'a5000000-0000-4000-8000-000000000001' AND rp.position = 1) = ARRAY[1, 2]
  AND (SELECT array_agg(pt.position::int ORDER BY pt.position) FROM public.project_tasks pt
     JOIN public.roadmap_phases rp ON rp.id = pt.phase_id
     JOIN public.projects p ON p.id = rp.project_id
    WHERE p.source_session_id = 'a5000000-0000-4000-8000-000000000001' AND rp.position = 2) = ARRAY[1],
  'three ordered project_tasks rows are created (positions 1,2 in phase 1 and 1 in phase 2)'
);
SELECT ok(
  (SELECT pt.status = 'done' AND pt.completed_at = '2026-12-20T12:00:00Z'::timestamptz AND pt.owner_id = 'a0000000-0000-4000-8000-000000000001'
     FROM public.project_tasks pt
     JOIN public.roadmap_phases rp ON rp.id = pt.phase_id
     JOIN public.projects p ON p.id = rp.project_id
    WHERE p.source_session_id = 'a5000000-0000-4000-8000-000000000001' AND pt.title = 'Train the team'),
  'the done task row stores its completedAt; all task rows belong to A'
);
SELECT ok(
  (SELECT count(*)::int = 0 FROM public.project_tasks pt
     JOIN public.roadmap_phases rp ON rp.id = pt.phase_id
     JOIN public.projects p ON p.id = rp.project_id
    WHERE p.source_session_id = 'a5000000-0000-4000-8000-000000000001' AND pt.status <> 'done' AND pt.completed_at IS NOT NULL),
  'no non-done task carries a completedAt timestamp'
);
SELECT ok(
  (SELECT s.status = 'approved' AND s.current_step = 4 AND s.revision = 1 AND s.reviewed_revision = 1
          AND s.approved_at IS NOT NULL AND s.approved_at = p.approved_at
     FROM public.wizard_sessions s
     JOIN public.projects p ON p.source_session_id = s.id
    WHERE s.id = 'a5000000-0000-4000-8000-000000000001'),
  'the session row is marked approved with approved_at matching the project'
);

-- ---------------------------------------------------------------------------
-- 4. Idempotent retry / matched vs mismatched retries
-- ---------------------------------------------------------------------------
SELECT set_config('amo.s1_approved_at', (SELECT approved_at::text FROM public.wizard_sessions WHERE id = 'a5000000-0000-4000-8000-000000000001'), true);
SELECT set_config('amo.s1_updated_at', (SELECT updated_at::text FROM public.wizard_sessions WHERE id = 'a5000000-0000-4000-8000-000000000001'), true);
SELECT set_config('amo.s1_project_updated_at', (SELECT updated_at::text FROM public.projects WHERE source_session_id = 'a5000000-0000-4000-8000-000000000001'), true);

SELECT set_config('amo.project_json_retry', public.approve_wizard('a5000000-0000-4000-8000-000000000001'::uuid, 1)::text, true);
SELECT is(
  current_setting('amo.project_json_retry')::jsonb,
  current_setting('amo.project_json')::jsonb,
  'an idempotent retry at the reviewed revision returns the identical project snapshot'
);
SELECT is(
  (public.approve_wizard('a5000000-0000-4000-8000-000000000001'::uuid, 1, 1) ->> 'id')::uuid,
  (current_setting('amo.project_json')::jsonb ->> 'id')::uuid,
  'a retry that also confirms the reviewed revision returns the same project'
);

SELECT ok(
  (SELECT count(*)::int = 1 FROM public.projects WHERE source_session_id = 'a5000000-0000-4000-8000-000000000001')
  AND (SELECT count(*)::int = 2 FROM public.roadmap_phases rp JOIN public.projects p ON p.id = rp.project_id
        WHERE p.source_session_id = 'a5000000-0000-4000-8000-000000000001')
  AND (SELECT count(*)::int = 3 FROM public.project_tasks pt
        JOIN public.roadmap_phases rp ON rp.id = pt.phase_id
        JOIN public.projects p ON p.id = rp.project_id
        WHERE p.source_session_id = 'a5000000-0000-4000-8000-000000000001'),
  'the retry did not duplicate the project, phases or tasks'
);
SELECT ok(
  (SELECT approved_at::text = current_setting('amo.s1_approved_at')
          AND updated_at::text = current_setting('amo.s1_updated_at')
     FROM public.wizard_sessions WHERE id = 'a5000000-0000-4000-8000-000000000001'),
  'the approved session row is never updated on retry (approved_at/updated_at unchanged)'
);
SELECT is(
  (SELECT updated_at::text FROM public.projects WHERE source_session_id = 'a5000000-0000-4000-8000-000000000001'),
  current_setting('amo.s1_project_updated_at'),
  'the project row is not updated on retry either'
);

SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000001''::uuid, 0)', 'AMO03', NULL,
  'a stale retry against the approved session is rejected (AMO03)');
SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000001''::uuid, 2)', 'AMO03', NULL,
  'a mismatched retry against the approved session is rejected (AMO03)');
SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000001''::uuid, 1, 0)', 'AMO03', NULL,
  'a retry with the wrong expected reviewed revision is rejected (AMO03)');
SELECT is((SELECT count(*)::int FROM public.projects WHERE source_session_id = 'a5000000-0000-4000-8000-000000000001'), 1,
  'no mismatched retry created a second project');
SELECT is(
  (SELECT status FROM public.wizard_sessions WHERE id = 'a5000000-0000-4000-8000-000000000001'),
  'approved',
  'the approved session stayed approved after mismatched retries'
);

-- Unique source_session_id is the final one-project-per-session backstop.
RESET ROLE;
SELECT throws_ok($$ INSERT INTO public.projects (owner_id, source_session_id, source_revision, name, approved_brief, approved_at)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000001', 1, 'Duplicate',
          '{"schemaVersion":1,"revision":1}'::jsonb, now()) $$,
  '23505', NULL, 'the unique source_session_id constraint rejects a second project for the same session');

-- ---------------------------------------------------------------------------
-- 5. Approved data is immutable
-- ---------------------------------------------------------------------------
-- As the table owner (postgres): the terminal guard rejects any UPDATE to the
-- approved session row, so the plan cannot be edited/re-opened even with DDL
-- privileges.
SELECT throws_ok($$ UPDATE public.wizard_sessions SET status = 'draft', revision = 2 WHERE id = 'a5000000-0000-4000-8000-000000000001' $$,
  '23514', NULL, 'the terminal guard rejects re-opening the approved session even as postgres');
SELECT throws_ok($$ UPDATE public.wizard_sessions SET approved_at = now() WHERE id = 'a5000000-0000-4000-8000-000000000001' $$,
  '23514', NULL, 'the terminal guard rejects any UPDATE to the approved session row');
SELECT ok(
  (SELECT status = 'approved' AND revision = 1 AND reviewed_revision = 1
          AND review_snapshot = (SELECT approved_brief FROM public.projects WHERE source_session_id = 'a5000000-0000-4000-8000-000000000001')
     FROM public.wizard_sessions WHERE id = 'a5000000-0000-4000-8000-000000000001'),
  'the approved session row stayed frozen after the rejected re-open attempts'
);

-- As the writer (RLS-scoped): approved answers are read-only; approved_brief
-- and the structural project fields are not in the column-level UPDATE grant.
SET LOCAL ROLE amo_app_writer;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
WITH u AS (
  UPDATE public.wizard_answers SET answers = '{"schemaVersion":1,"tampered":true}'::jsonb
   WHERE session_id = 'a5000000-0000-4000-8000-000000000001' RETURNING 1
)
SELECT is((SELECT count(*)::int FROM u), 0, 'writer UPDATE on approved answers affects 0 rows');
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers)
  VALUES ('a5000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 2, '{"schemaVersion":1}'::jsonb) $$,
  '42501', NULL, 'writer INSERT into approved answers is denied by the parent-status RLS policy');
SELECT throws_ok($$ UPDATE public.projects SET approved_brief = '{}'::jsonb
  WHERE source_session_id = 'a5000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'writer cannot rewrite projects.approved_brief (not in the UPDATE grant)');
SELECT throws_ok($$ UPDATE public.roadmap_phases SET title = 'Hijacked'
  WHERE project_id = (SELECT id FROM public.projects WHERE source_session_id = 'a5000000-0000-4000-8000-000000000001') $$,
  '42501', NULL, 'writer cannot rewrite roadmap_phases structural fields (not in the UPDATE grant)');
SELECT throws_ok($$ UPDATE public.project_tasks SET title = 'Hijacked'
  WHERE phase_id IN (SELECT id FROM public.roadmap_phases WHERE project_id = (SELECT id FROM public.projects WHERE source_session_id = 'a5000000-0000-4000-8000-000000000001')) $$,
  '42501', NULL, 'writer cannot rewrite project_tasks structural fields (not in the UPDATE grant)');
RESET ROLE;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT throws_ok($$ UPDATE public.projects SET approved_brief = '{}'::jsonb WHERE source_session_id = 'a5000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'authenticated cannot UPDATE projects directly');
SELECT ok(
  (SELECT p.approved_brief = s.review_snapshot
          AND (SELECT count(*)::int FROM public.project_tasks pt
                JOIN public.roadmap_phases rp ON rp.id = pt.phase_id
               WHERE rp.project_id = p.id) = 3
     FROM public.projects p JOIN public.wizard_sessions s ON s.id = p.source_session_id
    WHERE p.source_session_id = 'a5000000-0000-4000-8000-000000000001'),
  'the approved brief and task rows are unchanged after all tamper attempts'
);

-- ---------------------------------------------------------------------------
-- 6. B is denied approval and cannot read A's approved project
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000001''::uuid, 1)', 'AMO02', NULL,
  'B cannot approve (or retry) A''s approved session');
SELECT is((SELECT count(*)::int FROM public.projects), 0,
  'B sees no projects through the owner-scoped read path');
SELECT is((SELECT count(*)::int FROM public.roadmap_phases), 0,
  'B sees no phases through the owner-scoped read path');
SELECT is((SELECT count(*)::int FROM public.project_tasks), 0,
  'B sees no tasks through the owner-scoped read path');

SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.projects), 1,
  'A sees exactly its one approved project');
SELECT is((SELECT count(*)::int FROM public.roadmap_phases), 2,
  'A sees its two approved phases');
SELECT is((SELECT count(*)::int FROM public.project_tasks), 3,
  'A sees its three approved tasks');

-- ---------------------------------------------------------------------------
-- 7. Rollback: an injected mid-transaction failure leaves zero partial rows
-- ---------------------------------------------------------------------------
RESET ROLE;
CREATE FUNCTION public._amo_pgtap_fail_task() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'injected approval failure';
END;
$$;
CREATE TRIGGER _amo_pgtap_fail_task_trg
  BEFORE INSERT ON public.project_tasks
  FOR EACH ROW EXECUTE FUNCTION public._amo_pgtap_fail_task();

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT throws_ok('SELECT public.approve_wizard(''a5000000-0000-4000-8000-000000000002''::uuid, 1)', 'P0001', 'injected approval failure',
  'a failure while inserting project_tasks aborts the whole approval');
RESET ROLE;
DROP TRIGGER _amo_pgtap_fail_task_trg ON public.project_tasks;
DROP FUNCTION public._amo_pgtap_fail_task();

SELECT is((SELECT count(*)::int FROM public.projects WHERE source_session_id = 'a5000000-0000-4000-8000-000000000002'), 0,
  'rollback: no project row remains for the failed approval');
SELECT ok(
  (SELECT status = 'review' AND revision = 1 AND reviewed_revision = 1 AND approved_at IS NULL
     FROM public.wizard_sessions WHERE id = 'a5000000-0000-4000-8000-000000000002'),
  'rollback: the session remains in review at revision 1 with no approved_at'
);
SELECT is((SELECT count(*)::int FROM public.roadmap_phases), 2,
  'rollback: no phase rows from the failed approval remain (still only S1''s two phases)');
SELECT is((SELECT count(*)::int FROM public.project_tasks), 3,
  'rollback: no task rows from the failed approval remain (still only S1''s three tasks)');
SELECT is((SELECT count(*)::int FROM public.projects), 1,
  'rollback: still exactly one project overall');

-- The same reviewed session can be approved once the failure cause is gone.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT set_config('amo.project2_json', public.approve_wizard('a5000000-0000-4000-8000-000000000002'::uuid, 1)::text, true);
RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM public.projects WHERE source_session_id = 'a5000000-0000-4000-8000-000000000002'),
  1,
  'retry after rollback creates exactly one project for S2'
);
SELECT ok(
  (SELECT s.status = 'approved' AND s.approved_at IS NOT NULL AND p.approved_at = s.approved_at
     FROM public.wizard_sessions s JOIN public.projects p ON p.source_session_id = s.id
    WHERE s.id = 'a5000000-0000-4000-8000-000000000002'),
  'the retry after rollback marks S2 approved with the project timestamp'
);
SELECT is((SELECT count(*)::int FROM public.projects), 2, 'two projects exist after the post-rollback retry');
SELECT is((SELECT count(*)::int FROM public.roadmap_phases), 4, 'four phases exist after the post-rollback retry');
SELECT is((SELECT count(*)::int FROM public.project_tasks), 6, 'six tasks exist after the post-rollback retry');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT is(
  public.approve_wizard('a5000000-0000-4000-8000-000000000002'::uuid, 1)::jsonb,
  current_setting('amo.project2_json')::jsonb,
  'retrying S2 again returns the identical committed project'
);

SELECT * FROM finish();
ROLLBACK;
