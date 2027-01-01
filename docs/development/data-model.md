# AMO 2027 — core data model, RLS, write RPCs and handoff (AMO-39 / AMO-40 / AMO-41)

Status: **implemented and verified on the local disposable stack** (2026-12-23).
AMO-39 (`feat/amo-2027-rls`, merged to `main` `74b00af`) delivered the five
tables/RLS/triggers/grants; AMO-40/41 (`feat/amo-2027-rpcs`) add the secure draft
and approval RPCs described in §9. No hosted/preview database and no UI are
touched here. This document is the reference for the app data layer (AMO-31/51)
and AMO-42 (isolation/recovery certification).

Files delivered by AMO-39:

| Path | Purpose |
| --- | --- |
| `supabase/migrations/20261223000002_core_schema_and_rls.sql` | Five tables, composite ownership FKs, CHECKs, indexes, `updated_at`/`completed_at`/terminal-session guard triggers, RLS, grants, policies, `private.current_owner_id()` |
| `supabase/tests/schema_test.sql` | Catalog: tables/columns/constraints/indexes/triggers/grants/policies (50 assertions) |
| `supabase/tests/wizard_sessions_rls_test.sql` | Sessions isolation, writer path, `FOR UPDATE`, terminal-state guard, approved-answer immutability, state checks (52) |
| `supabase/tests/wizard_answers_rls_test.sql` | Answers isolation, approved-answer immutability, composite FK, unique step (35) |
| `supabase/tests/projects_rls_test.sql` | Project isolation, approved-brief immutability, one-per-session, composite FK (35) |
| `supabase/tests/roadmap_phases_rls_test.sql` | Phase isolation/order/status, structural immutability, composite FK (30) |
| `supabase/tests/project_tasks_rls_test.sql` | Task isolation, `completed_at` iff done, structural immutability, composite FK (35) |
| `src/lib/supabase/database.types.ts` | Regenerated public-schema types (`npm run db:types`) |

Migration filename: the plan §7.13 names it
`20261222000002_core_schema_and_rls.sql`; it was delivered as
`20261223000002_core_schema_and_rls.sql` (UTC 2026-12-23, lead direction) and
still sorts after `20261222000001_private_writer_role_and_defaults.sql`. The
baseline migration was not modified.

## 1. Tables and contract mapping

Status values are `text` + `CHECK` (not PostgreSQL enums) so they match the
contracts' string enums exactly, generate clean TypeScript unions, and can be
extended by an additive migration. UUID PKs use built-in `gen_random_uuid()`;
timestamps are `timestamptz`; dates are `date`.

| Table | Columns (beyond id/owner_id/created_at/updated_at) | Contract mapping |
| --- | --- | --- |
| `wizard_sessions` | `current_step`, `status`, `revision`, `schema_version`, `reviewed_revision`, `review_snapshot`, `approved_at` | `wizardDraftSchema`; status `draft/review/approved/abandoned`; `reviewedRevision`/`reviewSnapshot`; `approvedAt` |
| `wizard_answers` | `session_id`, `step`, `answers`, `suggestions` | `wizardAnswersSchema` + separate `wizardSuggestionsSchema` channel; `suggestions` is nullable (NULL = no AI proposal stored for the step) |
| `projects` | `source_session_id`, `source_revision`, `name`, `status`, `approved_brief`, `approved_at` | `approvedProjectSnapshotSchema` (`sourceRevision`/`approvedBrief`/`name`/`status`); status `active/paused/complete/archived` |
| `roadmap_phases` | `project_id`, `position`, `title`, `target_date`, `status` | `phaseSchema` (`position` 1–3, `targetDate`, status `planned/in_progress/complete`) |
| `project_tasks` | `phase_id`, `position`, `title`, `status`, `due_date`, `completed_at` | `taskSchema` (`position` 1–12, `dueDate`, status `todo/doing/done/canceled`, `completedAt` iff `done`) |

Deliberate mapping decisions:

- **`wizard_answers` is one row per `(session_id, step)`**, matching the plan's
  "one answers object and one suggestions object per step" (not one JSON blob
  for all four steps). `suggestions` never enters `answers`, the review snapshot
  or the project.
- **Milestones, success criteria and phase `serviceIds`** have no separate
  tables in the five-table core; they live in `projects.approved_brief` (the
  frozen reviewed snapshot). The roadmap contract marks
  `roadmap_phases.service_ids` optional so DB rows still validate.
- **`wizard_sessions.schema_version`** is checked `>= 1`; the contract's exact
  `schemaVersion: 1` literal, unknown-key rejection, contiguous answers,
  snapshot/answer equality and accepted-only recommendations are validated by
  the contracts inside AMO-40/41 RPCs. The DB additionally enforces JSON object
  type, cross-column revision agreement and a coarse 2× size ceiling.
- **Positions** are bounded by the contract maxima (phases 1–3, tasks 1–12) and
  unique per parent; contiguity (1..n) is a contract/RPC invariant.
- **No `owner_id` in client contracts**; ownership is always derived from
  verified JWT claims.

## 2. Ownership and referential integrity

Every row has `owner_id uuid not null references auth.users(id) on delete restrict`
(account deletion is blocked while rows exist; a documented export/retention
routine is required first). Child tables additionally carry composite ownership
FKs so a forged parent id cannot cross owners:

| Child | Composite FK | Delete rule |
| --- | --- | --- |
| `wizard_answers` | `(session_id, owner_id) → wizard_sessions(id, owner_id)` | `CASCADE` (abandoned/draft cleanup removes answers) |
| `projects` | `(source_session_id, owner_id) → wizard_sessions(id, owner_id)` | `RESTRICT` (approved session cannot be deleted while its project exists) |
| `roadmap_phases` | `(project_id, owner_id) → projects(id, owner_id)` | `RESTRICT` |
| `project_tasks` | `(phase_id, owner_id) → roadmap_phases(id, owner_id)` | `RESTRICT` |

Parent tables (`wizard_sessions`, `projects`, `roadmap_phases`) have
`UNIQUE (id, owner_id)` as the composite FK target. `projects` has
`UNIQUE (source_session_id)` — one project per session, the idempotent
approval/retry key. `wizard_answers` has `UNIQUE (session_id, step)`;
`roadmap_phases` has `UNIQUE (project_id, position)`; `project_tasks` has
`UNIQUE (phase_id, position)`.

## 3. State invariants and timestamps

- **`wizard_sessions_review_state_check`** is the single state invariant:
  - `draft`/`abandoned`: no review or approval fields;
  - `review`: `current_step = 4`, `reviewed_revision = revision`,
    `review_snapshot` present, `approved_at` NULL;
  - `approved`: as `review`, plus `approved_at` NOT NULL.
  `reviewed_revision` and `review_snapshot` are also paired independently;
  `review_snapshot.revision` must equal `reviewed_revision` (safe guarded cast);
  `review_snapshot` must be a JSON object.
- **`projects_approved_brief_revision_check`** requires
  `approved_brief.revision = source_revision`; `approved_at` is NOT NULL.
- **`project_tasks_completed_at_check`** enforces `(status = 'done') =
  (completed_at IS NOT NULL)`.
- **Status/range/text CHECKs** reject values outside the contract enums,
  invalid steps/positions/revisions, empty/whitespace/over-200-character
  names/titles, and non-object JSON.
- **Size ceilings** (coarse 2× contract caps, text-byte length):
  answers/suggestions ≤ 512 KiB (contract 256 KiB), review_snapshot and
  approved_brief ≤ 1 MiB (contract 512 KiB). Exact caps are enforced by
  contracts in AMO-40/41.
- **Triggers are `updated_at`, `completed_at` and the terminal-session guard;
  no revision bump.**
  - `private.set_updated_at()` (BEFORE UPDATE, all five tables) sets
    `NEW.updated_at = now()`. `revision` is untouched; only the AMO-40/41 RPCs
    increment it.
  - `private.set_task_completed_at()` (BEFORE INSERT OR UPDATE on tasks):
    non-`done` clears `completed_at`; insert-as-`done` or a real transition into
    `done` stamps `coalesce(supplied, now())`; `done → done` preserves the
    original timestamp. The CHECK remains the invariant when triggers are
    disabled (tested).
  - `private.guard_wizard_session_immutable()` (BEFORE UPDATE on
    `wizard_sessions`): rejects **any** UPDATE when `OLD.status` is `approved` or
    `abandoned` (SQLSTATE `23514`). This closes the re-open hole where an
    approved session could be turned back into a self-consistent `draft`
    (clearing the review fields) and then have its answers rewritten; abandoned
    is terminal too. Because it is a BEFORE UPDATE trigger rather than a
    USING-policy restriction, `SELECT ... FOR UPDATE` still locks approved
    sessions for AMO-41's idempotent retry; rows stay unchanged after rejected
    re-open attempts (tested as both writer and postgres).
  - Trigger functions are `SECURITY INVOKER` in the unexposed `private` schema,
    pin `search_path = ''`, and have EXECUTE revoked from every non-owner role
    (triggers still fire; the writer/Data API roles cannot call them directly).

## 4. Indexes and query plans

19 indexes in `public`: 5 PKs, 7 unique-constraint indexes, 7 explicit query
indexes. No duplicate/unplanned indexes. The plain `(owner_id)` indexes cover
owner-wide reads/cleanup across all statuses; the partial indexes are narrower
and serve the ordered resume/open-due shapes.

| Query shape | Index |
| --- | --- |
| Resume drafts newest first | `wizard_sessions_owner_recent_idx (owner_id, updated_at DESC, id DESC) WHERE status IN ('draft','review')` |
| Fetch/load a session's steps | `wizard_answers_session_step_key (session_id, step)` |
| Recent projects / keyset pagination | `projects_owner_recent_idx (owner_id, updated_at DESC, id DESC)` |
| Retry approval | `projects_source_session_key (source_session_id)` |
| Ordered phases | `roadmap_phases_project_position_key (project_id, position)` |
| Ordered tasks | `project_tasks_phase_position_key (phase_id, position)` |
| Upcoming work across projects | `project_tasks_open_due_idx (owner_id, due_date, id) WHERE status IN ('todo','doing') AND due_date IS NOT NULL` |
| Owner-wide answer/phase reads and cleanup | `wizard_answers_owner_idx (owner_id)`, `roadmap_phases_owner_idx (owner_id)` |
| Owner-wide session reads/cleanup, all statuses (approved/abandoned rows, RLS owner filter) | `wizard_sessions_owner_idx (owner_id)` |
| Owner-wide task reads/counts, all statuses (dashboard totals, done/canceled, cleanup) | `project_tasks_owner_idx (owner_id)` |

`EXPLAIN (ANALYZE, BUFFERS)` evidence below was captured as
`authenticated` user A with a rolled-back synthetic volume of **450 sessions,
600 answers, 150 projects, 300 phases, 600 tasks** (A and B interleaved) after
`ANALYZE`. Every RLS plan shows the owner predicate as an InitPlan
(`owner_id = (InitPlan 1).col1`).

| # | Query as user A | Plan (excerpt) | Time |
| --- | --- | --- | --- |
| 1 | resume drafts `WHERE status IN ('draft','review') ORDER BY updated_at DESC, id DESC LIMIT 20` | `Index Scan using wizard_sessions_owner_recent_idx`; `Index Cond: (owner_id = (InitPlan 1).col1)` | 0.038 ms |
| 2 | answers for one session `ORDER BY step` | `Bitmap Index Scan on wizard_answers_session_step_key`; `Filter: (owner_id = (InitPlan 3).col1)` | 0.049 ms |
| 3 | recent projects `ORDER BY updated_at DESC, id DESC LIMIT 20` | `Index Scan using projects_owner_recent_idx`; `Index Cond: (owner_id = (InitPlan 1).col1)` | 0.025 ms |
| 4 | phases for one project `ORDER BY position` | `Bitmap Index Scan on roadmap_phases_project_position_key`; `Filter: (owner_id = (InitPlan 3).col1)` | 0.036 ms |
| 5 | tasks for one phase `ORDER BY position` | `Bitmap Index Scan on project_tasks_phase_position_key`; `Filter: (owner_id = (InitPlan 3).col1)` | 0.028 ms |
| 6 | open dated tasks `WHERE status IN ('todo','doing') AND due_date IS NOT NULL ORDER BY due_date, id LIMIT 20` | `Index Only Scan using project_tasks_open_due_idx`; `Index Cond: (owner_id = (InitPlan 1).col1)`; `Heap Fetches: 20` | 0.034 ms |
| 7 | owner-wide sessions across statuses `WHERE status = 'approved'` (8,000-session volume*) | `Bitmap Index Scan on wizard_sessions_owner_idx`; `Index Cond: (owner_id = (InitPlan 1).col1)`; `Filter: (status = 'approved')` | 0.449 ms |
| 8 | owner-wide task count, all statuses (16,000-task volume*) | `Bitmap Index Scan on project_tasks_owner_idx`; `Index Cond: (owner_id = (InitPlan 1).col1)` | 1.034 ms |

\* Rows 1–6 use 450 sessions / 600 answers / 150 projects / 300 phases / 600
tasks. At that small volume the planner chose a seq scan for owner-wide
all-status queries (approved-session lookup, task count), so rows 7–8 were
measured on a second rolled-back volume of **8,000 sessions / 16,000 tasks**
(4,000 sessions and 8,000 tasks per owner) to show the plain owner indexes in
use. A pure `count(*)` over all sessions still seq-scans (50 % selectivity,
expected); the partial indexes for the resume-draft and open-due shapes still
serve those queries at the 450-row volume shown in rows 1 and 6.

This was a local, rolled-back measurement (no committed rows); it proves index
applicability under RLS, not production latency.

## 5. Access model, grants and RLS

Tables are owned by `postgres` (migration runner, `BYPASSRLS`); `amo_app_writer`
owns no tables. RLS is **enabled and forced** on all five tables.

### 5.1 Grant matrix (table-level unless noted)

| Role | SELECT | INSERT | UPDATE | DELETE / TRUNCATE | Notes |
| --- | --- | --- | --- | --- | --- |
| `anon` | — | — | — | — | No grants, no policies; PostgREST returns 401/403 |
| `authenticated` | all 5 | — | — (no column UPDATE either) | — | Owner-scoped RLS SELECT only |
| `service_role` | — | — | — | — | No table grants; only the two server-only AI budget RPC wrappers |
| `PUBLIC` | — | — | — | — | No table or column ACL entries |
| `amo_app_writer` | all 5 | all 5 | column-level only (below) | — | NOLOGIN/NOREPLICATION/NOBYPASSRLS; RPC helpers only |

`amo_app_writer` column-level UPDATE grants:

| Table | Updatable columns | Immutable (privilege-enforced) |
| --- | --- | --- |
| `wizard_sessions` | `current_step, status, revision, reviewed_revision, review_snapshot, approved_at, updated_at` | `id, owner_id, schema_version, created_at` |
| `wizard_answers` | `answers, suggestions, updated_at` | `id, session_id, owner_id, step, created_at` |
| `projects` | `status, updated_at` | `id, owner_id, source_session_id, source_revision, name, approved_brief, approved_at, created_at` |
| `roadmap_phases` | `status, updated_at` | `id, owner_id, project_id, position, title, target_date, created_at` |
| `project_tasks` | `status, completed_at, updated_at` | `id, owner_id, phase_id, position, title, due_date, created_at` |

No role has INSERT/UPDATE/DELETE/TRUNCATE on `auth` tables as a result of this
migration. Helper-role grants are deliberately minimal; a later retention
migration may add explicit DELETE grants for abandoned drafts.

### 5.2 Policies (20 total; no anon/PUBLIC policy; none role-only)

- **`authenticated`**: exactly one `SELECT` policy per table:
  `using (owner_id = (select auth.uid()))`. No INSERT/UPDATE/DELETE policy.
- **`amo_app_writer`**: `SELECT`, `INSERT`, `UPDATE` per table, owner-scoped:
  - `wizard_sessions`: `owner_id = (select private.current_owner_id())`
    (USING/WITH CHECK on UPDATE). **USING is owner-only, not restricted to
    draft/review**: PostgreSQL applies the UPDATE policy USING clause to
    `SELECT ... FOR UPDATE`, and AMO-41's `approve_wizard` must lock an
    already-approved session to return the existing project on idempotent
    retry. Actual mutations of approved/abandoned rows are rejected by
    `wizard_sessions_guard_immutable_trg` (and by the RPC state checks plus
    `wizard_sessions_review_state_check`); approved answers are additionally
    hard-blocked below.
  - `wizard_answers`: SELECT owner-scoped; INSERT and UPDATE require
    `owner_id = (select private.current_owner_id())` **and** an existing parent
    session owned by the caller with status in `('draft','review')`. Once the
    parent is `approved`, UPDATE affects 0 rows and INSERT/upsert raises
    `42501` — the frozen review cannot drift.
  - `projects`, `roadmap_phases`, `project_tasks`: owner-scoped SELECT/INSERT/
    UPDATE. Cross-owner writes are filtered by RLS and/or rejected by the
    composite FK; owner reassignment is blocked by both the missing
    `owner_id` UPDATE grant and the WITH CHECK owner predicate.

### 5.3 `private.current_owner_id()` — required writer claim reader (AMO-40/41 handoff)

**Finding (local Supabase platform constraint):** the migration runner
`postgres` has only `USAGE` (no grant option) on the `supabase_admin`-owned
`auth` schema; `GRANT USAGE ON SCHEMA auth TO amo_app_writer` silently no-ops
(`WARNING: no privileges were granted for "auth"`). `postgres` is not a member
of `supabase_admin` and cannot `SET ROLE` to it. Therefore `amo_app_writer`
cannot resolve `auth.uid()`: calling it as the writer raises
`permission denied for schema auth`.

AMO-39 adds `private.current_owner_id()`: `SECURITY INVOKER`, `STABLE`, empty
`search_path`, no table access; it reads the exact same verified PostgREST JWT
claim GUCs as `auth.uid()` (`request.jwt.claim.sub`, then
`request.jwt.claims->>'sub'`). EXECUTE is granted **only** to `amo_app_writer`;
`anon`, `authenticated`, `service_role` and PUBLIC have none. It is in the
unexposed `private` schema, so it is not reachable through the Data API.

**AMO-40/41 requirements:**

1. Helper bodies (owned by `amo_app_writer`, `SECURITY DEFINER`, empty
   `search_path`, fully qualified names) MUST derive the owner with
   `private.current_owner_id()` — **not `auth.uid()`**.
2. Writer RLS policies use `private.current_owner_id()`; authenticated read
   policies use `auth.uid()`.
3. `approve_wizard` may `SELECT ... FOR UPDATE` an approved owned session
   (tested); retries must return the existing project **without updating the
   approved session row** — any UPDATE to an approved/abandoned session is
   rejected by `wizard_sessions_guard_immutable_trg` (SQLSTATE `23514`), so an
   RPC that tries to touch the row on retry will fail. The `review -> approved`
   transition itself is a single UPDATE from `review` and remains allowed.
4. Do not add `ALTER FUNCTION ... OWNER TO postgres`; ownership transfer to
   `amo_app_writer` remains mandatory. Do not grant `auth` schema access by
   granting `authenticated` membership to the writer.

### 5.4 Approved/frozen immutability summary

| Data | Enforced by |
| --- | --- |
| `projects.approved_brief`, `name`, `source_*`, `approved_at` | Column-level UPDATE privilege (writer) + no client DML + no DELETE |
| Phase/task structural fields (`position`, `title`, `target_date`/`due_date`, parent id) | Column-level UPDATE privilege + no DELETE |
| Answers of an approved session | RLS parent-status predicate (`draft`/`review` only); UPDATE 0 rows, INSERT/upsert `42501` |
| Approved session row (and abandoned) | BEFORE UPDATE guard trigger rejects every UPDATE (including an approved → draft re-open); `review_state`/`review_snapshot` CHECKs; `SELECT ... FOR UPDATE` remains available for retry; clients have no write grant |
| Owner reassignment | `owner_id` absent from every UPDATE grant; WITH CHECK owner predicate; composite FKs |
| Deletion of approved records | `RESTRICT` FKs from project→session, phase→project, task→phase; no DELETE grants |

## 6. Data API (PostgREST) verification

Local stack, `api.schemas = ["public"]`, `auto_expose_new_tables = false`.
A/B JWTs were minted locally from the local demo JWT secret (not committed or
printed) for the two synthetic seed users; no login-capable users were created
and no hosted project was contacted. Committed synthetic fixture rows were
deleted afterwards (counts back to 0; seed unchanged).

| Request | Result |
| --- | --- |
| anon `GET /rest/v1/projects` (anon key) | `401` `42501 permission denied for table projects` |
| A `GET /rest/v1/projects?select=id,owner_id,name` | `200`, only A's project |
| B `GET /rest/v1/projects?...` | `200`, only B's project |
| A `GET /rest/v1/projects?id=eq.<B project>` | `200`, `[]` |
| A `GET /rest/v1/wizard_answers?select=owner_id,step` | `200`, only A's answer |
| B `GET /rest/v1/wizard_answers?...` | `200`, only B's answer |
| A `GET /rest/v1/project_tasks?select=title,owner_id` | `200`, only A's task |
| A `POST /rest/v1/projects` | `403` `42501 permission denied for table projects` |
| A `PATCH /rest/v1/projects?id=eq.<A project>` | `403` `42501` |
| A `DELETE /rest/v1/projects?id=eq.<A project>` | `403` `42501` |
| A `GET /rest/v1/` with `Accept-Profile: private` | `406` `PGRST106 Only the following schemas are exposed: public` |
| A `POST /rest/v1/wizard_sessions` with `Content-Profile: private` | `406` `PGRST106` |

## 7. Replay and test evidence (2026-12-23, America/Bogota)

Environment: `/home/sk/amo-wt/primary-rls`, branch `feat/amo-2027-rls` at
`ac35c06`, Supabase CLI 3.7.0, Node v22.23.3, local stack only (no remote
link/push/reset; legacy `ebciz…` project untouched).

| Command | Result |
| --- | --- |
| `supabase db reset` (1st) | exit 0; applied `20261222000001` then `20261223000002`; seeded A/B |
| `supabase db reset` (2nd) | exit 0; same replay from empty DB (role persisted; migration idempotent) |
| `supabase migration list` | Local and Local DB both list `20261222000001` and `20261223000002` |
| `supabase test db` | **PASS** — 7 files, **251 assertions** (baseline 14 + AMO-39 237) |
| `npm run db:types` | exit 0; regenerated `src/lib/supabase/database.types.ts` (five tables, composite relationships; no private functions exposed) |
| `npm test` | **37/37 pass** (existing unit suite unchanged) |
| `npx tsc --noEmit` | exit 0 |
| `npm run build` | exit 0 (Next.js production build; routes `/`, `/_not-found`, `/api/copilotkit/[[...slug]]`) |

pgTAP files: `baseline_security_test.sql` (14), `schema_test.sql` (50),
`wizard_sessions_rls_test.sql` (52), `wizard_answers_rls_test.sql` (35),
`projects_rls_test.sql` (35), `roadmap_phases_rls_test.sql` (30),
`project_tasks_rls_test.sql` (35).

PR #10 review follow-up (same branch): added the terminal-session guard trigger
and re-open/immutability assertions (writer + postgres), plus the plain
`(owner_id)` indexes on `wizard_sessions` and `project_tasks`; totals above
include those additions.

Test mechanics (all inside `BEGIN … ROLLBACK`, so nothing persists):

- A/B are the synthetic `auth.users` seed rows; `SET LOCAL ROLE authenticated`
  (or `anon` / `amo_app_writer`) plus `SET LOCAL request.jwt.claims` with the
  user `sub` simulates PostgREST's verified JWT context.
- `postgres` is a member of `amo_app_writer` with ADMIN OPTION but `SET` is off
  by default; each writer test does a **transaction-local**
  `GRANT amo_app_writer TO postgres` so it can `SET LOCAL ROLE amo_app_writer`.
  pgTAP lives in `extensions`, which the writer cannot resolve by default, so
  the same tests grant `USAGE ON SCHEMA extensions TO amo_app_writer`
  transaction-locally. Both grants roll back.
- Negative cases assert SQLSTATE (`42501` permission/RLS, `23503` FK,
  `23505` unique, `23514` CHECK); allowed writer paths assert row counts and
  resulting values. The `completed_at` CHECK is also exercised with user
  triggers disabled to prove the constraint is independent of the trigger. The
  terminal-state guard is exercised as writer A (approved → draft with a fully
  self-consistent draft payload, approved metadata update, abandoned → draft)
  and as postgres (bypasses RLS, proving the trigger is not just a privilege
  filter), followed by assertions that the session row, frozen review and
  approved answers are unchanged and still immutable.

## 8. Open items / handoff

- **AMO-40/41** must implement the writer RPCs, use
  `private.current_owner_id()` (not `auth.uid()`), transfer helper ownership to
  `amo_app_writer`, revoke/grant EXECUTE explicitly, and retain the
  `SELECT … FOR UPDATE` retry behaviour. The DB already rejects any UPDATE to
  approved/abandoned session rows and blocks answer writes under an approved
  session, so `approve_wizard` retries must return the existing project without
  touching the session row. RPCs still enforce: state transitions, current
  revision/expected-revision matching, contiguous answers and snapshot
  equality, approved-session edit denial, and the "project only from approved
  review" rule.
- **Terminal-state guard evolution**: if a later feature (e.g. AMO-44
  versioning or an admin un-archive) legitimately needs to mutate an
  approved/abandoned session, add a forward migration that explicitly replaces
  or relaxes `wizard_sessions_guard_immutable_trg`; do not disable it ad hoc.
- **AMO-42** should re-run this replay, inspect `pg_policies`/grants/defaults on
  an isolated preview target, check the hosted migration-runner role and
  `pg_default_acl`, and record restore/recovery evidence. Keep `private` out of
  `api.schemas` and `auto_expose_new_tables = false`.
- **Retention/account deletion** is intentionally restricted; a later migration
  must add an explicit cleanup RPC/grants for abandoned drafts and a documented
  export/delete flow.
- **Schema evolution**: statuses are CHECK-constrained text; adding a value
  requires an additive migration. Contract `schemaVersion` is still `1`; a
  future bump should tighten `wizard_sessions.schema_version` and the RPC
  validation together.
- **Hosted runner caveat**: if a hosted target lets migrations run as a role
  with grant option on `auth`, `auth.uid()` could be granted to the writer, but
  the design above deliberately does not depend on that.


---

## 9. AMO-40 / AMO-41 — draft persistence and atomic approval RPCs

Migration: `supabase/migrations/20261223000003_wizard_rpcs.sql` (AMO-40 and
AMO-41 are delivered together in migration 0003; the plan's separate 0003/0004
files are folded into one additive migration, no AMO-39 file was edited). The
five tables, constraints, indexes, triggers and RLS policies are unchanged; no
new table/column/policy/trigger or table privilege was added.

| Path | Purpose |
| --- | --- |
| `supabase/migrations/20261223000003_wizard_rpcs.sql` | Four `private` SECURITY DEFINER helpers owned by `amo_app_writer`, four internal invoker helpers, four `public` SECURITY INVOKER wrappers, EXECUTE grants/revokes, ownership transfer, documentation comments |
| `supabase/tests/rpc_wizard_test.sql` | 113 assertions: catalog/ownership/grants, anon + missing-identity denial, A create/resume/save, B denied, stale/ordering/invalid-input, suggestions channel, review freeze + idempotency, review → draft edits, invalid review content (AMO11), approved/abandoned rejection, no direct DML |
| `supabase/tests/rpc_approval_test.sql` | 81 assertions: owner mismatch, explicit approval only, abandoned/stale/mismatched rejection, tampered snapshot (AMO11), approved-without-project (AMO06), project/phase/task rows + snapshot, idempotent retry, unique backstop, approved immutability, injected mid-transaction rollback + retry, B read denial |
| `scripts/test-approval-concurrency.mjs` | 18-check two-connection harness: simultaneous approvals → one project, retry, stale retry, approved-row guard, injected task-insert failure rollback, retry after rollback, B denied (local DB only; cleans up) |
| `src/lib/supabase/database.types.ts` | Regenerated with `npm run db:types`; exposes the four `public` wrappers under `Functions` (`Args` use the `p_*` names, returns `Json`) |

### 9.1 Surface: signatures, owners, grants

| Function | Owner | Security | Returns | EXECUTE |
| --- | --- | --- | --- | --- |
| `public.start_wizard(p_session_id uuid default null)` | `postgres` | INVOKER | `jsonb` `WizardDraft` | `authenticated` only |
| `public.save_wizard_step(p_session_id uuid, p_step integer, p_expected_revision integer, p_answers jsonb, p_suggestions jsonb default null)` | `postgres` | INVOKER | `jsonb` `WizardDraft` | `authenticated` only |
| `public.prepare_review(p_session_id uuid, p_expected_revision integer)` | `postgres` | INVOKER | `jsonb` `WizardDraft` | `authenticated` only |
| `public.approve_wizard(p_session_id uuid, p_expected_revision integer, p_expected_reviewed_revision integer default null)` | `postgres` | INVOKER | `jsonb` `ApprovedProjectSnapshot` | `authenticated` only |
| `private.start_wizard(uuid)`, `private.save_wizard_step(uuid, integer, integer, jsonb, jsonb)`, `private.prepare_review(uuid, integer)`, `private.approve_wizard(uuid, integer, integer)` | `amo_app_writer` | **DEFINER** | same as wrappers | owner (writer) + `authenticated` (so the invoker wrapper can call it) |
| `private.require_owner_id()`, `private.build_review_snapshot(integer, timestamptz, jsonb, jsonb, jsonb, jsonb)`, `private.wizard_draft_json(public.wizard_sessions)`, `private.approved_project_json(uuid)` | `amo_app_writer` | INVOKER | internal | owner (writer) only |

- `anon` and `PUBLIC` have **no** EXECUTE on any wrapper or
  helper. `authenticated` has USAGE on `private` (from AMO-37) plus EXECUTE on
  the four private RPC helpers only — `private` is not in `api.schemas`, and
  every helper re-derives the owner and re-checks ownership/state, so calling a
  private helper directly over SQL is no more powerful than the wrapper.
  `authenticated`, `anon` and `service_role` cannot execute the internal
  helpers. All eight functions pin `search_path = ''` and use fully qualified
  names.
- The AMO-2027 paid-inference budget is the one exception: its two public
  wrappers are writer-owned `SECURITY DEFINER` and executable only by
  `service_role`. `service_role` still has no `private` schema access; the
  wrappers receive the verified session owner id explicitly and the private
  helpers bind it to transaction-local claims before owner-scoped RLS.
- Wrappers are thin `SELECT private.<fn>(...)` forwarders. They add no logic
  and accept no owner input. Owner is always
  `private.current_owner_id()` (never `auth.uid()`, never a client field);
  `p_session_id` is a draft id, not authorization. Another owner's id and an
  unknown id both raise `AMO02` "wizard session not found" (no existence leak).
- **Platform finding (verified locally, 2026-12-23):** `ALTER FUNCTION ... OWNER
  TO amo_app_writer` fails from the `postgres` migration runner as delivered by
  AMO-37 because (1) `postgres` has ADMIN on the writer role but no SET option
  (`must be able to SET ROLE "amo_app_writer"`) and (2) the new owner needs
  CREATE on the schema (`permission denied for schema private`). Migration 0003
  therefore, inside its transaction: grants CREATE on `private` to the writer;
  takes a temporary `grant amo_app_writer to postgres`; transfers ownership of
  all eight helpers; then `revoke amo_app_writer from postgres` and
  `revoke create on schema private from amo_app_writer`. Post-migration state is
  back to baseline: `pg_auth_members` for `(postgres, amo_app_writer)` is only
  the pre-existing `supabase_admin` ADMIN row (`set_option = false`), writer has
  `private` USAGE only (no CREATE), and owns the eight helpers. A future
  migration that needs to `ALTER` these functions must repeat the same dance.
  `rpc_wizard_test.sql` asserts the post-migration ACL/membership state.
- No table/column privilege was added: the helpers only use the SELECT/INSERT
  and column-level UPDATE grants AMO-39 already gave the writer (there is still
  **no DELETE grant anywhere**, and no client DML).

### 9.2 Return shapes (parse with the shared contracts)

- `start_wizard`, `save_wizard_step`, `prepare_review` return a JSON object that
  validates against **`wizardDraftSchema`** (`src/lib/contracts/wizard.ts`):
  `schemaVersion, id, currentStep, status, revision, answers {step1..step4},
  suggestions {step1..step4}, reviewedRevision, reviewSnapshot, approvedAt,
  createdAt, updatedAt`. `answers`/`suggestions` are aggregated from
  `wizard_answers`; suggestion rows with SQL NULL/`{}` are omitted (so the
  contract's optional keys stay optional). `answers` and `suggestions` remain
  separate channels: suggestions never enter `answers`, the review snapshot or
  the project.
- `approve_wizard` returns a JSON object that validates against
  **`approvedProjectSnapshotSchema`** (`src/lib/contracts/project.ts`): `id,
  sourceSessionId, sourceRevision, name, status, approvedAt, approvedBrief,
  phases[...]`. Phases/tasks come from the committed rows in `position` order;
  phase `serviceIds` (not a column) are re-attached from
  `approved_brief.strategyBrief.roadmap.phases` by position, and optional
  `serviceIds` is omitted when the approved phase had none. `targetDate`,
  `dueDate` and `completedAt` are nullable per contract.
- The shape was verified end-to-end against the real Zod schemas with the
  contract fixtures (`makeSaveStepInput(1..4)`): every RPC result parsed as
  `wizardDraftSchema`, the committed project parsed as
  `approvedProjectSnapshotSchema`, and an idempotent retry returned the
  identical snapshot. The app can therefore `schema.parse(await
  supabase.rpc(...))` directly.

### 9.3 Revision and state semantics

- **Revision:** optimistic concurrency token of the draft. `start_wizard`
  creates at revision 0. A changed step answer (or a new step answer) increments
  revision by exactly 1. Saving an identical answer does **not** bump revision
  (re-saving an already-saved earlier step is a safe no-op that preserves an
  in-progress review); a supplied suggestion is still stored and downstream
  suggestions are still pruned. Any `expected` that is not the current revision
  is `AMO03` (stale tab / late AI). `prepare_review` from `draft` increments
  revision once (e.g. 4 → 5) and sets `revision = reviewed_revision =
  snapshot.revision`; it is **idempotent** when called again on the already
  `review` session at its current revision (same snapshot/capturedAt, no UPDATE
  at all); the pre-freeze revision is stale (`AMO03`), and so is any other
  revision.
- **`start_wizard`:** `p_session_id NULL` resumes the caller's most recent
  `draft`/`review` session (ordered by `updated_at DESC, id DESC`, matching
  `wizard_sessions_owner_recent_idx`) or creates a new draft. Serialized per
  owner with a transaction-scoped advisory lock (`pg_advisory_xact_lock` on
  `hashtextextended('amo:start_wizard:' || owner, 0)`), so concurrent
  double-clicks return the same draft. With `p_session_id`: an owned session is
  resumed (any status, so an approved session reloads into Launch); a free id
  creates a draft under that client-supplied id (idempotent retries and
  new-draft/reset paths without a client owner field; a conflicting id owned by
  another user is `AMO02`, never a takeover); a second concurrent create of the
  same id resumes the winner.
- **`save_wizard_step`:** terminal sessions are rejected before revision/step
  detail (`approved` → `AMO08`, `abandoned` → `AMO04`). Contiguous prefix:
  step N requires `current_step >= N` and answers for steps 1..N-1 (`AMO07`).
  Steps 1–4 and object JSON are validated at the DB boundary (`AMO05`);
  full payload validation (unknown keys, enums, bounds, exact byte caps,
  semantics) is the AMO-74 Zod contracts' job at the app layer. A changed
  answer on a `review` session transitions `review → draft` in one UPDATE
  (clearing `reviewed_revision`, `review_snapshot`, `approved_at`), bumps the
  revision, and keeps `currentStep` 4. **Downstream accepted answers are
  retained** (the writer has no DELETE grant, so approved/draft data cannot be
  destroyed); downstream **AI suggestions are cleared** so stale proposals bound
  to an older revision cannot resurface. The app should treat steps after the
  edited step as unconfirmed and overwrite them (or re-save them) before
  re-review; `prepare_review` re-checks that `selectedServiceIds` still equal
  the accepted recommendations, so a stale step 4 after a step 3 edit is
  rejected with `AMO11` until re-saved.
- **`prepare_review`:** requires `draft`, `current_step = 4` and all four answer
  rows (`AMO09` otherwise). The snapshot is built server-side from the persisted
  answers (no client snapshot input): `schemaVersion 1`, `revision` = the new
  revision, `capturedAt` = `now()`, `profile` = step 1, `diagnostics` = step 2,
  `recommendations` = **accepted recommendations of step 3 only** (step-3 order;
  rejected ones are dropped and never enter the snapshot/brief), `strategyBrief`
  = step 4. Content checks (`AMO11`): at least one accepted recommendation,
  `strategyBrief.selectedServiceIds` equals the accepted service ids as a set
  in both directions, roadmap has 1–3 phase objects each with a tasks array
  (≤ 12), and phase `serviceIds` / successCriteria `serviceId` only reference
  selected accepted services. A review with zero accepted recommendations, a
  rejected service in selected/phase references, or an empty roadmap can never
  be frozen.
- **`approve_wizard`:** explicit approval only — a `draft` is `AMO10`
  (`APPROVAL_NOT_READY`), `abandoned` is `AMO04`; nothing is ever auto-created
  from a draft. Locks the owned session `FOR UPDATE`; validates
  `expected_revision = revision` and (when supplied) `expected_reviewed_revision
  = reviewed_revision` (`AMO03`); rebuilds the snapshot from the stored answers
  and compares it with `review_snapshot` minus `capturedAt` plus the reviewed
  revision agreement (`AMO11` on drift/tampering, which also re-applies the
  accepted/selected/roadmap checks). Then, in one transaction: inserts
  `projects` (`approved_brief` = the frozen `review_snapshot`, `source_revision`
  = `reviewed_revision`, `status = active`, `approved_at = now()`, deterministic
  name `<company name> — AI rollout plan` clipped to 200 chars with fallback
  `Approved plan — AI rollout plan`), ordered `roadmap_phases` and
  `project_tasks` from the frozen roadmap (positions/titles/statuses/dates/
  `completedAt`; done tasks keep the snapshot's `completedAt`), and finally
  performs the single `review → approved` UPDATE on `wizard_sessions` setting
  `approved_at`. **Ordering matters:** the terminal guard rejects any UPDATE
  whose OLD status is `approved`/`abandoned`, so the session is marked approved
  only after the project rows succeed, and an already-approved session is never
  updated again. Any failure rolls the whole transaction back (zero partial
  rows; the session stays `review`).
- **Idempotency / concurrency:** an already-approved session is locked with
  `FOR UPDATE` (allowed on approved rows because the writer UPDATE policy is
  owner-only) and, if `p_expected_revision` matches `revision` (and
  `p_expected_reviewed_revision`, if supplied, matches `reviewed_revision`),
  returns the existing project with **no UPDATE and no insert**; mismatched
  retries are `AMO03`; an approved row missing its project/frozen state is
  `AMO06`. Two concurrent approvals serialize on the session row lock: the
  second waits, then observes `approved` and returns the same project. The
  unique `projects.source_session_id` constraint is the final one-project-per-
  session backstop. `scripts/test-approval-concurrency.mjs` proves this on two
  real connections and proves rollback with an injected task-insert failure.
- **Approved/abandoned immutability:** unchanged from AMO-39 and re-verified:
  approved session rows reject every UPDATE (guard trigger, also as postgres);
  writer UPDATE on approved answers affects 0 rows and INSERT is denied by the
  parent-status RLS policy; `approved_brief`, phase/task structural fields and
  `owner_id` are not in the writer UPDATE grants; clients have no DML; there is
  no DELETE. The approve path's single `review → approved` UPDATE is the only
  write to a terminal-bound session row.

### 9.4 Error codes (SQLSTATE) and app mapping

PostgREST surfaces the SQLSTATE in `error.code`; the app maps it to the
`AmoWizardErrorCode` values used by `WizardGateway` (`src/lib/amo-wizard` in the
AMO-78 branch) so the UI does not need to change.

| SQLSTATE | Meaning | `AmoWizardErrorCode` |
| --- | --- | --- |
| `AMO01` | missing/invalid owner claim (unauthenticated) | `NOT_FOUND` (or an auth guard before the call; treat as signed out) |
| `AMO02` | session not found / belongs to another owner (no existence leak) | `NOT_FOUND` (or `SESSION_MISMATCH` when the id differs from the loaded draft; compare before calling) |
| `AMO03` | stale `expected_revision` / mismatched `expected_reviewed_revision` | `REVISION_CONFLICT` |
| `AMO04` | invalid state (abandoned session; operation not allowed) | `INVALID_STATE` |
| `AMO05` | invalid arguments (NULL id, step outside 1–4, negative revision, non-object JSON) | `INVALID_INPUT` |
| `AMO06` | approval conflict (approved session missing its project/frozen review state) | `ALREADY_APPROVED` if the session is approved, else `INVALID_STATE` |
| `AMO07` | step not ready (frontier / earlier answers missing) | `STEP_NOT_READY` |
| `AMO08` | already approved (edit/review attempted on an approved session) | `ALREADY_APPROVED` |
| `AMO09` | review not ready (step ≠ 4 or an answer is missing) | `REVIEW_NOT_READY` |
| `AMO10` | approval not ready (approve on a draft) | `APPROVAL_NOT_READY` |
| `AMO11` | review mismatch / invalid stored review content | `INVALID_STATE` (or `CORRUPT_STATE` after a reload) |
| `42501` | permission denied (anon, direct DML, non-granted function) | auth/forbidden guard; never a retryable state error |
| `23514` / `23505` / `22P02` | DB CHECK/unique/cast backstop (a payload/snapshot the app contracts should have rejected, e.g. bad title/date/position) | `INVALID_INPUT` / `INVALID_STATE` |

`RELOAD_CODES` in the wizard UI already contains `REVISION_CONFLICT`,
`SESSION_MISMATCH`, `CORRUPT_STATE`, `APPROVAL_NOT_READY` and
`ALREADY_APPROVED`; `AMO08`/`AMO03`/`AMO10`/`AMO06` therefore reload the latest
draft/launch state, while `AMO07`/`AMO09`/`AMO11`/`AMO05` show the message
without discarding the user's in-memory draft.

### 9.5 Handoff to the app data layer (`WizardGateway` mapping)

Call the `public` wrappers with named `p_*` arguments only (never an owner
field). Recommended mapping (AMO-31/51 server actions / `src/lib/data/wizard.ts`
→ `src/lib/amo-wizard/gateway.ts`):

| `WizardGateway` | RPC / read | Notes |
| --- | --- | --- |
| `loadDraft()` | `SELECT` `wizard_sessions` + `wizard_answers` (owner-scoped RLS) and assemble a `WizardDraft`; or `start_wizard()` when no id is known | Reads are already owner-scoped by RLS; no write RPC is needed. |
| `startDraft()` | `start_wizard()` | NULL id resumes the newest draft/review or creates revision-0 draft; parse the result with `wizardDraftSchema`. Passing an existing id resumes that session (including approved → Launch). |
| `saveStep(input)` | `save_wizard_step(input.sessionId, input.step, input.expectedRevision, input.answers, input.suggestions)` | `expectedRevision = draft.revision`; omit/`null` `p_suggestions` to keep the existing suggestion channel; parse result with `wizardDraftSchema`; on `AMO03` reload. Identical answers are a safe no-op. |
| `prepareReview(input)` | `prepare_review(input.sessionId, input.expectedRevision)` | `expectedRevision = draft.revision`. **Use the returned `revision`/`reviewedRevision` (the freeze bumps revision once) as the `expectedRevision` for `approve`.** Calling again at the returned revision is idempotent; the pre-freeze revision returns `AMO03` (reload → the draft is already in review). |
| `approve(input)` | `approve_wizard(input.sessionId, input.expectedRevision, input.expectedReviewedRevision?)` | `expectedRevision = draft.revision` (post-prepare); optionally pass `p_expected_reviewed_revision = draft.reviewedRevision`. Returns the committed `ApprovedProjectSnapshot` (parse with `approvedProjectSnapshotSchema`); an idempotent retry returns the identical project. Never call from render/agent code — only the explicit confirmation action. |
| `resetDraft()` | no RPC in AMO-40/41 | An explicit `abandon`/cleanup RPC is deliberately out of scope (see the retention note in §8); until it lands, start a new draft with `start_wizard(<new client-generated uuid>)`. The old draft is retained; the new id is separate. |

Example server-side call shape:

```ts
const { data, error } = await supabase.rpc("save_wizard_step", {
  p_session_id: sessionId,
  p_step: step,
  p_expected_revision: expectedRevision,
  p_answers: answers,
  p_suggestions: suggestions ?? null,
});
// error?.code is the SQLSTATE from §9.4; data parses with wizardDraftSchema.
```

**Differences from the mock state machine to account for in the RPC gateway:**
(1) `prepare_review` bumps the revision once (draft → review), whereas the
mock's `prepareReview` keeps it; always use the revision returned by
`prepare_review`. (2) A repeated `prepare_review` at the *pre-freeze* revision is
`AMO03` (the state changed), while a repeated call at the *returned* revision is
idempotent — the mock's pre-freeze retry was a no-op. (3) Downstream accepted
answers are retained on an earlier-step edit (downstream suggestions are
cleared) instead of being dropped by the mock; the app should overwrite/re-save
the later steps, and `prepare_review` rejects a stale step 3/4 mismatch with
`AMO11`. (4) `start_wizard` can create under a client-generated id for reset/new
drafts; there is no client-side owner id.

### 9.6 Validation split (who enforces what)

| Layer | Enforces |
| --- | --- |
| Zod contracts (app) | Unknown-key rejection, enums, text/URL/array bounds, exact byte caps, date formats, contiguous answers/draft state, review snapshot equality, accepted-only recommendations, approved-project structure. `tests/contracts-*.test.mts` |
| RPC helpers (DB) | Owner from JWT (never client), ownership/not-found, terminal states, optimistic revision, step frontier + contiguous answers, review/snapshot state, accepted-only recommendation filtering, selected↔accepted and roadmap-service references, snapshot-vs-answers equality at approval, atomic project/phase/task creation, idempotent retry/concurrency, rollback |
| Table constraints/RLS/grants (AMO-39) | Status/step/revision/range/text CHECKs, JSON object/size ceilings (2× contracts), `reviewed_revision = revision`, snapshot/approved-brief revision agreement, composite ownership FKs, one project per session, structural immutability, no client DML / no DELETE, terminal-session guard |

Exact contract byte caps stay in Zod because `jsonb::text` (what the DB
measures) is larger than `JSON.stringify`; the AMO-39 2× ceilings ensure every
contract-valid payload passes the DB. `AMO11` row/value backstops only fire for
data that bypassed the contracts (direct writer/pg DML) or a contract bug.

### 9.7 Replay and test evidence (2026-12-23, America/Bogota)

Environment: `/home/sk/amo-wt/primary-rpcs`, branch `feat/amo-2027-rpcs` on
`main` `74b00af`; Supabase CLI 3.7.0; local stack only (no remote link/push/
reset; legacy `ebciz…` untouched).

| Command | Result |
| --- | --- |
| `supabase db reset` (1st/2nd) | exit 0 both times; applies `20261222000001` → `20261223000002` → `20261223000003`, seeds A/B; ownership/membership baseline re-asserted |
| `supabase test db` | **PASS** — 9 files, **445 assertions** (baseline 251 incl. 2 catalog assertions updated for AMO-40/41 + `rpc_wizard_test.sql` 113 + `rpc_approval_test.sql` 81) |
| `node scripts/test-approval-concurrency.mjs` | **PASS** — 18 checks (two-connection concurrent approval → one project, identical retry, stale reject, approved-row guard, injected failure rollback, post-rollback retry, B denied) |
| Contract check (throwaway script) | **PASS** — RPC outputs with the AMO-74 fixtures parse as `wizardDraftSchema` (start/save 1–4/prepare/final) and `approvedProjectSnapshotSchema` (approve/retry) |
| `npm run db:types` | exit 0; `Functions` now exposes the four `public` wrappers with `p_*` args and `Json` returns; no private function exposed |
| `npm test` | existing offline unit suite passes (see §9.8) |
| `npx tsc --noEmit` / `npm run build` | see §9.8 |

Post-migration catalog checks: 4 private SECURITY DEFINER helpers owned by
`amo_app_writer`; 4 private invoker internals owned by `amo_app_writer`; 4 public
invoker wrappers owned by `postgres`; `authenticated` EXECUTE only on the four
wrappers + four private RPC helpers; no PUBLIC/anon/service_role EXECUTE;
writer `private` USAGE only (no CREATE); `pg_auth_members (postgres,
amo_app_writer)` only the pre-existing ADMIN row with `set_option = false`; no
new policies/triggers/grants on the five tables (20 policies, 7 triggers, no
DELETE unchanged).

### 9.8 Open items / handoff

- **App data layer (AMO-31/51):** implement the RPC-backed `WizardGateway` and
  server actions using §9.4/§9.5 (this branch deliberately has no UI/runtime
  edits and no `src/lib/data/*`). Dashboard reads stay owner-scoped `SELECT`s
  (RLS); approval is never registered as an agent tool.
- **Revision contract difference:** if the app keeps the mock's "prepareReview
  does not bump" assumption, either adapt the gateway to the returned revision
  (recommended) or add a follow-up decision; the DB/plan behaviour is the
  documented one.
- **Abandon/reset RPC** is not part of AMO-40/41; `start_wizard(newId)` supports
  starting a fresh draft while the old draft remains. Retention cleanup remains
  a later migration (as noted in §8).
- **Concurrency script** is local-only and self-cleaning; it refuses non-loopback
  `AMO_DB_URL`. `npm run test:approval-concurrency` is the convenient entry
  point.
- **AMO-42** should re-run reset ×2, the pgTAP suite, the concurrency harness
  and API A/B/anon RPC tests (PostgREST `POST /rest/v1/rpc/*`) on the isolated
  preview target, and confirm the hosted migration runner can perform the
  ownership transfer (else use a superuser/`ALTER FUNCTION ... OWNER` runbook).
