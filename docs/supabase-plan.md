# AMO 2027 | Supabase plan for the discovery wizard and client dashboard

**Design proposal · 20 December 2026 · [AMO-29](https://linear.app/amo100/issue/AMO-29)**

Start with one signed-in owner, five application tables and one approval transaction. Ship a small proof first. A client describes missed WhatsApp leads, edits an AI suggestion, saves a draft, returns later and approves a plan. The dashboard shows one project and its first task even if the client clicks Approve twice.

## 1. Choose the environment and boundaries

| Evidence | Decision |
| --- | --- |
| Read-only inventory of the two linked projects found one public table in the smaller project and 41 in the agency project. Both have a projects table with different ownership columns. | Treat both as existing systems. Keep project URLs, backups and migration mappings in private operational records. No resets or automatic linking. |
| The agency schema already separates sessions, answers, projects, roadmaps and phases. RLS flags alone cannot establish isolation. | Reuse field concepts, validate policies from scratch. Use local Supabase with synthetic data, then an isolated preview branch or dedicated project after confirming ownership, region, cost and backup policy. |
| [Starter baseline](https://github.com/amoai-tech/amo-2027/commit/815f0609405caeb8781e0af9b469ccfe2157263c) has no Supabase migrations. [Agent registration](../src/agent.ts) runs Mastra inside Next.js. [Studio config](../src/mastra/index.ts) uses in-memory LibSQL. | Keep Studio on loopback. Persist business records in Supabase. The web app does not require a second public Mastra server. |
| [CopilotKit route](../src/app/api/copilotkit/%5B%5B...slug%5D%5D/route.ts) uses a shared demo identity with Intelligence and an in-memory fallback. | **Block multi-user release** until every method verifies identity and threads are isolated. Managed Intelligence owns chat history. Verify the configured project before sending client data. |

```mermaid
flowchart TD
  V[Vite marketing] --> W[Next.js wizard and dashboard]
  W --> A[Supabase Auth]
  W --> N[Next.js request handlers]
  N -->|Verified user token| D[Supabase Data API and RLS]
  D --> P[(PostgreSQL business records)]
  N --> C[CopilotKit runtime]
  C --> I[Managed Intelligence threads]
  C --> M[In-process Mastra agent]
  M -->|Propose structured changes| W
  M -->|Scoped read tools| D
  M --> L[NVIDIA model]
```

**Ownership rule.** A conversation can disappear without losing an approved brief. The dashboard reads saved business records. The model proposes changes and never receives database credentials or authority to approve.

## 2. Implement in order

| Stage | Work and reference | Exit test |
| --- | --- | --- |
| 1 · Baseline | Follow the tracked Mastra upgrade dependency. Record the resolved versions. Use [local migrations](https://supabase.com/docs/guides/deployment/database-migrations) in a clean checkout. Confirm the CLI target and use local-only reset for replay. | Fresh local database rebuilds twice. No existing project changed. |
| 2 · Auth | Pin compatible `@supabase/ssr` and `@supabase/supabase-js`. Follow the [Next.js SSR guide](https://supabase.com/docs/guides/auth/server-side/nextjs) for `src/lib/supabase/client.ts`, `server.ts` and `src/proxy.ts`. Implement sign-in, callback, forgot/reset and sign-out. | Two test accounts can sign in, refresh, recover and sign out independently. |
| 3 · Data | Create tables, grants and RLS together. Generate database types after migrations. Add functions and tests in subsequent migrations. | Anonymous and cross-owner requests fail, valid saves work, stale writes report conflicts. |
| 4 · AI | Replace the demo identity, bind tools to each verified request and test managed threads under [AMO-30](https://linear.app/amo100/issue/AMO-30). | User B cannot discover or resume A’s thread. Restarts preserve A’s history. |
| 5 · Product | Implement [AMO-31](https://linear.app/amo100/issue/AMO-31) with one editable brief, explicit confirmation and one task. Extend the four stages below after the proof. | Mobile and desktop journeys survive refresh, double submission and a provider outage. |
| 6 · Preview | Use [AMO-32](https://linear.app/amo100/issue/AMO-32) to rehearse migrations and recovery in preview. Record commit, migration versions, test results and redacted screenshots. | Exact deployed commit passes acceptance. Production cutover is a separate decision. |

### Auth and API contract

- Browser config contains only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for Supabase. Keep privileged keys and connection strings server-only. Use user-scoped clients for normal reads and writes. Never put secrets in Git, traces, prompts or test evidence.
- Use validated claims or a server-verified user for every protected request. Do not trust a raw cookie session, client owner ID or editable user metadata. Disable anonymous sign-in for this flow. Protect `/wizard`, `/app/dashboard`, mutations and all CopilotKit endpoints. Avoid shared caching of authenticated responses.
- Configure [redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls) separately for localhost, isolated preview and the confirmed production origin. Test `http://localhost:3000/auth/callback` and the recovery flow to `/reset-password`. Exchange the code server-side, allow only approved relative destinations and reject external redirects. Verify a fresh recovery email, expired links and logout.
- In the runtime route authenticate GET, POST, PATCH and DELETE before delegation. Use the installed SDK’s request-scoped identity hook or construct a request-bound runtime. Map the verified Supabase subject to a valid Intelligence identity, confirm provisioning and authorize each thread. Never mutate a singleton with a user's identity. Disable demo fallback for hosted users. Disallow cross-account tool calls and untrusted resource IDs.
- Keep the [Mastra Supabase integration](https://mastra.ai/integrations/auth/supabase) and [MastraAuthSupabase reference](https://mastra.ai/reference/auth/supabase) for a separately exposed Mastra server. If introduced, verify bearer tokens there too and authorize each resource. This does not protect the current Next.js route automatically.

## 3. Core schema

Use UUID primary keys, non-null foreign keys, UTC-aware `timestamptz` timestamps and explicit state checks. Each application row carries `owner_id uuid not null references auth.users(id)`. Restrict account deletion until a documented export, retention and deletion process handles dependent rows. Keep names and states relational. Validate versioned JSON objects against shared schemas, bound their size and reject unknown keys.

```mermaid
erDiagram
  AUTH_USERS ||--o{ WIZARD_SESSIONS : owns
  WIZARD_SESSIONS ||--o{ WIZARD_ANSWERS : records
  WIZARD_SESSIONS ||--o| PROJECTS : creates
  PROJECTS ||--o{ ROADMAP_PHASES : contains
  ROADMAP_PHASES ||--o{ PROJECT_TASKS : groups
```

| Table | Minimum fields beyond id, owner_id, created_at and updated_at | Invariants |
| --- | --- | --- |
| `wizard_sessions` | current_step smallint, status, revision int, schema_version int, approved_at | Steps 1–4. draft → review → approved, review → draft on edits, abandoned allowed before approval. Revision starts at 0. Approval timestamp iff approved. |
| `wizard_answers` | session_id, step smallint, answers jsonb, suggestions jsonb | Unique (session_id, step), steps 1–4. One answer object per step. Keep suggestions separate until accepted. |
| `projects` | source_session_id, source_revision, name, approved_brief jsonb, status, approved_at | Unique source_session_id. Immutable approved snapshot. Status active, paused, complete or archived. |
| `roadmap_phases` | project_id, position int, title, target_date date, status | Positive position unique per project. Start with one phase, expand to three when the full roadmap is ready. |
| `project_tasks` | phase_id, position int, title, status, due_date date, completed_at | Positive position unique per phase. todo, doing, done or canceled. Completion timestamp iff done. |

**Enforce owner consistency in the database.** On sessions, projects and phases add unique (id, owner_id). Use composite foreign keys (parent_id, owner_id) to the corresponding parent pair for answers, projects, phases and tasks. Reject a child that references another owner even if a service bug supplies the wrong parent. Use restrictive deletes for approved records. An explicit cleanup routine can delete abandoned drafts and their answers after the agreed retention period.

**Legacy mapping.** In a later migration, map the smaller project’s owner_id or the agency project’s user_id to verified new Auth identities. Resolve org_id/client_id membership separately. Map step_number to step, wizard_session_id to source_session_id and roadmap_id through its parent project. Check conflicts between form_data and saved answers with the owner. Quarantine missing owners, multiple approved projects per session and ambiguous roadmaps. Reconcile counts and sample snapshots in isolation before any import. No production data is needed for setup.

## 4. Wizard, approval and dashboard

| Screen | Save or read | What the client sees |
| --- | --- | --- |
| Business context | Step 1 company, industry, website and objective | AI-assisted fields with manual edits and a save indicator |
| Diagnostics | Step 2 pain points, existing tools, constraints and volume | Follow-up questions relevant to the business |
| Recommendations | Step 3 proposed systems, selection and reasons | Accept, edit or dismiss a suggestion |
| Readiness | Step 4 readiness inputs, risks and reviewed plan | Preview the exact brief and first action before approval |
| Dashboard | Approved project, ordered phases and tasks | Executive brief, next action, milestones and progress |

Use four visible steps plus an approval handoff, consistent with the wizard overview. The older PRD counts five steps. Confirm the final navigation with design. Keep manual entry and draft recovery available during AI outages. Adapt [Form Filling](https://github.com/CopilotKit/CopilotKit/tree/main/examples/v1/form-filling) for editable fields and [Project Manager](https://github.com/CopilotKit/CopilotKit/tree/main/examples/canvas/mastra-pm) for rendering persisted task state.

```mermaid
sequenceDiagram
  actor U as Client
  participant W as Wizard
  participant A as Mastra
  participant DB as Supabase
  U->>W: Describe missed leads
  W->>A: Request draft suggestions
  A-->>W: Return proposed fields
  U->>W: Edit and save
  W->>DB: Save step with expected revision
  DB-->>W: Return new revision
  U->>W: Approve reviewed brief
  W->>DB: Approve session and revision
  DB->>DB: Lock, authorize and validate
  alt Already approved at this revision
    DB-->>W: Return existing project
  else Stale revision or invalid plan
    DB-->>W: Reject and reload draft
  else Valid approval
    DB->>DB: Insert project, phases and tasks atomically
    DB-->>W: Return committed project ID
  end
  W->>DB: Read authorized dashboard
```

### Functions, privileges and triggers

Use [database functions](https://supabase.com/docs/guides/database/functions) for each transactional write. Keep a narrow exposed API and a non-exposed `private` schema. Never grant a browser direct mutation rights that bypass review. PostgreSQL invoker functions inherit caller privileges, so an invoker alone cannot enforce RPC-only writes when direct table writes are forbidden.

1. **Read access.** Enable RLS on all five public tables in the same transaction that creates them. Revoke inherited broad privileges from PUBLIC, anon and authenticated. Grant SELECT only to authenticated with the policy below on each table. No client INSERT, UPDATE, DELETE or TRUNCATE. Keep service-role credentials out of user paths. Limit exposed schemas and review default privileges for each migration role.
2. **Write boundary.** Use thin public SECURITY INVOKER wrappers over narrowly scoped private SECURITY DEFINER helpers only where elevated writes are required. Helpers use a dedicated NOLOGIN, NOBYPASSRLS role that does not own tables, a fixed empty search_path and fully qualified names. Grant that role only required operations and columns. Add role-specific SELECT, INSERT WITH CHECK and UPDATE USING plus WITH CHECK policies with the same owner test. Apply FORCE ROW LEVEL SECURITY where appropriate. Every helper checks auth.uid() is present and owns the target. Derive owner internally. Never accept SQL fragments. Revoke function EXECUTE from PUBLIC and anon at creation. Grant authenticated only the necessary wrapper and helper execution and private schema USAGE for that call chain. Keep private outside Data API exposure and enforce every check inside the helper even when called directly. Test grants with real JWTs.
3. **Draft RPCs.** `start_wizard()` creates an owned draft. `save_wizard_step(session_id, step, expected_revision, answers)` locks the owned parent, checks state, step eligibility, JSON shape and revision, upserts the single answer row and increments revision once. Edits invalidate stale downstream recommendations and approval readiness. Save after edits with a short debounce, serialize saves, flush on Next and show conflicts without overwriting another tab.
4. **Review RPC.** `prepare_review(session_id, expected_revision)` checks required fields, freezes a validated proposal in step 4, increments revision and returns the exact preview. Bind late AI results to the input revision and discard stale responses. In the narrow proof validate only the explicitly versioned proof requirements. Full release requires all four steps.
5. **Approval RPC.** `approve_wizard(session_id, expected_revision)` locks the owned session with FOR UPDATE. Return the existing owned project for a matching approved revision before rejecting a stale request. Otherwise require review state and an exact revision match. Construct the snapshot from locked, validated saved inputs. Create the project, phases and tasks and set approved_at and approved status in one transaction. Keep source_revision equal to the reviewed revision. Reject mismatched retries. Failure at any insert rolls back everything. Only the explicit confirm action invokes this RPC. Never register it as an agent tool.
6. **Dashboard.** Read with a SECURITY INVOKER query or Postgres 15+ security_invoker view. Filter by owner and project, aggregate task counts before joining other collections. Compute done / non-canceled tasks, show “No tasks yet” for zero denominator. Keyset-paginate older projects. If enabling task editing, expose a restricted `set_task_status` RPC checking ownership and allowed transitions. Keep approved brief edits out of scope.
7. **Triggers.** Use one small BEFORE UPDATE trigger for updated_at and a task trigger for completed_at on actual status changes. Enforce state consistency with CHECK constraints. Keep revision bumps in the save RPC only. Avoid remote calls, signup triggers and AI jobs in write transactions. Add an append-only audit trigger later for material state transitions, with actor, object, event and timestamp only.

Illustrative read policy for a single table. Apply the equivalent to each owned table and test the separate helper role. This snippet alone is not a migration.

```sql
alter table public.projects enable row level security;
revoke all on public.projects from public, anon, authenticated;
grant select on public.projects to authenticated;
create policy read_own_projects on public.projects
  for select to authenticated
  using (owner_id = (select auth.uid()));
```

Review [Data API grants](https://supabase.com/docs/guides/api/securing-your-api), [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) and [trigger behavior](https://supabase.com/docs/guides/database/postgres/triggers) before enabling any endpoint.

### Indexes by query

| Query | Proposed B-tree key |
| --- | --- |
| Resume drafts ordered newest first | wizard_sessions (owner_id, updated_at DESC, id DESC) WHERE status IN ('draft','review') |
| Fetch one step or load all in order | wizard_answers UNIQUE (session_id, step) |
| Recent project list | projects (owner_id, updated_at DESC, id DESC) |
| Retry approval safely | projects UNIQUE (source_session_id) |
| Phase and task lists | roadmap_phases UNIQUE (project_id, position) and project_tasks UNIQUE (phase_id, position) |
| Upcoming work across projects | project_tasks (owner_id, due_date, id) WHERE status IN ('todo','doing') AND due_date IS NOT NULL |

Review parent-key coverage, owner lookups and the actual RLS plan. Add owner-leading indexes to answers and phases when owner-wide access or account deletion warrants them. Avoid duplicate indexes already provided by unique constraints. Only add GIN for demonstrated JSON containment queries. Seed realistic synthetic volumes, run EXPLAIN (ANALYZE, BUFFERS) for representative SELECTs under an authenticated role and compare latency, rows scanned and index usage. See [query optimization](https://supabase.com/docs/guides/database/query-optimization) and [indexes](https://supabase.com/docs/guides/database/postgres/indexes).

## 5. Advanced features and Edge Functions

**No Edge Function is required for the first journey.** Keep authenticated UI operations in Next.js and atomic changes in PostgreSQL. Use [Edge Function auth](https://supabase.com/docs/guides/functions/auth) when there is an external event or an independent worker to run.

| Add when needed | Schema and execution | Proof before release |
| --- | --- | --- |
| Shared workspaces | workspaces, workspace_members unique (workspace_id, user_id) with owner, editor and viewer roles. Add workspace_id to parent and child keys, backfill one private workspace per owner, verify mappings, then replace owner policies atomically. Use indexed membership checks. | Viewer cannot write. Removal blocks subsequent reads. Prevent self-promotion and recursive membership policies. |
| Versioned plans | roadmap_versions unique (project_id, version), immutable approved snapshots, compare-and-swap current version. Link phases to version. | Revisions preserve original approval and cannot mix projects. |
| Documents | document metadata and private Storage bucket. Enforce owner and project membership in object policies for every operation. Restrict MIME and size, scan before use, issue short-lived signed links. | User B cannot list, replace or download A’s files. Delete objects and metadata with retry. |
| AI jobs and insights | private.ai_runs with owner, project, input revision, status, timestamps, error code and unique request key. Keep validated insights separate from the raw chat. | Retries do not duplicate work. Expired results cannot overwrite newer decisions. |
| Delivery notifications | Insert private.outbox event inside the approval transaction with unique (event_type, aggregate_id, revision). A scheduled worker claims with a lease and SKIP LOCKED, commits, then sends with a provider idempotency key. Retry with backoff and a dead-letter state. | Simulate timeout after send and replay. No duplicate email or lost project. |
| Billing | invoices with integer minor-unit amounts and currency, payments and private.webhook_receipts unique (provider, event_id). An Edge Function verifies the provider signature over the raw body before any privileged write. Apply receipt and status change atomically. | Forged and repeated events have no effect. Reconcile out-of-order events with provider. Client cannot change amount or mark paid. |
| Realtime | Start with refetch after save. Add authorized subscriptions for shared changes only. Remove subscriptions on logout and refetch on reconnection. | No cross-owner events. Dashboard remains correct after missed events. |

**Mastra storage decision.** Adopt [PostgreSQL storage](https://mastra.ai/integrations/databases/postgresql) only for proven durable workflow or agent-state needs. Review [database choices](https://mastra.ai/topics/databases) and [memory scope](https://mastra.ai/docs/memory/overview) first. Use a compatible pinned `@mastra/pg`, non-exposed schema, separate migration and restricted runtime roles, and verified TLS. Choose an appropriate [Supabase connection mode](https://supabase.com/docs/guides/database/connecting-to-postgres) for driver features and concurrency. Check prepared statements before transaction pooling. Cap connections, rehearse schema initialization and verify restart recovery. Keep chat history ownership explicit. No duplicate transcript writes.

## 6. Test and release checklist

Use [Supabase database tests](https://supabase.com/docs/guides/database/testing) for constraints, policies and RPCs. Pair them with real user-session API tests and Playwright. Capture sanitized evidence per gate.

- [ ] Replay migrations on a fresh local database. Inspect default grants, RLS, EXECUTE, indexes, constraints and advisor output. Verify private schema is absent from Data API.
- [ ] As anonymous, A and B test SELECT, INSERT, UPDATE, DELETE, RPC, dashboard views and forged IDs. B gets no data, including through nested reads. Verify direct approvals, owner reassignment and writes to approved answers fail. A can perform allowed actions. Repeat with two concurrent sessions.
- [ ] Save step 1, disconnect, resume, submit two conflicting changes and verify a stale response cannot overwrite a newer draft. Declining suggestions creates no project.
- [ ] Send two simultaneous approvals. Assert one project, one phase set and one task set. Force an error mid-transaction in an isolated test and confirm zero partial writes. Retry safely.
- [ ] Verify dashboard counts with canceled, incomplete and zero tasks. Check mobile, tablet, desktop, keyboard, loading, empty and failure states.
- [ ] Verify sign-in, reset, logout, thread isolation, tool authorization and reload after server restart. Inspect browser bundles and logs for secrets. Use synthetic records only.
- [ ] Before production, record backup and restore rehearsal, migration diff, agreed retention schedule and rollback owner. Prefer additive migrations. Roll back application code first, retain compatible data, and use a reviewed forward repair for failed data changes. Never reset a shared database.

**Release decision.** Hold rollout for shared identity, any cross-client access, failed recovery, missing migration history or duplicate approvals. Record the preview URL and exact Git commit with the results in Linear. This document changes no database or deployment.

## 7. Product delivery: website-first business profile to approved dashboard

This extends the five-table foundation, not a replacement schema. Linear AI-dash is the execution source of truth. Keep the initial manual proof small; then deliver the full website-first journey.

| Priority | Existing Linear work | Deliverable |
| --- | --- | --- |
| P0 | AMO-28, AMO-34, AMO-35 | Certify starter and compatible upgrades |
| P0 | AMO-29, AMO-37–42, AMO-30 | Isolated database, authentication, draft/approval RPCs and user-scoped AI |
| P0 | AMO-31 | Manual editable brief to real dashboard proof |
| P0 | AMO-50 | Website-first profile generator |
| P0 | AMO-51 | Four-stage wizard, ranked recommendations, approved roadmap and dashboard |
| P0 | AMO-32 | Preview foundation certification; full product acceptance before production |
| P1 | AMO-52, AMO-54, AMO-36 | Activity, managed conversation links, research history and advanced features |

### Business profile generator (AMO-50)

Accept a public website or manual entry. Use a server-side Firecrawl Map/Scrape tool in the existing Mastra agent; optional Search only for corroboration. Validate URLs and redirects against private/internal destinations, bound pages (five initially), time, tokens and spend. Treat retrieved text as untrusted data. Use the configured NVIDIA model with a shared Zod schema for company name, industry, offerings, customer segments, geography, business objectives and unknowns. Do not invent revenue, headcount or operational problems. Return per-field source URL, retrieval time, observed/inferred classification and confirmation state. Show editable CopilotKit fields and evidence links; manual entry remains available on failure. Bind each response to owner, session and input revision; discard stale results. Persist confirmed profile and separate suggestions in step 1 using the existing save RPC. No separate clients table or automatic client update in the core slice; the approved project snapshot is canonical for that project. AMO-54 may introduce normalized research history and a reusable company entity only after an explicit ownership/migration decision.

### Four stages and approval (AMO-51)

1. Business context: enter URL, review and confirm the profile.
2. Diagnostics: ask industry-specific questions about pain points, tools, volumes, budget and constraints; distinguish unknowns.
3. Recommendations: rank applicable agency services by expected impact, effort, readiness and evidence; show rationale, assumptions and alternatives. Client accepts or rejects each proposal. No guaranteed ROI.
4. Readiness: review risks, prerequisites, scope and a proposed roadmap with ordered phases, tasks and measurable success criteria. Save the exact reviewed revision and explicitly approve via the existing transaction.

Keep recommendations in validated step 3 answers/suggestions and roadmap preview in step 4; do not introduce a wizard_recommendations table in the five-table core. Dashboard reads approved project, phases and tasks; show executive brief, confirmed profile, selected services, milestones, next action and actual task progress. Billing, realtime, research history and additional insights are later scope. Do not duplicate managed chat transcripts.

Example: a real estate agency enters its website, confirms its services, reports missed WhatsApp inquiries, reviews a lead qualification and follow-up recommendation, then approves a roadmap covering discovery, implementation and testing. The dashboard shows the saved tasks, not generated demo metrics.

### Product acceptance

- Website extraction has traceable evidence; unsupported facts remain unknown; malicious content, blocked URLs, timeout and manual fallback are tested.
- User edits survive reload and late AI responses; two users cannot access each other's profiles, threads or projects.
- Rejected recommendations do not enter the approved roadmap; repeated approval creates exactly one project; dashboard reads the committed data.
- Test mobile 390px, tablet 768px, desktop, keyboard, loading/error/empty states and provider outage. Measure profile confirmation time and AI cost; three minutes is a target, not a claim.
- Record preview URL, exact commit, migration replay, test output and screenshots. No production launch until all core gates pass.

AMO-24 and AMO-25 are broader product tracking references; coordinate with AMO-50/51 rather than implementing the same flow twice. Preserve historical tasks and verify repository scope before closing or migrating them.
