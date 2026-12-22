# Mastra 1.91 / Zod 4.6.7 preflight evidence (2026-12-22)

Pins: `@mastra/core 1.91.0`, `@mastra/memory 1.45.0`, `@mastra/libsql 1.35.1`, `@mastra/client-js 1.66.1`, `mastra 1.44.1`, root `zod 4.6.7`; old `@mastra/deployer`/`@mastra/loggers` overrides removed; `shell-quote 1.12.0` retained. Node 24.22.3.

Verified offline (no paid inference):
- `npm ci` clean; `npm ls --all` exit 0; `npm test` 7/7; `npx tsc --noEmit`; `npm run typecheck:channel`; `npm run build`; `npm audit --omit=dev --audit-level=critical` exit 0.
- `tests/mastra-compatibility.test.mts`: pinned versions, tool `requestContext`, typed workflow, thread working memory with Zod 4 schema, structured output with `MockLanguageModelV3`.
- Fresh audit: 46 affected packages (0 critical, 29 high), down from PR #4's 55 (0 critical, 38 high). Remaining highs require reachability triage; see `docs/security/audit-baseline.md` in the runtime/CI branch.
- Not yet verified: live NVIDIA streaming/tool continuation/structured output, managed Intelligence thread resume/restart, browser/Preview. These are AMO-75/30/72 gates requiring approval/credentials.
- Rollback: revert this branch and `npm ci`; no storage or database migration.
