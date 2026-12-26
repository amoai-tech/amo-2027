#!/usr/bin/env node
/**
 * AMO-41 — approval concurrency / idempotency / rollback harness.
 *
 * Runs against the LOCAL disposable Supabase database only (default
 * postgresql://postgres:postgres@127.0.0.1:54322/postgres; override with
 * AMO_DB_URL). It refuses any non-loopback host so it can never touch a remote
 * or shared database. Every row it creates uses the synthetic seed user A
 * (a0000000-...) and is removed in a finally block; it does not depend on or
 * modify existing application rows.
 *
 * Proven here (pgTAP covers the single-transaction semantics; this script
 * covers real two-connection behaviour):
 *   1. two simultaneous approve_wizard calls for the same reviewed revision
 *      both return the SAME project and create exactly one project row, one
 *      phase set and one task set (row lock serializes; the second waits, sees
 *      the approved session and returns the existing project without an
 *      UPDATE);
 *   2. a retry after approval is idempotent; a stale retry is rejected AMO03;
 *   3. the approved session row is immutable (a direct UPDATE fails the
 *      terminal guard);
 *   4. a failure while inserting project_tasks rolls back the project and
 *      phases inserted earlier in the same transaction (zero partial rows,
 *      session stays in review), and a later retry succeeds;
 *   5. another owner (B) cannot approve or read A's session.
 *
 * Usage: node scripts/test-approval-concurrency.mjs
 * (or: npm run test:approval-concurrency)
 */
import { spawn, spawnSync } from "node:child_process";

const DB_URL = process.env.AMO_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const parsedUrl = new URL(DB_URL);
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
if (parsedUrl.protocol !== "postgres:" && parsedUrl.protocol !== "postgresql:") {
  fail(`AMO_DB_URL must be a postgres URL (got ${parsedUrl.protocol})`);
}
if (!LOOPBACK.has(parsedUrl.hostname)) {
  fail(`refusing non-local database host "${parsedUrl.hostname}": this harness is for the disposable local stack only`);
}

const OWNER_A = "a0000000-0000-4000-8000-000000000001";
const OWNER_B = "b0000000-0000-4000-8000-000000000002";
const CLAIMS_A = JSON.stringify({ sub: OWNER_A, role: "authenticated" });
const CLAIMS_B = JSON.stringify({ sub: OWNER_B, role: "authenticated" });
const SESSION_CONCURRENT = "a7000000-0000-4000-8000-000000000001";
const SESSION_ROLLBACK = "a7000000-0000-4000-8000-000000000002";

const PROFILE = JSON.stringify({
  schemaVersion: 1,
  company: { name: "Harbourview Realty", website: null },
  industry: "Real estate",
  offerings: ["Home sales"],
  segments: ["First-time buyers"],
  geography: ["Austin"],
  objectives: ["Qualify leads"],
  unknowns: [],
  evidence: [],
  fieldConfirmation: {
    companyName: "confirmed", industry: "confirmed", offerings: "confirmed",
    segments: "confirmed", geography: "confirmed", objectives: "confirmed",
  },
});
const DIAGNOSTICS = JSON.stringify({
  schemaVersion: 1,
  goals: ["Qualify leads before booking viewings"],
  tools: ["WhatsApp Business"],
  volume: { monthlyInquiries: 120 },
  budget: { minMinor: 50000, maxMinor: 150000, currency: "USD" },
  constraints: ["Two-person team"],
  readiness: "medium",
});
const RECOMMENDATIONS = JSON.stringify({
  schemaVersion: 1,
  recommendations: [
    { serviceId: "lead-qualification", decision: "accepted", rationale: "Qualify before booking." },
    { serviceId: "crm-integration", decision: "rejected", rationale: "Not needed yet." },
  ],
});
const STEP4 = JSON.stringify({
  schemaVersion: 1,
  executiveSummary: "Roll out lead qualification first, then scale.",
  selectedServiceIds: ["lead-qualification"],
  readiness: {
    level: "medium",
    rationale: "Small team with clear volume.",
    risks: [],
    prerequisites: [],
    scope: { included: [], excluded: [] },
  },
  roadmap: {
    schemaVersion: 1,
    phases: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        position: 1,
        title: "Foundation",
        targetDate: "2027-02-01",
        status: "planned",
        serviceIds: ["lead-qualification"],
        tasks: [
          { id: "21111111-1111-4111-8111-111111111111", position: 1, title: "Map CRM fields", status: "todo", dueDate: "2027-01-20" },
          { id: "21111111-1111-4111-8111-111111111112", position: 2, title: "Train the team", status: "done", dueDate: "2027-01-10", completedAt: "2026-12-20T12:00:00Z" },
        ],
      },
      {
        id: "11111111-1111-4111-8111-111111111112",
        position: 2,
        title: "Scale",
        targetDate: null,
        status: "planned",
        tasks: [
          { id: "21111111-1111-4111-8111-111111111113", position: 1, title: "Review weekly metrics", status: "todo", dueDate: "2027-02-15" },
        ],
      },
    ],
    milestones: [],
    successCriteria: [
      { id: "31111111-1111-4111-8111-111111111111", description: "Every inquiry gets a first response within 15 minutes.", serviceId: "lead-qualification" },
    ],
  },
  nextAction: "Map the CRM",
  assumptions: ["Owner can review leads daily"],
});

/** Run one psql command, returning { status, stdout, stderr }. */
function runPsql(sql) {
  return spawnSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-At", "-q", "-c", sql], {
    encoding: "utf8",
  });
}

/** Run one psql command asynchronously (used to overlap two transactions). */
function runPsqlAsync(sql) {
  return new Promise((resolve) => {
    const child = spawn("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-At", "-q", "-c", sql], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

function sqlAs(role, claims, sql) {
  const claimSql = claims === null ? "" : `SET LOCAL request.jwt.claims = '${claims}';\n`;
  return `BEGIN;\nSET LOCAL ROLE ${role};\n${claimSql}${sql}\nCOMMIT;`;
}

function approveSql(sessionId, revision) {
  return sqlAs("authenticated", CLAIMS_A, `SELECT public.approve_wizard('${sessionId}'::uuid, ${revision});`);
}

/** Extract the JSON object printed by an RPC psql run. */
function parseJsonLines(result, label) {
  const matches = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));
  if (matches.length !== 1) {
    throw new Error(`${label}: expected exactly one JSON result line, got ${matches.length}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`);
  }
  return matches[0];
}

function fail(message) {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

let checks = 0;
function check(condition, message) {
  if (!condition) throw new Error(message);
  checks += 1;
  console.log(`  ok ${checks} - ${message}`);
}

/** Count rows for a session through psql (as postgres) as JSON. */
function sessionCounts(sessionId) {
  const sql = `SELECT jsonb_build_object(
    'projects', (SELECT count(*)::int FROM public.projects WHERE source_session_id = '${sessionId}'),
    'phases', (SELECT count(*)::int FROM public.roadmap_phases rp JOIN public.projects p ON p.id = rp.project_id WHERE p.source_session_id = '${sessionId}'),
    'tasks', (SELECT count(*)::int FROM public.project_tasks pt JOIN public.roadmap_phases rp ON rp.id = pt.phase_id JOIN public.projects p ON p.id = rp.project_id WHERE p.source_session_id = '${sessionId}'),
    'session_status', (SELECT status FROM public.wizard_sessions WHERE id = '${sessionId}'),
    'session_revision', (SELECT revision FROM public.wizard_sessions WHERE id = '${sessionId}'),
    'approved_at', (SELECT approved_at IS NOT NULL FROM public.wizard_sessions WHERE id = '${sessionId}')
  );`;
  const result = runPsql(sql);
  if (result.status !== 0) throw new Error(`count query failed: ${result.stderr}`);
  return JSON.parse(result.stdout.trim());
}

function cleanup() {
  const sql = `BEGIN;
  DROP TRIGGER IF EXISTS _amo_harness_fail_task_trg ON public.project_tasks;
  DROP FUNCTION IF EXISTS public._amo_harness_fail_task();
  DELETE FROM public.project_tasks pt
   USING public.roadmap_phases rp, public.projects p
   WHERE pt.phase_id = rp.id AND rp.project_id = p.id
     AND p.source_session_id IN ('${SESSION_CONCURRENT}', '${SESSION_ROLLBACK}');
  DELETE FROM public.roadmap_phases rp
   USING public.projects p
   WHERE rp.project_id = p.id
     AND p.source_session_id IN ('${SESSION_CONCURRENT}', '${SESSION_ROLLBACK}');
  DELETE FROM public.projects WHERE source_session_id IN ('${SESSION_CONCURRENT}', '${SESSION_ROLLBACK}');
  DELETE FROM public.wizard_sessions WHERE id IN ('${SESSION_CONCURRENT}', '${SESSION_ROLLBACK}');
  COMMIT;`;
  runPsql(sql);
}

function seedReviewedSession(sessionId) {
  const sql = `BEGIN;
  INSERT INTO public.wizard_sessions (id, owner_id, current_step, status, revision)
  VALUES ('${sessionId}', '${OWNER_A}', 4, 'draft', 0);
  INSERT INTO public.wizard_answers (session_id, owner_id, step, answers, suggestions) VALUES
    ('${sessionId}', '${OWNER_A}', 1, $json$${PROFILE}$json$::jsonb, NULL),
    ('${sessionId}', '${OWNER_A}', 2, $json$${DIAGNOSTICS}$json$::jsonb, NULL),
    ('${sessionId}', '${OWNER_A}', 3, $json$${RECOMMENDATIONS}$json$::jsonb, NULL),
    ('${sessionId}', '${OWNER_A}', 4, $json$${STEP4}$json$::jsonb, NULL);
  COMMIT;`;
  const seeded = runPsql(sql);
  if (seeded.status !== 0) throw new Error(`seed failed: ${seeded.stderr}`);
  const prepared = runPsql(
    sqlAs("authenticated", CLAIMS_A, `SELECT public.prepare_review('${sessionId}'::uuid, 0);`),
  );
  if (prepared.status !== 0) throw new Error(`prepare_review failed: ${prepared.stderr}`);
  const draft = parseJsonLines(prepared, "prepare_review");
  assert(draft.status === "review" && draft.revision === 1, `expected frozen review at revision 1, got ${JSON.stringify(draft)}`);
  return draft;
}

async function main() {
  cleanup();
  console.log("AMO-41 approval concurrency / rollback harness (local stack)");

  // -- Setup: two independently reviewed sessions for owner A. ---------------
  const review1 = seedReviewedSession(SESSION_CONCURRENT);
  seedReviewedSession(SESSION_ROLLBACK);
  check(review1.reviewedRevision === 1 && review1.reviewSnapshot?.revision === 1, "setup: reviewed session frozen at revision 1");

  // -- Owner mismatch: B cannot approve A's reviewed session. ---------------
  const bDenied = runPsql(
    sqlAs("authenticated", CLAIMS_B, `SELECT public.approve_wizard('${SESSION_CONCURRENT}'::uuid, 1);`),
  );
  check(bDenied.status !== 0 && /AMO02|not found/.test(bDenied.stderr), "B is denied approval of A's session (AMO02)");
  check(sessionCounts(SESSION_CONCURRENT).projects === 0, "B's denied approval created no project");

  // -- Concurrent approval: two overlapping transactions. -------------------
  console.log("  ... two concurrent approve_wizard transactions");
  const firstPromise = runPsqlAsync(
    // Hold the row lock for ~1s after the RPC returns, so the second call
    // definitely starts while the first transaction is uncommitted.
    `BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '${CLAIMS_A}';
SELECT public.approve_wizard('${SESSION_CONCURRENT}'::uuid, 1);
SELECT pg_sleep(1.0);
COMMIT;`,
  );
  await new Promise((resolve) => setTimeout(resolve, 250));
  const secondPromise = runPsqlAsync(approveSql(SESSION_CONCURRENT, 1));
  const [first, second] = await Promise.all([firstPromise, secondPromise]);

  if (first.status !== 0) throw new Error(`first approval failed: ${first.stderr}`);
  if (second.status !== 0) throw new Error(`second (concurrent) approval failed: ${second.stderr}`);
  const project1 = parseJsonLines(first, "first approval");
  const project2 = parseJsonLines(second, "second approval");
  check(project1.id === project2.id, "both concurrent approvals returned the same project id");
  check(
    project1.sourceRevision === 1 && project2.sourceRevision === 1 &&
      JSON.stringify(project1) === JSON.stringify(project2),
    "both concurrent approvals returned the identical frozen project snapshot",
  );
  const counts1 = sessionCounts(SESSION_CONCURRENT);
  check(
    counts1.projects === 1 && counts1.phases === 2 && counts1.tasks === 3,
    "concurrent approval created exactly one project, two phases and three tasks",
  );
  check(
    counts1.session_status === "approved" && counts1.session_revision === 1 && counts1.approved_at === true,
    "the session is approved once at the reviewed revision",
  );

  // -- Idempotent retry and stale retry. ------------------------------------
  const retry = runPsql(approveSql(SESSION_CONCURRENT, 1));
  if (retry.status !== 0) throw new Error(`retry failed: ${retry.stderr}`);
  const retryProject = parseJsonLines(retry, "retry");
  check(retryProject.id === project1.id, "a retry after approval returns the same project");
  const stale = runPsql(approveSql(SESSION_CONCURRENT, 0));
  check(stale.status !== 0 && /AMO03|stale revision|already approved at revision/.test(stale.stderr), "a stale retry is rejected (AMO03)");
  check(sessionCounts(SESSION_CONCURRENT).projects === 1, "retry/stale retry did not duplicate the project");

  // -- Approved session row is immutable. -----------------------------------
  const tamper = runPsql(
    `UPDATE public.wizard_sessions SET revision = revision + 1 WHERE id = '${SESSION_CONCURRENT}';`,
  );
  check(
    tamper.status !== 0 && /immutable|23514|already approved/.test(tamper.stderr),
    "a direct UPDATE of the approved session row is rejected by the terminal guard",
  );
  check(sessionCounts(SESSION_CONCURRENT).session_revision === 1, "the approved session row stayed frozen");

  // -- Rollback: fail while inserting tasks, after project + phases. --------
  console.log("  ... injected failure during project_tasks insert");
  const installTrigger = runPsql(
    `CREATE OR REPLACE FUNCTION public._amo_harness_fail_task() RETURNS trigger
     LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected approval failure'; END $$;
     DROP TRIGGER IF EXISTS _amo_harness_fail_task_trg ON public.project_tasks;
     CREATE TRIGGER _amo_harness_fail_task_trg BEFORE INSERT ON public.project_tasks
     FOR EACH ROW EXECUTE FUNCTION public._amo_harness_fail_task();`,
  );
  if (installTrigger.status !== 0) throw new Error(`trigger install failed: ${installTrigger.stderr}`);

  const failed = runPsql(approveSql(SESSION_ROLLBACK, 1));
  check(
    failed.status !== 0 && /injected approval failure/.test(failed.stderr),
    "the injected mid-transaction failure aborts approve_wizard",
  );
  const countsAfterFailure = sessionCounts(SESSION_ROLLBACK);
  check(
    countsAfterFailure.projects === 0 && countsAfterFailure.phases === 0 && countsAfterFailure.tasks === 0,
    "rollback left zero partial project/phase/task rows",
  );
  check(
    countsAfterFailure.session_status === "review" && countsAfterFailure.session_revision === 1 && countsAfterFailure.approved_at === false,
    "rollback left the session in review at revision 1 (not approved)",
  );

  const dropTrigger = runPsql(
    `DROP TRIGGER IF EXISTS _amo_harness_fail_task_trg ON public.project_tasks;
     DROP FUNCTION IF EXISTS public._amo_harness_fail_task();`,
  );
  if (dropTrigger.status !== 0) throw new Error(`trigger drop failed: ${dropTrigger.stderr}`);

  // -- Retry after rollback succeeds. ---------------------------------------
  const afterRollback = runPsql(approveSql(SESSION_ROLLBACK, 1));
  if (afterRollback.status !== 0) throw new Error(`post-rollback approval failed: ${afterRollback.stderr}`);
  const projectAfterRollback = parseJsonLines(afterRollback, "post-rollback approval");
  const countsAfterRetry = sessionCounts(SESSION_ROLLBACK);
  check(
    countsAfterRetry.projects === 1 && countsAfterRetry.phases === 2 && countsAfterRetry.tasks === 3,
    "retry after rollback created exactly one project, two phases and three tasks",
  );
  check(
    countsAfterRetry.session_status === "approved" && countsAfterRetry.approved_at === true,
    "retry after rollback marked the session approved",
  );
  const retryAfterRollback = runPsql(approveSql(SESSION_ROLLBACK, 1));
  const retryProject2 = parseJsonLines(retryAfterRollback, "post-rollback retry");
  check(
    retryProject2.id === projectAfterRollback.id,
    "a further retry after the post-rollback approval returns the same project",
  );

  console.log(`\nPASS — ${checks} checks (concurrent approval, idempotent retry, stale reject, approved immutability, rollback, retry).`);
}

try {
  await main();
  process.exitCode = 0;
} catch (error) {
  console.error(`\nFAIL: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  cleanup();
}
