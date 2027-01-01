# Mastra 1.91 / Zod 4.6.7 preflight evidence (2026-12-22)

Pins: `@mastra/core 1.91.0`, `@mastra/memory 1.45.0`, `@mastra/libsql 1.35.1`, `@mastra/client-js 1.66.1`, `mastra 1.44.1`, root `zod 4.6.7`; old `@mastra/deployer`/`@mastra/loggers` overrides removed; `shell-quote 1.12.0` retained. Node `24.22.3`, npm `11.19.1`.

**Tested code revision:** `07e5bf411d019252d89d8238a5eff9c28670500a` (package/test commit; this documentation commit changes no manifest). **Base branch:** PR #4 at `9e51420`.

Verified offline (no paid inference, no production deployment):
- `npm ci` clean; `npm ls --all` exit 0; **`npm test` 18/18**; `npx tsc --noEmit`; `npm run typecheck:channel`; **`npx --no-install mastra build`** (exit 0, `.mastra/output` produced); `npm run build`; `npm audit --omit=dev --audit-level=critical` exit 0.
- `tests/mastra-compatibility.test.mts` now covers:
  - pinned Mastra 1.91 family and Zod 4.6.7;
  - tool `requestContext` and Zod 4 validation;
  - typed workflow execution;
  - thread working memory with a Zod 4 schema (legacy path);
  - **resource-scoped working memory before the thread row exists, using the production `AgentState` schema with `.default([])`** — the path used by `weatherAgent` and the CopilotKit bridge;
  - structured output with **both a V3 mock and a V2 mock** (`createMockModel` version `v2` from `@mastra/core/test-utils/llm-mock`) through `Agent.generate`;
  - `ai@6.0.283` is now an explicit **devDependency** for `ai/test` (`MockLanguageModelV3`), so it no longer relies on transitive hoisting.
- **Minimatch override is scoped, not global:** `readdir-glob` (the vulnerable consumer under `archiver`/`mastra`) is overridden to `minimatch@11.0.20`; `serve-handler` keeps `3.1.5`. `npm ls minimatch` resolves `glob`/`readdir-glob` to `11.0.20` (deduped) and `serve-handler` to `3.1.5`; `npm explain minimatch` confirms the override applies only to those consumers and `mastra build` succeeds with the scoped tree.
- **Audit comparison (same window, `23:03:48Z`–`23:03:55Z`, Node 24.22.3 / npm 11.19.1 / registry.npmjs.org):** base PR #4 `9e51420` = 57 affected packages (0 critical, 39 high, 8 moderate, 10 low; 45 unique advisories); PR #8 `07e5bf4` = **44 affected packages (0 critical, 30 high, 7 moderate, 7 low; 40 unique advisories)**. No new advisories, no severity changes, 5 advisories and 13 packages resolved; `audit-delta` full and production both exit 0. Remaining highs need reachability triage in `docs/security/audit-baseline.md`.
- Not yet verified: live NVIDIA streaming/tool continuation/structured output, managed Intelligence thread resume/restart, browser/Preview. These are AMO-75/30/72 gates requiring credentials/approval.
- Rollback: revert this branch and `npm ci`; no storage or database migration.

## Gemini Helium check (2026-12-31, offline)

- Google's current model catalog publishes the Gemini Helium model ID as
  `gemini-helium` (1M unified context; structured outputs, tools and thinking
  levels supported by the model family).
- The Mastra Gateway catalog lists `mastra/google/gemini-helium`; the Mastra
  provider-registry Google snapshot available locally did not enumerate
  Helium at the time of this check, so treat that snapshot as lagging for this
  new model.
- The app's direct Google provider path uses `@ai-sdk/google 2.0.102`.
  `parseAgentModel("google:gemini-helium")` returns
  `{ provider: "google", model: "gemini-helium" }`; with
  `COPILOTKIT_AGENT_MODEL=google:gemini-helium` the factory creates an AI SDK
  V2 model with `modelId: "gemini-helium"` and provider
  `google.generative-ai` without a network call. No dependency upgrade was
  required for construction.
- Bare `gemini-*`/`gemma-*` ids are interpreted as Google too, so the deployed
  `COPILOTKIT_AGENT_MODEL=gemini-helium` form is supported. This was added
  after the Preview build rejected a bare Helium id before the durable
  controls could be tested.
- Live Gemini Helium calls, tool continuation, structured output and AG-UI
  streaming were **not** run in this offline check. They remain behind the
  bounded Preview inference approval gate.
