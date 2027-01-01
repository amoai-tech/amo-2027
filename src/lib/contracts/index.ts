/**
 * AMO 2027 — shared versioned contracts (AMO-74).
 *
 * One source of truth for the business profile, diagnostics, recommendations,
 * roadmap, wizard draft/review/approval and approved project snapshot, shared
 * by the database layer (AMO-39/40/41), the UI wizard/dashboard (AMO-51/25)
 * and the Mastra strategy/research agents (AMO-50/76).
 *
 * Layout:
 * - `business-profile.ts` — profile (step 1) + shared primitives (ids, ISO
 *   dates, bounded text, public URLs, evidence, JSON size caps).
 * - `diagnostics.ts` — diagnostics (step 2): goals, pain, tools, volume,
 *   budget/currency, constraints, readiness, unknowns.
 * - `strategy.ts` — recommendations (step 3, accepted/rejected decisions plus
 *   undecided proposals) and the strategy brief/readiness/roadmap (step 4).
 * - `roadmap.ts` — ordered phases, tasks, milestones and success criteria.
 * - `wizard.ts` — draft (`revision`, `answers`, separate `suggestions`,
 *   `reviewedRevision`, `reviewSnapshot`), review snapshot and RPC inputs.
 * - `strategy-workspace.ts` — durable AI strategy draft state (profile,
 *   diagnostics, undecided proposals, selected ids and draft brief).
 * - `project.ts` — approved project snapshot and dashboard progress.
 *
 * Contract rules:
 * 1. Every persisted artifact is versioned (`schemaVersion: 1` /
 *    `SCHEMA_VERSION`); mismatched versions fail closed rather than parsing.
 * 2. Unknown keys are rejected everywhere, including forged `ownerId` /
 *    `owner_id` / `userId` / `auth` fields. Client contracts never carry
 *    ownership; the server derives it from verified Supabase claims.
 * 3. Draft `answers` and AI `suggestions` are separate channels. Suggestions
 *    carry `inputRevision` so late responses can be discarded; nothing in
 *    suggestions enters the review snapshot or approved project.
 * 4. A review snapshot contains accepted recommendations only and is frozen at
 *    `reviewedRevision`; approval copies it into `approvedBrief` and keeps
 *    `sourceRevision === reviewedRevision`.
 * 5. Sizes are bounded per field/list, per persisted JSON payload (256 KiB for
 *    step answers/suggestions, 512 KiB for snapshots) and unknown HTTP(S)
 *    evidence URLs are rejected.
 *
 * ---------------------------------------------------------------------------
 * Zod 4 migration (follow-up after AMO-35 lands root `zod 4.6.7`)
 * ---------------------------------------------------------------------------
 * This branch is based on main `a72a68e` where root `zod` is `^3.25`
 * (3.25.76 installed), while AMO-35 upgrades to Zod 4.6.7. The contracts use
 * APIs that exist in both majors and avoid Zod 3-only patterns, so the only
 * required work after AMO-35 is the mechanical migration below (behavior must
 * stay identical; re-run `npm test` and `npx tsc --noEmit`):
 *
 * | Current (Zod 3.25)                          | Zod 4.6.7                                   |
 * | ------------------------------------------- | ------------------------------------------- |
 * | `z.string().uuid()`                         | `z.uuid()` (stricter RFC 9562 variant check)|
 * | `z.string().datetime({ offset: true })`     | `z.iso.datetime({ offset: true })`          |
 * | `z.string().date()`                         | `z.iso.date()`                              |
 * | `z.string().url()`                          | `z.url()`                                   |
 * | `z.object({...}).strict()`                  | `z.strictObject({...})` (`.strict()` deprecated) |
 * | `code: z.ZodIssueCode.custom` in addIssue   | `code: "custom"` (`message` still accepted) |
 * | `z.union([z.literal(1), ...])` (steps 1–4)  | optionally `z.literal([1, 2, 3, 4])`        |
 * | `z.number().int()`                          | optionally `z.int()`                        |
 *
 * Notes for the migration:
 * - `z.string().uuid()` in 3.25 accepts some non-v4 strings; `z.uuid()` in v4
 *   enforces RFC 9562 variants. Test fixtures use v4 UUIDs and will keep
 *   passing; verify any persisted ids before switching.
 * - Zod 4's `z.iso.datetime()` defaults to UTC-only; keep `{ offset: true }`
 *   so Postgres `timestamptz` values with `+00:00`/`-05:00` offsets parse.
 * - Keep `error`/`message` wording compatible with tests that assert paths.
 * - No schema shape or field-name changes are expected from the migration.
 * - Re-check the Mastra agent structured-output boundary (AMO-76) against the
 *   upgraded Zod once AMO-35 merges.
 */
import { businessProfileSchema, SCHEMA_VERSION } from "./business-profile";
import { diagnosticsSchema } from "./diagnostics";
import { roadmapSchema } from "./roadmap";
import { strategyBriefSchema, recommendationSchema, recommendationSetSchema } from "./strategy";
import { reviewSnapshotSchema, wizardDraftSchema } from "./wizard";
import { approvedProjectSnapshotSchema } from "./project";
import { strategyWorkspaceStateSchema } from "./strategy-workspace";

// Explicit re-exports (instead of `export *`) keep Node's ESM named-export
// analysis working under `tsx --test` on Node 22 (observed: `export *` chains
// resolve for the bundler but fail static named-import instantiation in tests).
export {
  SCHEMA_VERSION,
  schemaVersionSchema,
  LIMITS,
  shortTextSchema,
  mediumTextSchema,
  uuidSchema,
  isoDateTimeSchema,
  isoDateSchema,
  nonNegativeIntSchema,
  positiveIntSchema,
  serviceIdSchema,
  isPublicHttpUrl,
  publicHttpUrlSchema,
  confirmationStateSchema,
  profileFieldKeySchema,
  PROFILE_FIELD_KEYS,
  fieldConfirmationSchema,
  evidenceClassificationSchema,
  evidenceSchema,
  businessProfileSchema,
  confirmedBusinessProfileSchema,
  suggestedBusinessProfileSchema,
  MAX_STEP_JSON_BYTES,
  MAX_SUGGESTION_JSON_BYTES,
  MAX_SNAPSHOT_JSON_BYTES,
  jsonByteLength,
  addContractIssue,
} from "./business-profile";
export type {
  ConfirmationState,
  ProfileFieldKey,
  FieldConfirmation,
  EvidenceClassification,
  Evidence,
  BusinessProfile,
} from "./business-profile";

export {
  readinessLevelSchema,
  currencySchema,
  MAX_BUDGET_MINOR,
  budgetAmountSchema,
  budgetSchema,
  volumeSchema,
  readinessInputsSchema,
  diagnosticsSchema,
} from "./diagnostics";
export type { ReadinessLevel, Budget, Volume, ReadinessInputs, Diagnostics } from "./diagnostics";

export {
  impactLevelSchema,
  effortLevelSchema,
  severityLevelSchema,
  recommendationDecisionSchema,
  recommendationDraftSchema,
  recommendationSchema,
  recommendationDraftListSchema,
  recommendationListSchema,
  recommendationSetSchema,
  riskSchema,
  readinessAssessmentSchema,
  strategyBriefSchema,
} from "./strategy";
export type {
  ImpactLevel,
  EffortLevel,
  SeverityLevel,
  RecommendationDecision,
  RecommendationDraft,
  Recommendation,
  RecommendationSet,
  Risk,
  ReadinessAssessment,
  StrategyBrief,
} from "./strategy";

export {
  phaseStatusSchema,
  taskStatusSchema,
  MAX_ROADMAP_PHASES,
  MAX_TASKS_PER_PHASE,
  MAX_MILESTONES,
  MAX_SUCCESS_CRITERIA,
  taskSchema,
  phaseSchema,
  milestoneSchema,
  successCriterionSchema,
  roadmapSchema,
} from "./roadmap";
export type {
  PhaseStatus,
  TaskStatus,
  RoadmapTask,
  RoadmapPhase,
  Milestone,
  SuccessCriterion,
  Roadmap,
} from "./roadmap";

export {
  revisionSchema,
  WIZARD_STEPS,
  wizardStepSchema,
  wizardSessionStatusSchema,
  wizardAnswersSchema,
  profileSuggestionsSchema,
  diagnosticsSuggestionsSchema,
  recommendationSuggestionsSchema,
  strategySuggestionsSchema,
  wizardSuggestionsSchema,
  reviewSnapshotSchema,
  wizardDraftSchema,
  saveWizardStepInputSchema,
  prepareReviewInputSchema,
  approveWizardInputSchema,
} from "./wizard";
export type {
  WizardStep,
  WizardSessionStatus,
  WizardAnswers,
  ProfileSuggestions,
  DiagnosticsSuggestions,
  RecommendationSuggestions,
  StrategySuggestions,
  WizardSuggestions,
  ReviewSnapshot,
  WizardDraft,
  SaveWizardStepInput,
  PrepareReviewInput,
  ApproveWizardInput,
} from "./wizard";

export {
  projectStatusSchema,
  projectProgressSchema,
  computeProjectProgress,
  approvedProjectSnapshotSchema,
} from "./project";
export type { ProjectStatus, ProjectProgress, ApprovedProjectSnapshot, ProjectPhase } from "./project";

export {
  strategyWorkspaceStateSchema,
  emptyStrategyWorkspaceState,
} from "./strategy-workspace";
export type { StrategyWorkspaceState } from "./strategy-workspace";

/**
 * Convenience registry of the top-level persisted contracts, for integration
 * tests, fixture validation and the agent structured-output boundary.
 */
export const contractRegistry = {
  businessProfile: businessProfileSchema,
  diagnostics: diagnosticsSchema,
  recommendation: recommendationSchema,
  recommendationSet: recommendationSetSchema,
  strategyBrief: strategyBriefSchema,
  roadmap: roadmapSchema,
  wizardDraft: wizardDraftSchema,
  reviewSnapshot: reviewSnapshotSchema,
  approvedProject: approvedProjectSnapshotSchema,
  strategyWorkspace: strategyWorkspaceStateSchema,
} as const;

export type ContractName = keyof typeof contractRegistry;

/** Alias: the reviewed revision frozen in `reviewSnapshot` / `approvedBrief`. */
export const CONTRACT_VERSION_LABEL = `amo-contracts-v${SCHEMA_VERSION}` as const;

/** Re-exported for callers that need the literal type of a schema version. */
export type SchemaVersion = typeof SCHEMA_VERSION;
