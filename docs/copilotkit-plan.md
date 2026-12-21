# AMO 2027 — CopilotKit implementation plan

Date: 2026-12-20 | Status: proposed, documentation only
Linear: https://linear.app/amo100/project/ai-dash-bf99f8bef2ab/issues
Related database plan: https://github.com/amoai-tech/amo-2027/pull/1

## 1. Baseline and architecture

Main package.json declares CopilotKit react-core/runtime 1.92.0, AG-UI Mastra 2.1.1, AG-UI client 1.0.5, Mastra core 1.41.0, Next 16.4.6, React 19.2.8 and Zod 3.25. AMO-34 targets CopilotKit 1.93.1; AMO-35 targets Mastra 1.91.0. These are planned upgrades, not verified installed versions. Current v2 docs use @copilotkit/react-core/v2; Context7 did not have exact 1.93.1 docs. Verify lockfile, peer dependencies and actual exports before implementation; do not infer package major from API generation. No new runtime or database architecture.

CopilotKit owns interactive UI and user intent; Mastra owns research and reasoning; Supabase owns confirmed drafts and approved projects. Managed chat owns transcripts. Keep the five-table core and four-stage wizard. Detailed Mastra tools, models, workflows and memory design will be a separate plan.

```mermaid
flowchart LR
 U[Client] --> W[Wizard and dashboard]
 W --> C[CopilotKit v2]
 C <-->|AG-UI| M[Existing Mastra agent]
 M --> F[Research tools]
 W --> S[Authenticated save and approval API]
 S --> D[(Supabase)]
 D --> W
```

## 2. Implementation sequence

### Phase 0 — foundation (P0)

AMO-28, 34, 35, 29, 30. Inspect starter routes and provider; pin compatible versions; use existing runtime URL and agent ID; use native chat/sidebar and stylesheet once. Confirm authentication and persistent user-scoped threads. Run npm ci if npm lockfile is canonical, npm ls for CopilotKit/AG-UI/Mastra, npx tsc --noEmit, npm run build, npm run dev. Verify Inspector and two-user isolation. Never expose provider keys. Intelligence realtime is a separately gated capability, not a prerequisite for basic streaming.

### Phase 1 — manual proof (P0)

AMO-31, 40, 41. Build one editable manual profile and approved roadmap with real dashboard data. Reuse existing UI. Supabase migrations and revision-aware save/approval RPCs are planned, not available at this PR baseline. Before integrating Phase 1 persistence, AMO-37/39/40/41 must implement and verify the isolated schema, owner-scoped RLS, revision conflicts, atomic approval, rollback, idempotent retries and two-user isolation. AMO-38 authentication must also pass. Register one frontend navigation tool and one typed result card. Demonstrate reload, duplicate approval prevention and manual operation without AI.

### Phase 2 — website-first wizard (P0)

AMO-50, 51. Stage 1: URL or manual entry, research progress, editable profile with evidence and unknowns. Stage 2: industry-specific questions, user-entered pain points and constraints. Stage 3: ranked recommendation cards with impact/effort/readiness, accept/reject. Stage 4: readiness and roadmap preview; explicit approval of exact revision. Never overwrite confirmed edits with stale AI responses. Persist validated answers through the RPC implemented and verified in Phase 1; no automatic project creation.

### Phase 3 — dashboard (P0)

AMO-51, 32. Show confirmed profile, approved strategy, phases, tasks, next action and computed progress. Context-aware assistant can explain project, filter tasks and navigate; no direct privileged mutations. Display real records and empty/error states. Manual controls always work. Certify hosted preview and production acceptance separately.

### Phase 4 — advanced (P1/P2)

AMO-52, 54, 46, 49, 53. Add bounded insights catalog, durable background jobs, optional realtime, research history and governed project changes only after core acceptance. Avoid parallel rendering frameworks and duplicate chat storage.

## 3. Feature-by-feature implementation and official references

P0 = core; P1 = post-MVP; P2 = optional evaluation, not a commitment. All supplied reference topics are indexed below (duplicate WebMCP removed). Current documentation was sampled via Firecrawl v2 reference, CopilotKit Docs, Context7 and Mastra Docs; individual linked pages were not all independently fetched. Confirm exact version support during AMO-34.

### P0 — Runtime and security (AMO-34 / AMO-30)

Reuse starter runtime; authenticate every run and thread lookup server-side; verify AG-UI streaming, cancellation and reconnect; use Inspector in development only.

- https://docs.copilotkit.ai/mastra/backend/copilot-runtime
- https://docs.copilotkit.ai/mastra/backend/ag-ui
- https://docs.copilotkit.ai/mastra/runtime-server-adapter
- https://docs.copilotkit.ai/mastra/auth
- https://docs.copilotkit.ai/mastra/inspector

### P0 — Frontend tools (AMO-31 / AMO-50 / AMO-51)

Register typed navigation, focus and suggestion tools; validate arguments and current step; never allow a tool to bypass approval.

- https://docs.copilotkit.ai/mastra/frontend-tools
- https://docs.copilotkit.ai/mastra/generative-ui/tool-based

### P0 — Tool and state rendering (AMO-31 / AMO-50 / AMO-51)

Render research progress, evidence, recommendations and milestones with existing React components; validate completed tool output; use partial values only for previews.

- https://docs.copilotkit.ai/mastra/generative-ui/tool-rendering
- https://docs.copilotkit.ai/mastra/generative-ui/state-rendering

### P0 — Shared state (AMO-50 / AMO-51)

Use useAgent for draft projections; scope by owner/session/revision; separate user edits from AI suggestions; expose read-only project context; Supabase remains authoritative.

- https://docs.copilotkit.ai/mastra/shared-state
- https://docs.copilotkit.ai/mastra/shared-state/rendering-in-app
- https://docs.copilotkit.ai/mastra/shared-state/streaming
- https://docs.copilotkit.ai/mastra/shared-state/agent-readonly

### P0 — Human approval (AMO-51 / AMO-41)

Use native interrupt only if pinned adapter supports suspend/resume; render approval in wizard panel; server checks exact reviewed revision and idempotency; reject/cancel/reload tests; fallback to ordinary explicit approval UI.

- https://docs.copilotkit.ai/mastra/human-in-the-loop
- https://docs.copilotkit.ai/mastra/human-in-the-loop/useInterrupt
- https://docs.copilotkit.ai/mastra/human-in-the-loop/headless
- https://docs.copilotkit.ai/mastra/human-in-the-loop/governed-actions

### P1 — Component catalog and surfaces (AMO-52)

Pilot one read-only dashboard insights surface; allowlist typed cards and actions; reuse AMO theme; prefer tool transport; markdown mode only after sanitization tests; migration guide only if legacy A2UI exists.

- https://docs.copilotkit.ai/mastra/generative-ui/components
- https://docs.copilotkit.ai/mastra/generative-ui/components/surfaces
- https://docs.copilotkit.ai/mastra/generative-ui/components/catalogs
- https://docs.copilotkit.ai/mastra/generative-ui/components/state-and-actions
- https://docs.copilotkit.ai/mastra/generative-ui/components/theming
- https://docs.copilotkit.ai/mastra/generative-ui/components/transports
- https://docs.copilotkit.ai/mastra/generative-ui/components/markdown-mode
- https://docs.copilotkit.ai/mastra/generative-ui/components/from-a2ui

### P1 — Fixed schema (AMO-52)

Evaluate fixed data-bound report template only if existing React cards are insufficient; choose one rendering engine.

- https://docs.copilotkit.ai/mastra/generative-ui/a2ui/fixed-schema

### P2 — Alternative renderers (AMO-52 (evaluation only))

Compare only against a concrete unmet need; dynamic layouts, third-party MCP widgets and sandboxed generated UI are not core. Do not install all renderers; no privileged data or actions in untrusted UI.

- https://docs.copilotkit.ai/mastra/generative-ui/a2ui/dynamic-schema
- https://docs.copilotkit.ai/mastra/generative-ui/json-render
- https://docs.copilotkit.ai/mastra/generative-ui/hashbrown
- https://docs.copilotkit.ai/mastra/generative-ui/mcp-apps
- https://docs.copilotkit.ai/mastra/generative-ui/open-generative-ui

### P1 — Conversation and background work (AMO-52 / AMO-46)

Reuse managed threads; import only when legacy migration is needed; pilot background research with durable job status, cancel/retry and ownership; certify Intelligence entitlement and transport before enabling.

- https://docs.copilotkit.ai/mastra/threads-import
- https://docs.copilotkit.ai/mastra/background-tasks
- https://docs.copilotkit.ai/mastra/intelligence/overview

### P2 — WebMCP and multi-agent (AMO-54 (evaluation only))

WebMCP exposes browser capabilities to compatible external agents; not required for internal frontend tools. Evaluate read-only tools and browser support; subagents belong in future Mastra plan.

- https://docs.copilotkit.ai/mastra/webmcp
- https://docs.copilotkit.ai/mastra/multi-agent/subagents

### P2 — Alternative runtime and deployment (AMO-30 / AMO-32 (evaluation only))

Keep official starter adapter and existing deployment; evaluate custom runner, self-managed agents or AgentCore only for documented gaps.

- https://docs.copilotkit.ai/mastra/backend/custom-ag-ui-agent
- https://docs.copilotkit.ai/mastra/backend/agent-runner
- https://docs.copilotkit.ai/mastra/backend/self-managed-agents
- https://docs.copilotkit.ai/mastra/deploy/agentcore

Additional references:
- https://docs.copilotkit.ai/reference/v2 — provider, imports, hooks and UI.
- https://docs.copilotkit.ai/cookbook — reuse examples rather than copying whole apps.
- https://docs.copilotkit.ai/integrations/mastra — integration overview.
- https://mastra.ai/integrations/agentic-ui/copilotkit — official adapter boundary.
- https://docs.copilotkit.ai/generative-ui/components — current components/surfaces engine; A2UI 1.0 candidate, API may change.

## 4. Component inventory

| Component | Source | User action |
|---|---|---|
| ResearchProgress | streamed tool status | cancel/retry |
| BusinessProfileForm | validated draft and evidence | edit/confirm |
| EvidenceCard | source URL and observed/inferred status | inspect |
| DiagnosticQuestion | approved question schema | answer/skip |
| RecommendationCard | validated suggestion | accept/reject |
| RoadmapPreview | exact draft revision | review |
| ApprovalPanel | pending approval and server revision | approve/cancel |
| ProjectSummary | committed project | open |
| MilestoneTimeline | saved phases | inspect |
| TaskList / ProgressCard | saved tasks | filter |
| ProjectInsightCard | verified project facts | inspect source |

Reuse existing design components; proposed names, not confirmed files. useFrontendTool registers callable UI actions; useRenderTool renders existing tool calls without registering another tool; useAgent mirrors state. useComponent is another typed component option; choose the simplest supported pattern. Keep render functions side-effect-free. Do not treat model reasoning text as verified evidence.

## 5. State and security contract

- Separate transient streamed suggestions from confirmed versioned data. Every run is tied to authenticated owner, session, thread and revision. Reject stale events and unauthorized identifiers.
- AMO-50: the server-side research tool and actual outbound fetcher must enforce public HTTP(S) destination policy before connecting and on every redirect. Reject private, loopback, link-local, reserved and metadata destinations, unsafe schemes and DNS rebinding; verify equivalent enforcement by any external research provider. If enforcement cannot be demonstrated, disable URL research and retain manual entry. Authentication and content validation are not substitutes for destination checks.
- Validate Zod schemas on server; client validation is UX only. Treat website content as untrusted. Never pass arbitrary HTML or executable code into core cards.
- Frontend actions allowlisted; navigation/filtering safe; all writes authorized on server. Approval must be explicit, revision-bound and atomic; cancel/deny never commits.
- Reload restores durable draft and chat independently; do not copy transcripts. Abort/disconnect must not leave UI stuck. Background job durability is not implied by streaming.
- Show source links, unknowns and confidence classification; no invented business metrics. No client secrets, raw internal logs or cross-user data in context.

## 6. Acceptance and tests

- Build/typecheck and dependency checks pass; add focused component/contract tests and Playwright using existing test tooling or establish it in AMO-32.
- Two real accounts: unauthorized draft, thread and project access rejected; logout clears scoped UI.
- Verify outbound destination refusal in the target deployment, including redirects and DNS rebinding; manual entry remains usable after refusal.
- Research success, timeout, malformed output, stale result and manual fallback; user edits survive refresh.
- All four stages usable without chat; keyboard and 390/768/desktop layouts; accessible focus, loading/error/empty states.
- Approve exact revision once; double-click/retry/reload returns same project; reject excludes recommendations; dashboard reads committed data.
- Verify actual AG-UI event sequence, tool result rendering, cancellation, reconnect and no duplicate registrations; test native interrupt resume only if supported.
- Record exact commit, preview URL, screenshots, test logs and installed versions; no production deployment until gates pass.

## 7. Linear mapping and scope guard

The original 38 AI-dash issues were reviewed by title/status; subsequent roadmap updates added AMO-55 (controlled generative surfaces) and AMO-56 (optional UI evaluation). Reuse AMO-34/30/31/50/51/52/32; AMO-24/25 remain broader tracking references. Reuse the existing issues, including AMO-55/56 for advanced work; do not create duplicates. Advanced work maps to AMO-46/49/53/54 only when scope matches. Do not mark implementation done from documentation. No new renderer, agent runner, cloud deployment or database schema without a demonstrated need.

## 8. Real-world example

A property agency enters its website. ResearchProgress shows the scan; BusinessProfileForm displays sourced services; the client corrects its target market. Diagnostics reveal missed WhatsApp inquiries. RecommendationCard proposes lead qualification and follow-up. The client accepts, reviews the roadmap and explicitly approves. The dashboard displays the actual saved milestones and tasks; asking "what is next?" uses authorized project context, not invented metrics.


## 9. Official example reuse playbook

Review date: 2026-12-20. The example READMEs for Mastra starter, both Mastra canvases, ShadCN, A2A/A2UI, generative-ui-shop, multi-agent canvas and Agents Everywhere were inspected, plus the project manager state parser. Directory indexes below are discovery links, not independently audited inventories. Examples track upstream main; pin a reviewed commit and verify compatibility with AMO's installed packages before adapting. No wholesale starter replacement.

### P0 — existing Mastra starter (AMO-30/34)

- https://github.com/CopilotKit/CopilotKit/tree/main/examples/integrations/mastra
- https://github.com/CopilotKit/CopilotKit/blob/main/examples/integrations/mastra/README.md
- Compare existing provider, runtime route, agent discovery, dev scripts and thread configuration against starter. Preserve the configured provider/model and existing runtime. The checked-in default is `openai:gpt-6-luna` in `src/mastra/agents/index.ts` and `.env.example`; NVIDIA Nemotron is an intended environment-specific override via `COPILOTKIT_AGENT_MODEL`, not the repository default. Verify the actual deployment configuration without exposing credentials. Do not run init over AMO or add another agent server.
- In an isolated example checkout, copy .env.example to .env, configure the supported model securely, install with the example's package manager and run npm run dev. README also documents optional Intelligence and Channels; do not provision them just to test core chat.
- Acceptance: authenticated streaming, tool results, cancellation, persistent user-scoped threads, two-user isolation.

### P0 — project manager dashboard (AMO-31/51)

- https://github.com/CopilotKit/CopilotKit/tree/main/examples/canvas/mastra-pm
- https://github.com/CopilotKit/CopilotKit/blob/main/examples/canvas/mastra-pm/src/lib/state.ts
- https://github.com/CopilotKit/CopilotKit/tree/main/examples/canvas/mastra-pm/src/mastra
- Reuse the v2 shared-state project board pattern, typed state parser, partial-state handling and task columns (To Do / In Progress / Done). Map projectName/projectDescription/tasks/users to authorized AMO project data; remove sample seeds, theme-changing tool and unrestricted agent writes. Render persisted milestones and tasks; agent changes are proposals, approved writes go through the server API implemented and verified in Phase 1.
- Upstream README: Node 22.13+, pnpm 10.33.4. From upstream root run corepack enable, pnpm install --frozen-lockfile; copy examples/canvas/mastra-pm/.env.example to .env in that directory and set OPENAI_API_KEY for isolated demo; run pnpm nx dev @copilotkit-examples/mastra-pm. Validate with pnpm nx run-many -t test,check-types,lint,build -p @copilotkit-examples/mastra-pm.
- Demo state is in-memory and resets on restart; do not copy its persistence model or same-process runtime. Acceptance: malformed streamed records cannot crash dashboard; reload retains real tasks; no duplicate or unauthorized writes.

### P0 — editable wizard and roadmap (AMO-31/50/51)

- https://github.com/CopilotKit/CopilotKit/tree/main/examples/canvas/mastra
- https://github.com/CopilotKit/CopilotKit/blob/main/examples/canvas/mastra/src/app/page.tsx
- https://github.com/CopilotKit/CopilotKit/blob/main/examples/canvas/mastra/src/mastra/tools/index.ts
- Adapt Project card fields/checklists to business profile and roadmap, Entity card to business facts, Note to diagnostic answers, Chart to verified metrics. Reuse bidirectional edit and progress UX; retain AMO's fixed four stages instead of a free-form canvas.
- README architecture uses legacy useCoAgent/useCopilotAction; translate to verified v2 useAgent/useFrontendTool rather than copying old imports. Native interrupt only when pinned adapter supports it. Run example separately with its README setup (model key, pnpm install, pnpm dev).
- Acceptance: edit a profile manually and via AI suggestion, reject stale changes, review evidence, approve exact revision once, resume after refresh.

### P1 — custom chat and approval UX (AMO-31/51)

- https://github.com/CopilotKit/CopilotKit/tree/main/examples/shadcn
- Adapt local chat components, useAgent message rendering, useFrontendTool chart and useHumanInTheLoop picker into AMO-branded research cards and approval UI. Do not copy Built-in Agent runtime, fixed prompts, sample chart or taco demo. Use existing Mastra and verified approval contract.
- Isolated demo: Node 20+, cd examples/shadcn; corepack enable; pnpm install; copy .env.example to .env.local and configure demo key/model; pnpm dev. Checks: pnpm typecheck, pnpm lint, pnpm build.
- Acceptance: keyboard-accessible chat, responsive layout, correct tool states and explicit approve/reject.

### P1 — dashboard generative surfaces (AMO-52)

- https://github.com/CopilotKit/CopilotKit/tree/main/examples/v2/generative-ui-shop
- Reuse GenerativeUISurface pattern with allowlisted components and fallback. Replace featured products with project insights, product recommendations with AI service recommendations, cart suggestions with next actions. Use only authorized data and typed components; do not copy React Router, TanStack agent, Prisma/SQLite or commerce logic.
- Upstream setup: root pnpm install; pnpm nx run-many -t build --projects=@copilotkit/react-core,@copilotkit/runtime; configure example .env; inside example pnpm prisma generate && pnpm db:setup; pnpm example-dev (localhost:3012). Use disposable demo DB only.
- Gate on pinned version support; fallback to ordinary React cards. Acceptance: only intended surface changes; fallback works; invalid component/action rejected.

### P1 — approval and contextual assistant reference (AMO-51/52)

- https://github.com/CopilotKit/agents-everywhere-starter-kit
- https://github.com/CopilotKit/agents-everywhere-starter-kit/tree/main/apps/web
- Web template demonstrates page context, frontend tools, agent-rendered UI and reviewed server-side follow-up persistence. Adapt approval/save/read-back pattern to AMO roadmap; do not adopt Ambiguous AI, OpenAI agent SDK or rerun onboarding in AMO. README web command npm run dev:web; consult app README for dependencies and credentials.
- Slack and mobile templates are optional future channel references, not MVP; no new mobile app or Slack integration.

### P2 — alternative UI and multi-agent references

- https://github.com/CopilotKit/CopilotKit/tree/main/examples/integrations/a2a-a2ui — restaurant finder demonstrates declarative UI. Review app/page.tsx and agent/prompt_builder.py for UI contracts only. Python/ADK/A2A stack is unnecessary for AMO; do not install. Evaluate fixed or catalog-based UI first.
- https://github.com/CopilotKit/open-multi-agent-canvas — README states consolidated into https://github.com/CopilotKit/CopilotKit/tree/main/examples/showcases/multi-agent-canvas . Use as future multi-agent UX inspiration only; legacy LangGraph/Python/Cloud architecture is not AMO's Mastra stack. Defer to Mastra plan.

### Discovery index and selection rules

- https://github.com/orgs/CopilotKit/repositories — official repository discovery.
- https://github.com/CopilotKit/CopilotKit/tree/main/examples — example index.
- https://github.com/CopilotKit/CopilotKit/tree/main/examples/canvas — canvas patterns.
- https://github.com/CopilotKit/CopilotKit/tree/main/examples/integrations — framework adapters; select Mastra.
- https://github.com/CopilotKit/CopilotKit/tree/main/examples/showcases — UX inspiration.
- https://github.com/CopilotKit/CopilotKit/tree/main/examples/v1 — legacy migration reference only.
- https://github.com/CopilotKit/CopilotKit/tree/main/examples/v2 — preferred API examples; inspect exact example README and package.json before reuse.

### Developer execution checklist

1. Read AMO AGENTS.md if present, existing plan, package.json and lockfile; map current files before creating new ones.
2. Clone upstream separately (git clone https://github.com/CopilotKit/CopilotKit.git); record git rev-parse HEAD. Read selected README, package.json, source and tests. Run only relevant example in isolation with nonproduction credentials.
3. Adapt the smallest compatible UI pattern into AMO's existing components and routes. Record source permalink at reviewed commit, license obligations and changed files in PR. No new runtime, database or agent framework.
4. Test manual and AI flows, malformed state, refresh, cancellation, explicit approval and account isolation. Use AMO's existing build/typecheck and browser test gates. Record preview URL and evidence.
5. Map work to existing Linear issues above. Do not mark done based on upstream demo success; AMO must pass its own acceptance tests.

