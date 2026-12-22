# AMO 2027 — Mastra implementation plan

## 1. Outcome and architecture
Deliver website-first discovery, confirmed business profiles, targeted diagnostics, ranked AI services, approved roadmaps and an intelligent client dashboard. Keep existing Vite marketing unchanged. Reuse the official Next.js/CopilotKit v2/AG-UI Mastra runtime, NVIDIA Nemotron, Firecrawl, Zod and existing Supabase business-record contracts. No second public runtime, duplicate transcript store or new authentication system. Coordinate with [Supabase PR #1](https://github.com/amoai-tech/amo-2027/pull/1) and [CopilotKit PR #2](https://github.com/amoai-tech/amo-2027/pull/2); these plans are complementary.

## 2. Phases
| Phase | Agents | Outcome |
|---|---|---|
| Core | 1 | Authenticated assistant, typed tools, memory, streaming and manual wizard proof |
| MVP | 4 total | Research, diagnostics, strategy and approved dashboard |
| Advanced | Up to 7 total | Project intelligence, market research and proactive automation |

Counts are design targets, not mandatory separate agents. Prefer deterministic functions and workflows over model calls.

## 3. Agents
| Agent | Phase | Responsibility |
|---|---|---|
| AMO Assistant | Core | Contextual guidance, service catalog, authorized project queries |
| Business Research | MVP | Evidence-backed editable profile |
| Business Diagnostics | MVP | Targeted questions and validated requirements |
| AI Strategy | MVP | Rank services and generate roadmap |
| Project Intelligence | Advanced | Explain actual progress and risks |
| Market Intelligence | Advanced | Competitor and market research |
| Automation | Advanced | Prepare scheduled reports and proposed actions |

Real-world example: a real estate agency enters its URL; research identifies property sales and WhatsApp, leaves team size unknown, asks about missed inquiries, recommends lead qualification and viewing automation, and creates a project only after explicit review.

## 4. Workflows
```mermaid
flowchart TD
 A[Website or manual entry] --> B[Research and evidence]
 B --> C[Editable profile]
 C --> D[Confirm profile]
 D --> E[Diagnostics]
 E --> F[Rank services]
 F --> G[Select services]
 G --> H[Roadmap review]
 H --> I{Explicit approval}
 I -->|Revise| H
 I -->|Approve| J[Atomic project creation]
 J --> K[Dashboard]
```
- Research: validate public URL and every redirect; reject private destinations, cap five pages, bound time/tokens/cost, Firecrawl Map/Scrape, optional Search corroboration, extract structured facts with source URL and timestamp, mark observed/inferred/unknown, validate Zod, show editable draft. Treat website text as untrusted; manual fallback; reject stale responses.
- Diagnostics: confirmed profile → relevant questions → customer answers → validated requirements. Ask about goals, bottlenecks, readiness, budget and constraints.
- Strategy: confirmed requirements + approved AMO catalog → rank impact/effort/readiness with evidence and assumptions → customer selects services. No invented prices or capabilities.
- Roadmap: selected services → phases/tasks/milestones → dependency validation → reviewed revision → explicit approval through existing owner-checked atomic RPC, outside agent tools. Reject stale revision, repeated approval returns same project, rejected services excluded.
- Advanced: project reporting, market research, scheduled monitoring; bounded jobs, cancellation, recovery and approval before external effects.
Use native suspend/resume and HITL only when pinned adapter supports it; otherwise ordinary application approval. Persist business state through existing wizard APIs, not workflow snapshots alone.

## 5. Tools
Core: getBusinessContext, getServiceCatalog, getWizardState.
MVP: mapWebsite, scrapeWebsite, searchBusiness, extractBusinessProfile, getDiagnosticAnswers, rankAISolutions, validateRoadmap, getProjectSummary, getProjectProgress.
Advanced: searchKnowledgeBase, analyzeProjectRisks, researchCompetitors, generateProjectReport, proposeTaskUpdate, proposeNotification, getJobStatus, cancelResearchJob.
These are proposed names; extraction/ranking/validation can be ordinary functions. Typed inputs/outputs, server-derived identity, ownership checks, bounded retries, sanitized errors, no privileged write tools. Calculate progress deterministically from actual tasks.

## 6. Core implementation
AMO-28/34/35: inspect package.json and lockfile; prior pins Mastra core 1.41.0, CopilotKit 1.92.0, AG-UI Mastra 2.1.1, memory 1.20.2. Targets 1.91.0 and 1.93.1 respectively subject to compatibility. Verify actual installed versions, adapter exports, NVIDIA generation and build. Use current integration docs, not v0 as primary.
AMO-29/30: verified server identity on every request, one authorized agent/runtime, scoped thread/resource identity, existing managed Intelligence history ownership, no shared demo fallback, processors/guardrails, typed tool results, observability (latency, cost, errors, tool calls; redact sensitive data).
AMO-31: manual profile → reviewed roadmap → real dashboard before automated research.
AMO-50/51: implement four workflows above, using existing wizard_sessions, wizard_answers, projects, roadmap_phases, project_tasks. Step 1 confirmed profile; step 2 diagnostics; step 3 ranked recommendations; step 4 readiness/review. No new core research tables. Dashboard reads approved snapshot and actual tasks.
CopilotKit owns UI: useAgent shared projection, useRenderTool typed backend results, useFrontendTool safe UI actions, native interrupt only if supported. No side effects from rendering. Research progress, evidence cards, editable profile, questions, recommendations, roadmap and approval, dashboard summary/milestones/tasks. See PR #2 for UI implementation; do not duplicate.

## 7. Advanced
AMO-46: durable agents/background jobs, bounded leases, unique request key, retry/cancel/recovery, stale revision rejection; beta capabilities require compatibility proof. No distributed workers until needed.
AMO-52: authorized project intelligence, activity and managed conversation links; no transcript copy.
AMO-54: research history, provenance, optional enrichment and knowledge retrieval after core. AMO-43/45/53 protect documents and access; AMO-47 owns outbox notifications; AMO-49 owns realtime; AMO-55 owns controlled generative UI; AMO-56 owns optional UI/agent interoperability evaluation.
Evaluate observational memory, semantic recall, multi-user threads, knowledge scopes, pinned context, sequences, importers, subagents, skills, goals, schedules, thread streams, WhatsApp channels, dynamic workflows, time travel, browser, MCP, SDK agents and ACP only for demonstrated needs. No autonomous external actions or new infrastructure without approval.

## 8. Official examples and reuse
- [GenUI Data Explorer](https://github.com/mastra-ai/template-genui-data-explorer): controlled dashboard charts/cards, data sources and agent architecture. Run separately with sample data: npx create-mastra@latest genui-data-explorer --template genui-data-explorer; cd genui-data-explorer; npm install; cp .env.example .env; configure nonproduction model credentials; npm run dev. Verify current README and pin upstream revision before adapting.
- [UI components](https://github.com/mastra-ai/mastra/blob/main/templates/template-genui-data-explorer/docs/ui-components.md), [data sources](https://github.com/mastra-ai/mastra/blob/main/templates/template-genui-data-explorer/docs/data-sources.md), [architecture](https://github.com/mastra-ai/mastra/blob/main/templates/template-genui-data-explorer/docs/architecture.md).
- [Mastra Canvas](https://github.com/CopilotKit/CopilotKit/tree/main/examples/canvas/mastra): editable wizard cards; translate legacy hooks to v2.
- [Mastra PM](https://github.com/CopilotKit/CopilotKit/tree/main/examples/canvas/mastra-pm): roadmap/task state, not demo persistence.
- [Integration starter](https://github.com/CopilotKit/CopilotKit/tree/main/examples/integrations/mastra): native adapter patterns, not replacement runtime.
- [Agent example](https://github.com/mastra-ai/mastra/tree/main/examples/agent), [suspend/resume](https://github.com/mastra-ai/mastra/blob/main/examples/agent/src/mastra/workflows/other.ts), [evals with memory](https://github.com/mastra-ai/mastra/tree/main/examples/evals-with-memory), [skills](https://github.com/mastra-ai/skills).
- [Organization](https://github.com/orgs/mastra-ai/repositories), [templates](https://github.com/mastra-ai/mastra/tree/main/templates), [examples](https://github.com/mastra-ai/mastra/tree/main/examples).
Read README/package/source/tests at pinned commit; run isolated demo; adapt smallest pattern; test AMO compatibility. Examples not executed as part of this plan.

## 9. Proposed code organization
Adapt existing src/mastra structure: index.ts; agents/{amo-assistant,business-research,business-diagnostics,ai-strategy}.ts; workflows/{business-research,business-diagnostics,ai-strategy,project-roadmap}.ts; tools/{firecrawl,business,services,projects}; schemas/{business-profile,diagnostics,recommendations,roadmap}.ts; memory, processors, scorers, tests. Inspect actual paths before creating files.

## 10. Acceptance and testing
- Verify lockfile install, actual versions, typecheck, build, existing test scripts, agent/tool streaming, refresh/restart, two-user isolation and logout.
- Research fixtures: valid evidence, unknown facts, malicious text, invalid URLs/redirects, provider timeout, manual fallback, cancellation and stale results.
- Strategy fixtures: relevant questions, catalog-only recommendations, valid dependencies, rejected services excluded, revision conflict, idempotent approval and rollback.
- Dashboard: real task counts, owned project only, 390/768/desktop, keyboard, no fabricated metrics.
- Evaluate structured output validity, evidence coverage, recommendation relevance and safety; target 100% accepted schema validity, zero unsupported claims in accepted fixtures, zero cross-user exposure/duplicate projects, normal research under three minutes (measure, not guarantee), all critical checks pass.
- AMO-32: exact commit preview, runtime versions, sanitized logs, screenshots and test evidence. No production traffic switch.
Use canonical package manager and scripts; e.g. npm ci if npm lockfile, npm ls, npx tsc --noEmit, npm run build, then focused tests and Playwright. Verify scripts before running.

## 11. Existing Linear ownership
AMO-35/34 upgrades; AMO-29 identity/storage; AMO-30 agent/runtime; AMO-31 manual proof; AMO-50 research; AMO-51 diagnostics/strategy/roadmap/dashboard; AMO-32 certification; AMO-46 recovery; AMO-52 intelligence; AMO-54 research history; AMO-55/56 UI advanced. No duplicate CopilotKit tasks. Preserve existing statuses and dependencies.

## 12. Official reference index
- https://mastra.ai/integrations/agentic-ui/copilotkit
- https://docs.copilotkit.ai/mastra
- https://mastra.ai/docs/v0/frameworks/agentic-uis/copilotkit
- https://mastra.ai/reference?list=acp
- https://github.com/mastra-ai/mastra/releases
- https://mastra.ai/docs/agents/tools
- https://mastra.ai/docs/agents/structured-output
- https://mastra.ai/docs/agents/human-in-the-loop
- https://mastra.ai/docs/agents/resumable-streams
- https://mastra.ai/docs/agents/guardrails
- https://mastra.ai/docs/agents/processors
- https://mastra.ai/docs/workflows/workflow-state
- https://mastra.ai/docs/workflows/control-flow
- https://mastra.ai/docs/workflows/agents-and-tools
- https://mastra.ai/docs/workflows/dynamic-workflows
- https://mastra.ai/docs/workflows/snapshots
- https://mastra.ai/docs/workflows/suspend-and-resume
- https://mastra.ai/docs/workflows/human-in-the-loop
- https://mastra.ai/docs/workflows/time-travel
- https://mastra.ai/docs/harness/durable-agents
- https://mastra.ai/docs/harness/background-tasks
- https://mastra.ai/docs/harness/goals
- https://mastra.ai/docs/harness/schedules
- https://mastra.ai/docs/harness/agent-controller
- https://mastra.ai/docs/memory/message-history
- https://mastra.ai/docs/memory/observational-memory
- https://mastra.ai/docs/memory/semantic-recall
- https://mastra.ai/docs/memory/memory-processors
- https://mastra.ai/docs/memory/multi-user-threads
- https://mastra.ai/docs/knowledge/scopes-and-access
- https://mastra.ai/docs/knowledge/agents-and-tools
- https://mastra.ai/docs/knowledge/pinned-context
- https://mastra.ai/docs/knowledge/sequences
- https://mastra.ai/docs/knowledge/search
- https://mastra.ai/docs/knowledge/load-your-content
- https://mastra.ai/docs/knowledge/importers
- https://mastra.ai/docs/studio/knowledge
- https://mastra.ai/docs/subagents
- https://mastra.ai/docs/skills
- https://mastra.ai/docs/channels
- https://mastra.ai/docs/signals/thread-streams
- https://mastra.ai/docs/browser
- https://mastra.ai/docs/connections/mcp
- https://mastra.ai/docs/connections/sdk-agents
- https://mastra.ai/docs/storage
- https://mastra.ai/docs/server/server-adapters
- https://mastra.ai/docs/server/mastra-client
- https://mastra.ai/docs/studio/deployment
- https://mastra.ai/docs/studio/editor
- https://mastra.ai/docs/studio/auth
- https://mastra.ai/docs/studio/observability
- https://mastra.ai/docs/auth/agent-identity
- https://mastra.ai/docs/auth/simple-auth
- https://mastra.ai/docs/auth/workers
- https://mastra.ai/docs/deployment/mastra-server
- https://mastra.ai/docs/deployment/workers
- https://mastra.ai/docs/guides/multi-agent-systems
- https://mastra.ai/docs/guides/context-engineering
- https://mastra.ai/docs/guides/authentication-identity
- https://mastra.ai/docs/guides/mcp-authentication-authorization
- https://mastra.ai/docs/guides/build-an-eval-loop
- https://mastra.ai/docs/guides/testing-stateful-agents

Reference index includes user-supplied URLs; not every page or example was independently tested. This is a documentation plan, not implementation evidence.
