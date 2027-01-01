-- AMO-40 — wizard draft RPCs: start_wizard, save_wizard_step, prepare_review.
--
-- Covers: grants/ownership (private SECURITY DEFINER helpers owned by
-- amo_app_writer, public SECURITY INVOKER wrappers, no broad EXECUTE leak, no
-- lingering SET membership / CREATE on private), anon denied, missing/invalid
-- identity, A creates/resumes/saves own draft, B denied (no cross-owner leak),
-- optimistic revision conflicts, contiguous step ordering, separate
-- suggestions channel, no-op unchanged saves, review freeze (accepted-only
-- snapshot built from saved answers), idempotent prepare at the frozen
-- revision, review -> draft edits (step 2 and step 4) clearing the review and
-- downstream suggestions while retaining downstream accepted answers, invalid
-- review content rejected (AMO11), approved/abandoned sessions rejected, and
-- no direct client DML. Runs as postgres; every fixture and role switch is
-- transaction-local and rolled back at the end.
BEGIN;
SELECT plan(113);

-- This file runs as postgres and only switches to anon/authenticated, so it
-- does NOT take a transaction-local amo_app_writer membership: the catalog
-- assertions below can then prove the migration left no SET membership behind.

-- ---------------------------------------------------------------------------
-- Fixtures (JSON set as transaction-local GUCs so every role can read them).
-- The DB is not a Zod validator: fixtures are minimal object shapes that
-- satisfy the DB-level constraints and the snapshot builder's service-graph
-- checks; full contract validation is covered by tests/contracts-*.test.mts.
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
SELECT set_config('amo.diagnostics_v2', $j${
  "schemaVersion": 1,
  "goals": ["Qualify leads before booking viewings", "Route hot leads to the owner"],
  "tools": ["WhatsApp Business"],
  "volume": {"monthlyInquiries": 150},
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
SELECT set_config('amo.suggestion_step3', $j${
  "schemaVersion": 1,
  "inputRevision": 2,
  "generatedAt": "2026-12-23T00:00:00Z",
  "recommendations": [{"serviceId": "viewing-scheduling"}]
}$j$, true);
SELECT set_config('amo.suggestion_step1', $j${
  "schemaVersion": 1,
  "inputRevision": 0,
  "generatedAt": "2026-12-22T23:00:00Z",
  "profile": {"schemaVersion": 1, "company": {"name": "Harbourview Realty (AI guess)", "website": null}}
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
SELECT set_config('amo.step4_v2', $j${
  "schemaVersion": 1,
  "executiveSummary": "Roll out lead qualification first, then scale carefully.",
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
  "nextAction": "Review the weekly pipeline",
  "assumptions": ["Owner can review leads daily"]
}$j$, true);

-- Direct fixtures for terminal / malformed / not-ready states (inserted as
-- postgres, bypassing RLS; they are test-only and rolled back).
--   a4...3: abandoned session (terminal).
--   a4...4: approved session with a self-consistent frozen review (no project
--           needed for save/prepare rejection; approve's missing-project path
--           is covered in rpc_approval_test.sql).
--   a4...5: draft with current_step 2 only (review not ready).
--   a4...6: draft with all answers but zero accepted recommendations.
--   a4...7: draft whose selectedServiceIds != accepted recommendations.
--   a4...8: draft whose roadmap phase references a non-selected/rejected service.
--   a4...9: draft with an empty roadmap phases array.
INSERT INTO public.wizard_sessions
  (id, owner_id, current_step, status, revision, reviewed_revision, review_snapshot, approved_at)
VALUES
  ('a4000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 2, 'abandoned', 1, NULL, NULL, NULL),
  ('a4000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 4, 'approved', 2, 2,
   '{"schemaVersion":1,"revision":2,"capturedAt":"2026-12-23T00:00:00Z"}', '2026-12-23T00:00:00Z'),
  ('a3000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 2, 'draft', 1, NULL, NULL, NULL),
  ('a3000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 4, 'draft', 4, NULL, NULL, NULL),
  ('a3000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 4, 'draft', 4, NULL, NULL, NULL),
  ('a3000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', 4, 'draft', 4, NULL, NULL, NULL),
  ('a3000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', 4, 'draft', 4, NULL, NULL, NULL);

INSERT INTO public.wizard_answers (session_id, owner_id, step, answers, suggestions)
VALUES
  -- a4...5: only step 1 (and step 2 missing despite current_step 2 for step-1-only test)
  ('a3000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 1,
   current_setting('amo.profile')::jsonb, NULL),
  -- a4...6: no accepted recommendation
  ('a3000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 1,
   current_setting('amo.profile')::jsonb, NULL),
  ('a3000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 2,
   current_setting('amo.diagnostics')::jsonb, NULL),
  ('a3000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 3,
   '{"schemaVersion":1,"recommendations":[{"serviceId":"lead-qualification","decision":"rejected"}]}'::jsonb, NULL),
  ('a3000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 4,
   current_setting('amo.step4')::jsonb, NULL),
  -- a4...7: selectedServiceIds names the rejected service
  ('a3000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 1,
   current_setting('amo.profile')::jsonb, NULL),
  ('a3000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 2,
   current_setting('amo.diagnostics')::jsonb, NULL),
  ('a3000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 3,
   current_setting('amo.recommendations')::jsonb, NULL),
  ('a3000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 4,
   jsonb_set(current_setting('amo.step4')::jsonb, '{selectedServiceIds}', '["crm-integration"]'::jsonb), NULL),
  -- a4...8: phase serviceIds references the rejected service
  ('a3000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', 1,
   current_setting('amo.profile')::jsonb, NULL),
  ('a3000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', 2,
   current_setting('amo.diagnostics')::jsonb, NULL),
  ('a3000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', 3,
   current_setting('amo.recommendations')::jsonb, NULL),
  ('a3000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', 4,
   jsonb_set(current_setting('amo.step4')::jsonb, '{roadmap,phases,0,serviceIds}', '["crm-integration"]'::jsonb), NULL),
  -- a4...9: empty roadmap
  ('a3000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', 1,
   current_setting('amo.profile')::jsonb, NULL),
  ('a3000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', 2,
   current_setting('amo.diagnostics')::jsonb, NULL),
  ('a3000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', 3,
   current_setting('amo.recommendations')::jsonb, NULL),
  ('a3000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', 4,
   jsonb_set(current_setting('amo.step4')::jsonb, '{roadmap,phases}', '[]'::jsonb), NULL);

-- ---------------------------------------------------------------------------
-- 1. Catalog: ownership, SECURITY DEFINER/INVOKER split, grants, schema ACL
-- ---------------------------------------------------------------------------
SELECT is(
  (SELECT array_agg(p.proname::text ORDER BY p.proname)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     JOIN pg_roles r ON r.oid = p.proowner
    WHERE n.nspname = 'private' AND p.prosecdef AND r.rolname = 'amo_app_writer'),
  ARRAY['approve_wizard', 'get_strategy_workspace', 'prepare_review', 'reserve_ai_inference', 'reserve_ai_model_call', 'save_strategy_workspace', 'save_wizard_step', 'settle_ai_model_call', 'start_wizard']::text[],
  'the SECURITY DEFINER RPC helpers (wizard, AI budgets and strategy workspace) are owned by amo_app_writer'
);

SELECT is(
  (SELECT array_agg(p.proname::text ORDER BY p.proname)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     JOIN pg_roles r ON r.oid = p.proowner
    WHERE n.nspname = 'private' AND NOT p.prosecdef AND r.rolname = 'amo_app_writer'),
  ARRAY['approved_project_json', 'build_review_snapshot', 'require_owner_id', 'wizard_draft_json']::text[],
  'internal RPC helpers are SECURITY INVOKER and also owned by amo_app_writer'
);

SELECT is(
  (SELECT array_agg(p.proname::text ORDER BY p.proname)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('start_wizard', 'save_wizard_step', 'prepare_review', 'approve_wizard')
      AND NOT p.prosecdef),
  ARRAY['approve_wizard', 'prepare_review', 'save_wizard_step', 'start_wizard']::text[],
  'four public SECURITY INVOKER wrappers exist for authenticated'
);

SELECT is(
  (SELECT count(*)::int
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('start_wizard', 'save_wizard_step', 'prepare_review', 'approve_wizard')
      AND p.prosecdef),
  0,
  'no public RPC wrapper is SECURITY DEFINER'
);

SELECT is(
  (SELECT array_agg(p.proname::text ORDER BY p.proname)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('private', 'public')
      AND p.proname IN ('start_wizard', 'save_wizard_step', 'prepare_review', 'approve_wizard', 'require_owner_id',
                        'build_review_snapshot', 'wizard_draft_json', 'approved_project_json')
      AND (position('search_path=' in array_to_string(p.proconfig, ',')) = 0)),
  NULL::text[],
  'every RPC helper and wrapper pins an empty search_path'
);

SELECT ok(
  has_function_privilege('authenticated', 'public.start_wizard(uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.save_wizard_step(uuid, integer, integer, jsonb, jsonb)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.prepare_review(uuid, integer)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.approve_wizard(uuid, integer, integer)', 'EXECUTE'),
  'authenticated can execute the four public wrappers'
);

SELECT ok(
  has_function_privilege('authenticated', 'private.start_wizard(uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'private.save_wizard_step(uuid, integer, integer, jsonb, jsonb)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'private.prepare_review(uuid, integer)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'private.approve_wizard(uuid, integer, integer)', 'EXECUTE'),
  'authenticated can execute the four private RPC helpers (invoker wrapper call chain only)'
);

SELECT ok(
  NOT has_function_privilege('authenticated', 'private.require_owner_id()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.build_review_snapshot(integer, timestamptz, jsonb, jsonb, jsonb, jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.wizard_draft_json(public.wizard_sessions)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.approved_project_json(uuid)', 'EXECUTE'),
  'authenticated cannot execute the internal RPC helpers'
);

SELECT ok(
  NOT has_function_privilege('anon', 'public.start_wizard(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.save_wizard_step(uuid, integer, integer, jsonb, jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.prepare_review(uuid, integer)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.approve_wizard(uuid, integer, integer)', 'EXECUTE'),
  'anon has no EXECUTE on any public wrapper'
);

SELECT ok(
  NOT has_function_privilege('service_role', 'public.start_wizard(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'public.save_wizard_step(uuid, integer, integer, jsonb, jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'public.prepare_review(uuid, integer)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'public.approve_wizard(uuid, integer, integer)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'private.start_wizard(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'private.approve_wizard(uuid, integer, integer)', 'EXECUTE'),
  'service_role has no EXECUTE on RPC wrappers or private helpers'
);

SELECT ok(
  NOT has_function_privilege('anon', 'private.start_wizard(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'private.save_wizard_step(uuid, integer, integer, jsonb, jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'private.prepare_review(uuid, integer)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'private.approve_wizard(uuid, integer, integer)', 'EXECUTE'),
  'anon has no EXECUTE on any private RPC helper'
);

SELECT ok(
  (SELECT bool_and(p.proname <> 'public' AND NOT EXISTS (
     SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0
   ))
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('private', 'public')
      AND p.proname IN ('start_wizard', 'save_wizard_step', 'prepare_review', 'approve_wizard',
                        'require_owner_id', 'build_review_snapshot', 'wizard_draft_json', 'approved_project_json')),
  'no RPC helper or wrapper grants EXECUTE to PUBLIC'
);

SELECT ok(
  NOT has_schema_privilege('amo_app_writer', 'private', 'CREATE')
  AND has_schema_privilege('amo_app_writer', 'private', 'USAGE')
  AND NOT has_schema_privilege('anon', 'private', 'USAGE')
  AND NOT has_schema_privilege('service_role', 'private', 'USAGE'),
  'post-migration private schema ACL is back to baseline (writer USAGE only, no CREATE)'
);

SELECT ok(
  NOT EXISTS (
    SELECT 1
      FROM pg_auth_members am
      JOIN pg_roles m ON m.oid = am.member
      JOIN pg_roles r ON r.oid = am.roleid
     WHERE m.rolname = 'postgres' AND r.rolname = 'amo_app_writer' AND am.set_option
  ),
  'no lingering SET membership for postgres on amo_app_writer after the ownership transfer'
);

SELECT ok(
  (SELECT bool_and(p.prosecdef AND pg_get_userbyid(p.proowner) = 'amo_app_writer')
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private' AND p.proname IN ('start_wizard', 'save_wizard_step', 'prepare_review', 'approve_wizard')),
  'the four private RPC helpers are SECURITY DEFINER owned by amo_app_writer (RLS applies to the writer)'
);

-- ---------------------------------------------------------------------------
-- 2. anon is denied at the wrapper/helper grant layer
-- ---------------------------------------------------------------------------
SET LOCAL ROLE anon;
SELECT throws_ok('SELECT public.start_wizard()', '42501', NULL, 'anon cannot call start_wizard');
SELECT throws_ok('SELECT public.save_wizard_step(NULL, 1, 0, ''{}''::jsonb)', '42501', NULL, 'anon cannot call save_wizard_step');
SELECT throws_ok('SELECT public.prepare_review(NULL, 0)', '42501', NULL, 'anon cannot call prepare_review');
SELECT throws_ok('SELECT public.approve_wizard(NULL, 0)', '42501', NULL, 'anon cannot call approve_wizard');
RESET ROLE;

-- authenticated cannot call the internal helpers directly (no EXECUTE).
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT throws_ok('SELECT private.require_owner_id()', '42501', NULL, 'authenticated cannot call private.require_owner_id directly');
SELECT throws_ok('SELECT private.build_review_snapshot(1, now(), ''{}''::jsonb, ''{}''::jsonb, ''{}''::jsonb, ''{}''::jsonb)', '42501', NULL,
  'authenticated cannot call private.build_review_snapshot directly');
SELECT throws_ok('SELECT private.approved_project_json(gen_random_uuid())', '42501', NULL,
  'authenticated cannot call private.approved_project_json directly');

-- No direct client DML on the core tables.
SELECT throws_ok($$ INSERT INTO public.wizard_sessions (owner_id) VALUES ('a0000000-0000-4000-8000-000000000001') $$,
  '42501', NULL, 'authenticated cannot INSERT wizard_sessions directly');
SELECT throws_ok($$ UPDATE public.wizard_sessions SET current_step = 2 WHERE id = 'a3000000-0000-4000-8000-000000000005' $$,
  '42501', NULL, 'authenticated cannot UPDATE wizard_sessions directly');
SELECT throws_ok($$ DELETE FROM public.wizard_sessions WHERE id = 'a3000000-0000-4000-8000-000000000005' $$,
  '42501', NULL, 'authenticated cannot DELETE wizard_sessions directly');
SELECT throws_ok($$ INSERT INTO public.wizard_answers (session_id, owner_id, step, answers) VALUES ('a3000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 1, '{}'::jsonb) $$,
  '42501', NULL, 'authenticated cannot INSERT wizard_answers directly');
SELECT throws_ok($$ INSERT INTO public.projects (owner_id, source_session_id, source_revision, name, approved_brief) VALUES ('a0000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000005', 0, 'x', '{}'::jsonb) $$,
  '42501', NULL, 'authenticated cannot INSERT projects directly');
RESET ROLE;

-- ---------------------------------------------------------------------------
-- 3. Missing / invalid identity is rejected with AMO01
-- ---------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{}';
SELECT throws_ok('SELECT public.start_wizard()', 'AMO01', NULL, 'start_wizard rejects a missing owner claim');
SELECT throws_ok('SELECT public.save_wizard_step(''a4000000-0000-4000-8000-000000000001''::uuid, 1, 0, ''{}''::jsonb)', 'AMO01', NULL,
  'save_wizard_step rejects a missing owner claim');
SELECT throws_ok('SELECT public.prepare_review(''a4000000-0000-4000-8000-000000000001''::uuid, 0)', 'AMO01', NULL,
  'prepare_review rejects a missing owner claim');
SELECT throws_ok('SELECT public.approve_wizard(''a4000000-0000-4000-8000-000000000001''::uuid, 0)', 'AMO01', NULL,
  'approve_wizard rejects a missing owner claim');
SET LOCAL request.jwt.claims = '{"sub":"not-a-uuid","role":"authenticated"}';
SELECT throws_ok('SELECT public.start_wizard()', 'AMO01', NULL, 'start_wizard maps a malformed owner claim to AMO01');
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';

-- ---------------------------------------------------------------------------
-- 4. A creates and resumes its own draft (start_wizard)
-- ---------------------------------------------------------------------------
SELECT ok(
  (public.start_wizard('a4000000-0000-4000-8000-000000000001'::uuid) -> 'id') = '"a4000000-0000-4000-8000-000000000001"'::jsonb
  AND (public.start_wizard('a4000000-0000-4000-8000-000000000001'::uuid) ->> 'revision')::int = 0
  AND (public.start_wizard('a4000000-0000-4000-8000-000000000001'::uuid) ->> 'currentStep')::int = 1
  AND public.start_wizard('a4000000-0000-4000-8000-000000000001'::uuid) ->> 'status' = 'draft',
  'A start_wizard(explicit id) creates a draft at revision 0, step 1'
);
SELECT ok(
  (public.start_wizard('a4000000-0000-4000-8000-000000000001'::uuid) -> 'answers') = '{}'::jsonb
  AND (public.start_wizard('a4000000-0000-4000-8000-000000000001'::uuid) -> 'suggestions') = '{}'::jsonb
  AND (public.start_wizard('a4000000-0000-4000-8000-000000000001'::uuid) -> 'reviewSnapshot') = 'null'::jsonb
  AND (public.start_wizard('a4000000-0000-4000-8000-000000000001'::uuid) -> 'reviewedRevision') = 'null'::jsonb
  AND (public.start_wizard('a4000000-0000-4000-8000-000000000001'::uuid) -> 'approvedAt') = 'null'::jsonb,
  'a fresh draft has empty answers/suggestions and no review/approval fields'
);
SELECT is(
  (SELECT count(*)::int FROM public.wizard_sessions WHERE id = 'a4000000-0000-4000-8000-000000000001' AND owner_id = 'a0000000-0000-4000-8000-000000000001'),
  1,
  'the created draft is owned by A'
);
SELECT is(
  public.start_wizard('a4000000-0000-4000-8000-000000000001'::uuid) ->> 'id',
  'a4000000-0000-4000-8000-000000000001',
  'start_wizard(explicit id) resumes the same draft (idempotent)'
);
SELECT is(
  (public.start_wizard() ->> 'id')::uuid,
  'a4000000-0000-4000-8000-000000000001'::uuid,
  'start_wizard() with no id resumes A''s newest draft/review'
);
SELECT is(
  (public.start_wizard('a4000000-0000-4000-8000-000000000010'::uuid) ->> 'id')::uuid,
  'a4000000-0000-4000-8000-000000000010'::uuid,
  'start_wizard with a free client id creates the draft under that id'
);
SELECT is(
  (SELECT count(*)::int FROM public.wizard_sessions WHERE id = 'a4000000-0000-4000-8000-000000000010' AND owner_id = 'a0000000-0000-4000-8000-000000000001'),
  1,
  'the free-id draft exists for A'
);

-- ---------------------------------------------------------------------------
-- 5. B is denied access to A's drafts (no cross-owner leak)
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims = '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT throws_ok('SELECT public.start_wizard(''a4000000-0000-4000-8000-000000000001''::uuid)', 'AMO02', NULL,
  'B cannot resume (or probe) A''s session by id');
SELECT throws_ok('SELECT public.start_wizard(''a4000000-0000-4000-8000-000000000010''::uuid)', 'AMO02', NULL,
  'B cannot take over a free-id session owned by A');
SELECT throws_ok('SELECT public.save_wizard_step(''a4000000-0000-4000-8000-000000000001''::uuid, 1, 0, ''{}''::jsonb)', 'AMO02', NULL,
  'B cannot save a step on A''s session');
SELECT throws_ok('SELECT public.prepare_review(''a4000000-0000-4000-8000-000000000001''::uuid, 0)', 'AMO02', NULL,
  'B cannot prepare a review on A''s session');
SELECT is(
  (SELECT count(*)::int FROM public.wizard_sessions WHERE id IN ('a4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000010')),
  0,
  'B cannot see A''s sessions via the owner-scoped read path'
);
SELECT ok(
  (public.start_wizard('b4000000-0000-4000-8000-000000000001'::uuid) ->> 'id')::uuid = 'b4000000-0000-4000-8000-000000000001'::uuid,
  'B can create/resume its own draft'
);
SELECT throws_ok('SELECT public.save_wizard_step(''a4000000-0000-4000-8000-000000000001''::uuid, 1, 0, ''{}''::jsonb)', 'AMO02', NULL,
  'B still cannot save on A''s session after creating its own');

-- back to A
SET LOCAL request.jwt.claims = '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT throws_ok('SELECT public.start_wizard(''b4000000-0000-4000-8000-000000000001''::uuid)', 'AMO02', NULL,
  'A cannot resume B''s session');

-- ---------------------------------------------------------------------------
-- 6. save_wizard_step: revision, ordering, suggestions, no-op, validation
-- ---------------------------------------------------------------------------
SELECT ok(
  (public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 1, 0,
     current_setting('amo.profile')::jsonb, current_setting('amo.suggestion_step1')::jsonb) ->> 'revision')::int = 1
  AND (public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 1, 1,
     current_setting('amo.profile')::jsonb, current_setting('amo.suggestion_step1')::jsonb) ->> 'currentStep')::int = 2,
  'saving step 1 bumps revision once (0 -> 1) and advances currentStep to 2'
);
SELECT ok(
  (SELECT a.answers = current_setting('amo.profile')::jsonb
          AND a.suggestions = current_setting('amo.suggestion_step1')::jsonb
          AND NOT (a.answers ? 'inputRevision')
     FROM public.wizard_answers a
    WHERE a.session_id = 'a4000000-0000-4000-8000-000000000001' AND a.step = 1),
  'step 1 answers and suggestions are stored in separate columns (suggestions never merged into answers)'
);
SELECT is(
  (SELECT revision FROM public.wizard_sessions WHERE id = 'a4000000-0000-4000-8000-000000000001'),
  1,
  'session revision is 1 after the step 1 save'
);

SELECT throws_ok($$ SELECT public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 2, 0, '{}'::jsonb) $$,
  'AMO03', NULL, 'a stale expected revision is rejected with AMO03');
SELECT is(
  (SELECT revision FROM public.wizard_sessions WHERE id = 'a4000000-0000-4000-8000-000000000001'),
  1,
  'the stale save did not change the revision or write anything'
);
SELECT throws_ok($$ SELECT public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 3, 1, '{}'::jsonb) $$,
  'AMO07', NULL, 'step 3 cannot be saved while the frontier is step 2 (STEP_NOT_READY)');
SELECT is(
  (SELECT revision FROM public.wizard_sessions WHERE id = 'a4000000-0000-4000-8000-000000000001'),
  1,
  'the skipped-step save did not change the session'
);

SELECT ok(
  (public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 2, 1,
     current_setting('amo.diagnostics')::jsonb, current_setting('amo.suggestion_step3')::jsonb) ->> 'revision')::int = 2,
  'saving step 2 bumps revision 1 -> 2'
);
SELECT is(
  (public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 2, 2,
     current_setting('amo.diagnostics')::jsonb, NULL) ->> 'revision')::int,
  2,
  're-saving an unchanged step does not bump the revision'
);
SELECT is(
  (public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 2, 2,
     current_setting('amo.diagnostics')::jsonb, NULL) ->> 'currentStep')::int,
  3,
  're-saving an unchanged step keeps the frontier at step 3'
);
SELECT is(
  (public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 2, 2,
     current_setting('amo.diagnostics_v2')::jsonb, NULL) ->> 'revision')::int,
  3,
  'a changed earlier step bumps the revision once (2 -> 3)'
);
SELECT is(
  (public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 3, 3,
     current_setting('amo.recommendations')::jsonb, current_setting('amo.suggestion_step3')::jsonb) ->> 'revision')::int,
  4,
  'saving step 3 bumps revision 3 -> 4'
);
SELECT ok(
  (SELECT s.suggestions = current_setting('amo.suggestion_step3')::jsonb
     FROM public.wizard_answers s
    WHERE s.session_id = 'a4000000-0000-4000-8000-000000000001' AND s.step = 3),
  'step 3 suggestions are stored separately from the accepted recommendations'
);
SELECT ok(
  (public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 4, 4,
     current_setting('amo.step4')::jsonb, NULL) ->> 'revision')::int = 5
  AND (public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 4, 5,
     current_setting('amo.step4')::jsonb, NULL) ->> 'currentStep')::int = 4,
  'saving step 4 reaches revision 5 with currentStep 4 (no step 5)'
);
SELECT is(
  (public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 4, 5,
     current_setting('amo.step4')::jsonb, NULL) ->> 'status'),
  'draft',
  'saving steps keeps the session in draft'
);
SELECT is(
  (SELECT count(*)::int FROM public.wizard_answers WHERE session_id = 'a4000000-0000-4000-8000-000000000001'),
  4,
  'one answer row per step exists (upsert, not duplicate inserts)'
);

-- argument validation
SELECT throws_ok($$ SELECT public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 5, 5, '{}'::jsonb) $$,
  'AMO05', NULL, 'step 5 is rejected as invalid input');
SELECT throws_ok($$ SELECT public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 0, 5, '{}'::jsonb) $$,
  'AMO05', NULL, 'step 0 is rejected as invalid input');
SELECT throws_ok($$ SELECT public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 1, 5, '[]'::jsonb) $$,
  'AMO05', NULL, 'non-object answers are rejected as invalid input');
SELECT throws_ok($$ SELECT public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 1, 5, '{}'::jsonb, '"suggestion"'::jsonb) $$,
  'AMO05', NULL, 'non-object suggestions are rejected as invalid input');
SELECT throws_ok($$ SELECT public.save_wizard_step(NULL, 1, 5, '{}'::jsonb) $$,
  'AMO05', NULL, 'a NULL session id is rejected as invalid input');
SELECT throws_ok($$ SELECT public.save_wizard_step('a4000000-0000-4000-8000-000000000001'::uuid, 1, -1, '{}'::jsonb) $$,
  'AMO05', NULL, 'a negative expected revision is rejected as invalid input');

-- ---------------------------------------------------------------------------
-- 7. prepare_review: prerequisites, freeze, idempotency, content checks
-- ---------------------------------------------------------------------------
-- a4...5 is a draft at current_step 2: review is not ready.
SELECT throws_ok('SELECT public.prepare_review(''a3000000-0000-4000-8000-000000000005''::uuid, 1)', 'AMO09', NULL,
  'prepare_review rejects a draft that has not reached step 4 (REVIEW_NOT_READY)');

-- a4...6..9 are drafts at step 4 with all answers but invalid review content.
SELECT throws_ok('SELECT public.prepare_review(''a3000000-0000-4000-8000-000000000006''::uuid, 4)', 'AMO11', NULL,
  'prepare_review rejects a review with no accepted recommendation');
SELECT throws_ok('SELECT public.prepare_review(''a3000000-0000-4000-8000-000000000007''::uuid, 4)', 'AMO11', NULL,
  'prepare_review rejects selectedServiceIds that are not the accepted recommendations');
SELECT throws_ok('SELECT public.prepare_review(''a3000000-0000-4000-8000-000000000008''::uuid, 4)', 'AMO11', NULL,
  'prepare_review rejects a roadmap phase referencing a rejected/unselected service');
SELECT throws_ok('SELECT public.prepare_review(''a3000000-0000-4000-8000-000000000009''::uuid, 4)', 'AMO11', NULL,
  'prepare_review rejects an empty roadmap');
SELECT ok(
  (SELECT bool_and(status = 'draft' AND revision = 4 AND reviewed_revision IS NULL AND review_snapshot IS NULL)
     FROM public.wizard_sessions
    WHERE id IN ('a3000000-0000-4000-8000-000000000006', 'a3000000-0000-4000-8000-000000000007',
                 'a3000000-0000-4000-8000-000000000008', 'a3000000-0000-4000-8000-000000000009')),
  'rejected prepare_review calls leave the draft rows untouched'
);

-- Build S2 (a4...2) through the RPCs: steps 1-4 then prepare_review.
SELECT is((public.start_wizard('a4000000-0000-4000-8000-000000000002'::uuid) ->> 'revision')::int, 0,
  'S2 draft starts at revision 0');
SELECT is((public.save_wizard_step('a4000000-0000-4000-8000-000000000002'::uuid, 1, 0, current_setting('amo.profile')::jsonb) ->> 'revision')::int, 1,
  'S2 step 1 saved at revision 1');
SELECT is((public.save_wizard_step('a4000000-0000-4000-8000-000000000002'::uuid, 2, 1, current_setting('amo.diagnostics')::jsonb) ->> 'revision')::int, 2,
  'S2 step 2 saved at revision 2');
SELECT is((public.save_wizard_step('a4000000-0000-4000-8000-000000000002'::uuid, 3, 2,
    current_setting('amo.recommendations')::jsonb, current_setting('amo.suggestion_step3')::jsonb) ->> 'revision')::int, 3,
  'S2 step 3 saved at revision 3 (with a separate AI suggestion)');
SELECT is((public.save_wizard_step('a4000000-0000-4000-8000-000000000002'::uuid, 4, 3, current_setting('amo.step4')::jsonb) ->> 'revision')::int, 4,
  'S2 step 4 saved at revision 4');

SELECT throws_ok('SELECT public.prepare_review(''a4000000-0000-4000-8000-000000000002''::uuid, 3)', 'AMO03', NULL,
  'prepare_review rejects a stale expected revision');

SELECT ok(
  (public.prepare_review('a4000000-0000-4000-8000-000000000002'::uuid, 4) ->> 'status') = 'review'
  AND (public.prepare_review('a4000000-0000-4000-8000-000000000002'::uuid, 5) ->> 'revision')::int = 5
  AND (public.prepare_review('a4000000-0000-4000-8000-000000000002'::uuid, 5) ->> 'reviewedRevision')::int = 5,
  'prepare_review freezes at reviewedRevision = revision = 5 and sets status review'
);
SELECT is(
  (public.prepare_review('a4000000-0000-4000-8000-000000000002'::uuid, 5) -> 'reviewSnapshot') ->> 'revision',
  '5',
  'reviewSnapshot.revision equals the reviewed revision'
);
SELECT ok(
  (SELECT s.status = 'review' AND s.current_step = 4 AND s.revision = 5 AND s.reviewed_revision = 5
          AND s.review_snapshot IS NOT NULL AND s.approved_at IS NULL
          AND s.reviewed_revision = s.revision
     FROM public.wizard_sessions s WHERE s.id = 'a4000000-0000-4000-8000-000000000002'),
  'the session row satisfies the review state CHECKs (status review, step 4, reviewed_revision = revision, no approved_at)'
);

-- Snapshot content: built from saved answers, accepted recommendations only.
SELECT ok(
  (SELECT (s.review_snapshot -> 'profile') = (SELECT a.answers FROM public.wizard_answers a WHERE a.session_id = s.id AND a.step = 1)
          AND (s.review_snapshot -> 'diagnostics') = (SELECT a.answers FROM public.wizard_answers a WHERE a.session_id = s.id AND a.step = 2)
          AND (s.review_snapshot -> 'strategyBrief') = (SELECT a.answers FROM public.wizard_answers a WHERE a.session_id = s.id AND a.step = 4)
     FROM public.wizard_sessions s WHERE s.id = 'a4000000-0000-4000-8000-000000000002'),
  'the frozen snapshot copies the saved profile, diagnostics and strategy brief exactly'
);
SELECT ok(
  (SELECT jsonb_array_length(s.review_snapshot -> 'recommendations') = 1
          AND (s.review_snapshot -> 'recommendations' -> 0 ->> 'serviceId') = 'lead-qualification'
          AND (s.review_snapshot -> 'recommendations' -> 0 ->> 'decision') = 'accepted'
     FROM public.wizard_sessions s WHERE s.id = 'a4000000-0000-4000-8000-000000000002'),
  'the snapshot contains the accepted recommendation only'
);
SELECT ok(
  (SELECT position('crm-integration' in s.review_snapshot::text) = 0
          AND position('viewing-scheduling' in s.review_snapshot::text) = 0
     FROM public.wizard_sessions s WHERE s.id = 'a4000000-0000-4000-8000-000000000002'),
  'rejected recommendations and AI suggestions never enter the frozen review snapshot'
);
SELECT ok(
  (SELECT (array_agg(k ORDER BY k)) = ARRAY['capturedAt', 'diagnostics', 'profile', 'recommendations', 'revision', 'schemaVersion', 'strategyBrief']
     FROM public.wizard_sessions s, LATERAL jsonb_object_keys(s.review_snapshot) k
    WHERE s.id = 'a4000000-0000-4000-8000-000000000002'),
  'the review snapshot has exactly the contract keys (no suggestions/owner/extra fields)'
);
SELECT ok(
  (SELECT (s.review_snapshot ->> 'capturedAt')::timestamptz IS NOT NULL
          AND (s.review_snapshot ->> 'schemaVersion')::int = 1
     FROM public.wizard_sessions s WHERE s.id = 'a4000000-0000-4000-8000-000000000002'),
  'the review snapshot carries a valid capturedAt timestamp and schemaVersion 1'
);

-- Idempotent re-call at the frozen revision: no UPDATE, same capturedAt.
SELECT set_config('amo.s2_captured_at', (SELECT review_snapshot ->> 'capturedAt' FROM public.wizard_sessions WHERE id = 'a4000000-0000-4000-8000-000000000002'), true);
SELECT set_config('amo.s2_updated_at', (SELECT updated_at::text FROM public.wizard_sessions WHERE id = 'a4000000-0000-4000-8000-000000000002'), true);
SELECT ok(
  (SELECT (public.prepare_review('a4000000-0000-4000-8000-000000000002'::uuid, 5) -> 'reviewSnapshot') ->> 'capturedAt') = current_setting('amo.s2_captured_at')
  AND (public.prepare_review('a4000000-0000-4000-8000-000000000002'::uuid, 5) ->> 'revision')::int = 5,
  'prepare_review is idempotent at the already-frozen revision (same snapshot/capturedAt, no bump)'
);
SELECT is(
  (SELECT updated_at::text FROM public.wizard_sessions WHERE id = 'a4000000-0000-4000-8000-000000000002'),
  current_setting('amo.s2_updated_at'),
  'the idempotent prepare_review did not UPDATE the session row'
);
SELECT throws_ok('SELECT public.prepare_review(''a4000000-0000-4000-8000-000000000002''::uuid, 4)', 'AMO03', NULL,
  're-running prepare_review with the pre-freeze revision is stale (AMO03)');

-- ---------------------------------------------------------------------------
-- 8. Review -> draft edits: clear the review, retain answers, drop suggestions
-- ---------------------------------------------------------------------------
SELECT ok(
  (public.save_wizard_step('a4000000-0000-4000-8000-000000000002'::uuid, 2, 5, current_setting('amo.diagnostics_v2')::jsonb) ->> 'revision')::int = 6
  AND (public.save_wizard_step('a4000000-0000-4000-8000-000000000002'::uuid, 2, 6, current_setting('amo.diagnostics_v2')::jsonb) ->> 'status') = 'draft'
  AND (public.save_wizard_step('a4000000-0000-4000-8000-000000000002'::uuid, 2, 6, current_setting('amo.diagnostics_v2')::jsonb) ->> 'reviewedRevision') IS NULL,
  'a changed answer on a reviewed session moves it back to draft and clears the frozen review (revision 5 -> 6)'
);
SELECT ok(
  (SELECT status = 'draft' AND revision = 6 AND current_step = 4 AND reviewed_revision IS NULL AND review_snapshot IS NULL
     FROM public.wizard_sessions WHERE id = 'a4000000-0000-4000-8000-000000000002'),
  'the edited review session has no frozen review fields and keeps currentStep 4'
);
SELECT ok(
  (SELECT count(*)::int = 4
     FROM public.wizard_answers a
    WHERE a.session_id = 'a4000000-0000-4000-8000-000000000002'),
  'downstream accepted answers are retained after an earlier-step edit (no DELETE grant by design)'
);
SELECT ok(
  (SELECT a.answers = current_setting('amo.diagnostics_v2')::jsonb
     FROM public.wizard_answers a
    WHERE a.session_id = 'a4000000-0000-4000-8000-000000000002' AND a.step = 2),
  'the edited step 2 answer is the new saved value'
);
SELECT ok(
  (SELECT s.suggestions IS NULL
     FROM public.wizard_answers s
    WHERE s.session_id = 'a4000000-0000-4000-8000-000000000002' AND s.step = 3),
  'stale downstream AI suggestions are dropped when an earlier step changes'
);
SELECT ok(
  (SELECT (public.save_wizard_step('a4000000-0000-4000-8000-000000000002'::uuid, 2, 6, current_setting('amo.diagnostics_v2')::jsonb) -> 'answers') ? 'step3'
          AND (public.save_wizard_step('a4000000-0000-4000-8000-000000000002'::uuid, 2, 6, current_setting('amo.diagnostics_v2')::jsonb) -> 'suggestions') = '{}'::jsonb
     FROM public.wizard_sessions s WHERE s.id = 'a4000000-0000-4000-8000-000000000002'),
  'the returned draft keeps downstream answers and has no stale suggestion channel'
);

-- Re-freeze at revision 6 -> 7, then edit step 4 (the other review -> draft path).
SELECT is((public.prepare_review('a4000000-0000-4000-8000-000000000002'::uuid, 6) ->> 'revision')::int, 7,
  're-preparing the review freezes the new revision 6 -> 7');
SELECT ok(
  (public.save_wizard_step('a4000000-0000-4000-8000-000000000002'::uuid, 4, 7, current_setting('amo.step4_v2')::jsonb) ->> 'revision')::int = 8
  AND (public.save_wizard_step('a4000000-0000-4000-8000-000000000002'::uuid, 4, 8, current_setting('amo.step4_v2')::jsonb) ->> 'status') = 'draft'
  AND (public.save_wizard_step('a4000000-0000-4000-8000-000000000002'::uuid, 4, 8, current_setting('amo.step4_v2')::jsonb) ->> 'reviewedRevision') IS NULL,
  'editing step 4 on a reviewed session clears the review and bumps revision 7 -> 8'
);
SELECT ok(
  (SELECT count(*)::int = 4 AND bool_and(a.step IN (1, 2, 3, 4))
     FROM public.wizard_answers a
    WHERE a.session_id = 'a4000000-0000-4000-8000-000000000002'),
  'all four answer rows survive the step 4 edit'
);
SELECT ok(
  (SELECT a.answers = current_setting('amo.step4_v2')::jsonb
     FROM public.wizard_answers a
    WHERE a.session_id = 'a4000000-0000-4000-8000-000000000002' AND a.step = 4),
  'the edited step 4 strategy brief is saved'
);
SELECT is((public.prepare_review('a4000000-0000-4000-8000-000000000002'::uuid, 8) ->> 'revision')::int, 9,
  'the updated answers can be reviewed again (revision 8 -> 9)');
SELECT ok(
  (SELECT s.review_snapshot -> 'strategyBrief' ->> 'nextAction' = 'Review the weekly pipeline'
          AND s.review_snapshot -> 'recommendations' -> 0 ->> 'serviceId' = 'lead-qualification'
     FROM public.wizard_sessions s WHERE s.id = 'a4000000-0000-4000-8000-000000000002'),
  'the re-frozen snapshot uses the edited strategy brief and the retained accepted recommendation'
);

-- Approve S2 (approval itself is asserted in rpc_approval_test.sql) so the
-- approved-edit denial paths are exercised on a real RPC-created approval.
SELECT is((public.approve_wizard('a4000000-0000-4000-8000-000000000002'::uuid, 9) ->> 'sourceRevision')::int, 9,
  'S2 can be approved at its frozen revision 9');

-- ---------------------------------------------------------------------------
-- 9. Approved / abandoned sessions reject edits and review
-- ---------------------------------------------------------------------------
SELECT throws_ok('SELECT public.save_wizard_step(''a4000000-0000-4000-8000-000000000002''::uuid, 1, 9, ''{}''::jsonb)', 'AMO08', NULL,
  'an approved session cannot be edited (ALREADY_APPROVED)');
SELECT throws_ok('SELECT public.save_wizard_step(''a4000000-0000-4000-8000-000000000002''::uuid, 1, 0, ''{}''::jsonb)', 'AMO08', NULL,
  'an approved session reports ALREADY_APPROVED even for a stale expected revision');
SELECT throws_ok('SELECT public.prepare_review(''a4000000-0000-4000-8000-000000000002''::uuid, 9)', 'AMO08', NULL,
  'an approved session cannot be re-reviewed');
SELECT throws_ok('SELECT public.save_wizard_step(''a4000000-0000-4000-8000-000000000004''::uuid, 1, 2, ''{}''::jsonb)', 'AMO08', NULL,
  'a directly-inserted approved session also rejects edits');
SELECT throws_ok('SELECT public.save_wizard_step(''a4000000-0000-4000-8000-000000000003''::uuid, 2, 1, ''{}''::jsonb)', 'AMO04', NULL,
  'an abandoned session cannot be edited');
SELECT throws_ok('SELECT public.prepare_review(''a4000000-0000-4000-8000-000000000003''::uuid, 1)', 'AMO04', NULL,
  'an abandoned session cannot be reviewed');
SELECT ok(
  (SELECT status = 'approved' AND revision = 9 AND reviewed_revision = 9
          AND review_snapshot -> 'strategyBrief' ->> 'nextAction' = 'Review the weekly pipeline'
     FROM public.wizard_sessions WHERE id = 'a4000000-0000-4000-8000-000000000002'),
  'the approved session remains approved and frozen after the rejected edit attempts'
);
SELECT ok(
  (SELECT status = 'abandoned' AND revision = 1 FROM public.wizard_sessions WHERE id = 'a4000000-0000-4000-8000-000000000003'),
  'the abandoned session remains abandoned and unchanged'
);

SELECT * FROM finish();
ROLLBACK;
