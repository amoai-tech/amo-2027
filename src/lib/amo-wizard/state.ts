/**
 * AMO 2027 wizard — pure draft state machine.
 *
 * Mirrors the server draft/approval semantics from the shared contracts:
 * - steps are saved in order (1 -> 4) with a revision bumped once per changed
 *   save; saving a changed earlier step drops stale downstream answers and
 *   invalidates any frozen review (review -> draft);
 * - saving an unchanged earlier step is a no-op for revision/review, so
 *   navigating back through saved steps does not destroy a valid review;
 * - `prepareReview` freezes the exact current revision into `reviewSnapshot`
 *   (accepted recommendations only); it is idempotent for the same revision;
 * - an approved draft is immutable: edits must start a new plan.
 *
 * Every transition validates its input and output against the shared
 * contracts (`wizardDraftSchema` etc.), so the mock gateway and the future
 * Supabase RPC gateway can share this logic or test against it.
 */
import {
  businessProfileSchema,
  diagnosticsSchema,
  recommendationSetSchema,
  strategyBriefSchema,
  wizardDraftSchema,
  type BusinessProfile,
  type Diagnostics,
  type DiagnosticsSuggestions,
  type ProfileSuggestions,
  type RecommendationSet,
  type RecommendationSuggestions,
  type StrategyBrief,
  type StrategySuggestions,
  type WizardAnswers,
  type WizardDraft,
  type WizardStep,
  type WizardSuggestions,
} from "@/lib/contracts";
import { AmoWizardError, issuesFromZod } from "./errors";
import { buildReviewSnapshot } from "./strategy";
import { jsonEqual } from "./util";

export type StepNumber = 1 | 2 | 3 | 4;

export type StepAnswer = BusinessProfile | Diagnostics | RecommendationSet | StrategyBrief;

export type StepAnswerInput =
  | { step: 1; answers: BusinessProfile }
  | { step: 2; answers: Diagnostics }
  | { step: 3; answers: RecommendationSet }
  | { step: 4; answers: StrategyBrief };

export type StepSuggestion =
  | ProfileSuggestions
  | DiagnosticsSuggestions
  | RecommendationSuggestions
  | StrategySuggestions;

export interface StepOptions {
  now?: string;
}

export interface SaveStepOptions extends StepOptions {
  /** Optional AI suggestion channel to store alongside the accepted answer. */
  suggestions?: StepSuggestion;
}

const STEP_KEYS = { 1: "step1", 2: "step2", 3: "step3", 4: "step4" } as const;

function nowIso(options?: StepOptions): string {
  return options?.now ?? new Date().toISOString();
}

function parseDraft(draft: WizardDraft): WizardDraft {
  const parsed = wizardDraftSchema.safeParse(draft);
  if (!parsed.success) {
    throw new AmoWizardError(
      "INVALID_STATE",
      "The saved draft does not match the current contract. Start a new plan or reset the demo draft.",
      issuesFromZod(parsed.error),
    );
  }
  return parsed.data;
}

function getAnswer(answers: WizardAnswers, step: StepNumber): StepAnswer | undefined {
  switch (step) {
    case 1:
      return answers.step1;
    case 2:
      return answers.step2;
    case 3:
      return answers.step3;
    case 4:
      return answers.step4;
  }
}

function setAnswer(answers: WizardAnswers, step: StepNumber, answer: StepAnswer): void {
  switch (step) {
    case 1:
      answers.step1 = answer as BusinessProfile;
      break;
    case 2:
      answers.step2 = answer as Diagnostics;
      break;
    case 3:
      answers.step3 = answer as RecommendationSet;
      break;
    case 4:
      answers.step4 = answer as StrategyBrief;
      break;
  }
}

function setSuggestion(
  suggestions: WizardSuggestions,
  step: StepNumber,
  value: StepSuggestion,
): void {
  switch (step) {
    case 1:
      suggestions.step1 = value as ProfileSuggestions;
      break;
    case 2:
      suggestions.step2 = value as DiagnosticsSuggestions;
      break;
    case 3:
      suggestions.step3 = value as RecommendationSuggestions;
      break;
    case 4:
      suggestions.step4 = value as StrategySuggestions;
      break;
  }
}

/** Keep suggestion channels for steps <= `maxStep` only. */
function pruneSuggestions(suggestions: WizardSuggestions, maxStep: number): WizardSuggestions {
  const next: WizardSuggestions = {};
  for (let step = 1; step <= maxStep; step += 1) {
    const key = STEP_KEYS[step as StepNumber];
    const value = suggestions[key];
    if (value !== undefined) setSuggestion(next, step as StepNumber, value as StepSuggestion);
  }
  return next;
}

function parseStepAnswer(input: StepAnswerInput): StepAnswer {
  const result =
    input.step === 1
      ? businessProfileSchema.safeParse(input.answers)
      : input.step === 2
        ? diagnosticsSchema.safeParse(input.answers)
        : input.step === 3
          ? recommendationSetSchema.safeParse(input.answers)
          : strategyBriefSchema.safeParse(input.answers);
  if (!result.success) {
    throw new AmoWizardError(
      "INVALID_INPUT",
      `The step ${input.step} answers are not valid. Check the highlighted fields and try again.`,
      issuesFromZod(result.error),
    );
  }
  return result.data as StepAnswer;
}

/**
 * Create a fresh draft: `currentStep: 1`, `revision: 0`, no answers or
 * suggestions, status `draft`. A new session id is generated unless provided.
 */
export function createInitialDraft(options?: { id?: string; now?: string }): WizardDraft {
  const now = options?.now ?? new Date().toISOString();
  const id = options?.id ?? globalThis.crypto.randomUUID();
  const candidate = {
    schemaVersion: 1 as const,
    id,
    currentStep: 1 as const,
    status: "draft" as const,
    revision: 0,
    answers: {},
    suggestions: {},
    reviewedRevision: null,
    reviewSnapshot: null,
    approvedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const parsed = wizardDraftSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new AmoWizardError(
      "INVALID_STATE",
      "A new draft could not be created.",
      issuesFromZod(parsed.error),
    );
  }
  return parsed.data;
}

/**
 * Save a step answer (the client-side equivalent of `save_wizard_step`).
 *
 * - `step` may be the current step (first save or an edit) or an earlier
 *   saved step (edit); later steps cannot be skipped.
 * - A changed answer bumps the revision once, drops answers/suggestions for
 *   later steps, invalidates any frozen review (`status: "draft"`,
 *   `reviewedRevision`/`reviewSnapshot` cleared) and advances `currentStep`.
 * - An unchanged answer keeps the revision, downstream answers and a valid
 *   review intact, so stepping back through saved answers is safe.
 */
export function saveStep(
  draft: WizardDraft,
  input: StepAnswerInput,
  options?: SaveStepOptions,
): WizardDraft {
  const parsedDraft = parseDraft(draft);
  if (parsedDraft.status === "approved") {
    throw new AmoWizardError(
      "ALREADY_APPROVED",
      "This plan is already approved. Start a new plan to make changes.",
    );
  }
  if (input.step > parsedDraft.currentStep) {
    throw new AmoWizardError(
      "STEP_NOT_READY",
      `Save step ${parsedDraft.currentStep} before moving on to step ${input.step}.`,
    );
  }
  for (let earlier = 1; earlier < input.step; earlier += 1) {
    if (getAnswer(parsedDraft.answers, earlier as StepNumber) === undefined) {
      throw new AmoWizardError(
        "STEP_NOT_READY",
        `Step ${earlier} must be saved before step ${input.step}.`,
      );
    }
  }

  const parsedAnswer = parseStepAnswer(input);
  const previous = getAnswer(parsedDraft.answers, input.step);
  const changed = previous === undefined || !jsonEqual(previous, parsedAnswer);
  const now = nowIso(options);

  let nextAnswers: WizardAnswers = {};
  let nextCurrentStep: WizardStep;
  let nextRevision = parsedDraft.revision;
  let nextSuggestions: WizardSuggestions = parsedDraft.suggestions;
  let nextStatus = parsedDraft.status;
  let nextReviewedRevision = parsedDraft.reviewedRevision;
  let nextReviewSnapshot = parsedDraft.reviewSnapshot;

  if (changed) {
    // Keep only the contiguous prefix before this step, then the new answer.
    for (let earlier = 1; earlier < input.step; earlier += 1) {
      const earlierKey = STEP_KEYS[earlier as StepNumber];
      setAnswer(nextAnswers, earlier as StepNumber, parsedDraft.answers[earlierKey] as StepAnswer);
    }
    setAnswer(nextAnswers, input.step, parsedAnswer);
    nextRevision = parsedDraft.revision + 1;
    nextCurrentStep = Math.min(input.step + 1, 4) as WizardStep;
    nextStatus = "draft";
    nextReviewedRevision = null;
    nextReviewSnapshot = null;
    // Stale suggestions for dropped downstream steps cannot survive; keep
    // suggestions up to the saved step (they are bound to an older revision).
    nextSuggestions = pruneSuggestions(parsedDraft.suggestions, input.step);
  } else {
    nextAnswers = { ...parsedDraft.answers };
    setAnswer(nextAnswers, input.step, parsedAnswer);
    nextCurrentStep = Math.max(
      parsedDraft.currentStep,
      Math.min(input.step + 1, 4),
    ) as WizardStep;
  }

  if (options?.suggestions !== undefined) {
    const next = { ...nextSuggestions };
    setSuggestion(next, input.step, options.suggestions);
    nextSuggestions = next;
  }

  const candidate: WizardDraft = {
    ...parsedDraft,
    currentStep: nextCurrentStep,
    status: nextStatus,
    revision: nextRevision,
    answers: nextAnswers,
    suggestions: nextSuggestions,
    reviewedRevision: nextReviewedRevision,
    reviewSnapshot: nextReviewSnapshot,
    approvedAt: null,
    updatedAt: now,
  };

  const parsedNext = wizardDraftSchema.safeParse(candidate);
  if (!parsedNext.success) {
    throw new AmoWizardError(
      "INVALID_STATE",
      "The draft could not be saved because it would be inconsistent. Start a new plan or reset the demo draft.",
      issuesFromZod(parsedNext.error),
    );
  }
  return parsedNext.data;
}

/**
 * Freeze the current revision into a review snapshot (`prepare_review`).
 * Requires all four answers and `currentStep: 4`. Idempotent: calling it again
 * while the draft is already reviewed at the same revision returns the same
 * draft (including the original `capturedAt`), so retries/double-clicks are
 * safe. Does not bump the revision; step 4 must have been saved first.
 */
export function prepareReview(draft: WizardDraft, options?: StepOptions): WizardDraft {
  const parsedDraft = parseDraft(draft);
  if (parsedDraft.status === "approved") {
    throw new AmoWizardError(
      "ALREADY_APPROVED",
      "This plan is already approved. Open the dashboard or start a new plan.",
    );
  }
  if (parsedDraft.status === "review") return parsedDraft;

  if (parsedDraft.currentStep !== 4) {
    throw new AmoWizardError(
      "REVIEW_NOT_READY",
      "Complete all four steps before preparing the review.",
    );
  }
  const { step1, step2, step3, step4 } = parsedDraft.answers;
  if (!step1 || !step2 || !step3 || !step4) {
    throw new AmoWizardError(
      "REVIEW_NOT_READY",
      step4
        ? "Save the earlier steps before preparing the review."
        : "Save the strategy brief before preparing the review.",
    );
  }

  const now = nowIso(options);
  const snapshot = buildReviewSnapshot({
    revision: parsedDraft.revision,
    capturedAt: now,
    profile: step1,
    diagnostics: step2,
    recommendations: step3.recommendations,
    strategyBrief: step4,
  });

  const candidate: WizardDraft = {
    ...parsedDraft,
    status: "review",
    reviewedRevision: parsedDraft.revision,
    reviewSnapshot: snapshot,
    approvedAt: null,
    updatedAt: now,
  };
  const parsedNext = wizardDraftSchema.safeParse(candidate);
  if (!parsedNext.success) {
    throw new AmoWizardError(
      "INVALID_STATE",
      "The review could not be frozen because the snapshot does not match the saved answers. Re-save the strategy brief and try again.",
      issuesFromZod(parsedNext.error),
    );
  }
  return parsedNext.data;
}

/**
 * Mark a reviewed draft as approved (called by the approval boundary after
 * the project has been committed). The revision and frozen snapshot are kept;
 * `sourceRevision === reviewedRevision` stays true.
 */
export function markApproved(draft: WizardDraft, options?: StepOptions): WizardDraft {
  const parsedDraft = parseDraft(draft);
  if (parsedDraft.status === "approved") return parsedDraft;
  if (
    parsedDraft.status !== "review" ||
    parsedDraft.reviewedRevision === null ||
    parsedDraft.reviewSnapshot === null ||
    parsedDraft.currentStep !== 4
  ) {
    throw new AmoWizardError(
      "APPROVAL_NOT_READY",
      "Review the strategy brief before approving the plan.",
    );
  }
  const now = nowIso(options);
  const candidate: WizardDraft = {
    ...parsedDraft,
    status: "approved",
    approvedAt: now,
    updatedAt: now,
  };
  const parsedNext = wizardDraftSchema.safeParse(candidate);
  if (!parsedNext.success) {
    throw new AmoWizardError(
      "INVALID_STATE",
      "The approved draft could not be validated.",
      issuesFromZod(parsedNext.error),
    );
  }
  return parsedNext.data;
}

/** Which wizard screen a loaded draft should open on (1-4 data stages, 5 Launch). */
export function deriveViewStep(draft: WizardDraft): 1 | 2 | 3 | 4 | 5 {
  if (draft.status === "review" || draft.status === "approved") return 5;
  return draft.currentStep;
}

/** Whether a step (1-4) or Launch (5) is reachable from the current draft. */
export function canOpenStep(draft: WizardDraft, step: 1 | 2 | 3 | 4 | 5): boolean {
  if (draft.status === "approved") return step === 5;
  if (step === 5) return draft.status === "review";
  return step <= draft.currentStep;
}

/** Whether a data step has a saved answer (used for the stepper checkmarks). */
export function isStepSaved(draft: WizardDraft, step: StepNumber): boolean {
  return getAnswer(draft.answers, step) !== undefined;
}
