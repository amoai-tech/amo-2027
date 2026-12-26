/**
 * AMO 2027 shared contracts — wizard draft, review snapshot and approval inputs.
 *
 * Mirrors the five-table draft/approval semantics:
 * - `wizard_sessions`: current_step 1–4, status draft -> review -> approved
 *   (review -> draft on edits; abandoned before approval), revision starting
 *   at 0, schema_version, approved_at, review_snapshot, reviewed_revision.
 * - `wizard_answers`: one `answers` object and one `suggestions` object per
 *   step (unique session_id + step). Suggestions are a separate channel: AI
 *   proposals never become accepted answers until the client moves/confirms
 *   them, and nothing in `suggestions` enters the review snapshot or project.
 *
 * Invariants enforced by `wizardDraftSchema`:
 * - Answers form a contiguous prefix up to `currentStep` (you cannot hold a
 *   step-3 answer while still on step 1, and step N requires steps < N).
 * - Suggestions are only for steps <= `currentStep` and bound to an
 *   `inputRevision` no newer than the draft revision (late AI responses are
 *   discarded by the caller when `inputRevision < revision`).
 * - `review` / `approved` require currentStep 4, all four answers,
 *   `reviewedRevision === revision`, and a `reviewSnapshot` at that revision
 *   that exactly matches the saved answers (accepted recommendations only).
 * - `draft` / `abandoned` carry no review or approval fields; `approvedAt` is
 *   set if and only if status is `approved`.
 * - No owner/auth fields: ownership is server-derived (see business-profile.ts).
 *
 * Zod note (AMO-74): uses Zod 3-compatible APIs; see migration table in
 * `index.ts` for the post-AMO-35 Zod 4 cleanup.
 */
import { z } from "zod";
import {
  addContractIssue,
  businessProfileSchema,
  confirmedBusinessProfileSchema,
  isoDateTimeSchema,
  jsonByteLength,
  MAX_SNAPSHOT_JSON_BYTES,
  MAX_STEP_JSON_BYTES,
  MAX_SUGGESTION_JSON_BYTES,
  schemaVersionSchema,
  suggestedBusinessProfileSchema,
  uuidSchema,
} from "./business-profile";
import { diagnosticsSchema } from "./diagnostics";
import {
  recommendationDraftListSchema,
  recommendationListSchema,
  recommendationSetSchema,
  strategyBriefSchema,
} from "./strategy";

/** Revision counter starts at 0 and is bumped once per save/review. */
export const revisionSchema = z.number().int().min(0).max(1_000_000);

/** Wizard steps are 1–4 (four data stages); Launch is a read-only step 5. */
export const WIZARD_STEPS = [1, 2, 3, 4] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];
export const wizardStepSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);

/** Session states match DB `wizard_sessions.status`. */
export const wizardSessionStatusSchema = z.enum(["draft", "review", "approved", "abandoned"]);
export type WizardSessionStatus = z.infer<typeof wizardSessionStatusSchema>;

// ---------------------------------------------------------------------------
// Step answers
// ---------------------------------------------------------------------------

const STEP_KEYS = ["step1", "step2", "step3", "step4"] as const;

const answersObjectSchema = z
  .object({
    step1: businessProfileSchema.optional(),
    step2: diagnosticsSchema.optional(),
    step3: recommendationSetSchema.optional(),
    step4: strategyBriefSchema.optional(),
  })
  .strict();

/**
 * Step answers keyed by step. Each present answer must validate against the
 * full step schema; absent steps are not yet saved. Draft ordering rules are
 * enforced on the full draft below.
 */
export const wizardAnswersSchema = answersObjectSchema.superRefine((answers, ctx) => {
  STEP_KEYS.forEach((key, index) => {
    const answer = answers[key];
    if (answer !== undefined && jsonByteLength(answer) > MAX_STEP_JSON_BYTES) {
      addContractIssue(
        ctx,
        [key],
        `Step ${index + 1} answer exceeds ${MAX_STEP_JSON_BYTES} bytes`,
      );
    }
  });
});
export type WizardAnswers = z.infer<typeof wizardAnswersSchema>;

// ---------------------------------------------------------------------------
// Step suggestions (separate from accepted answers)
// ---------------------------------------------------------------------------

const suggestionEnvelopeFields = {
  schemaVersion: schemaVersionSchema,
  inputRevision: revisionSchema,
  generatedAt: isoDateTimeSchema,
};

/** Step 1 suggestion: an AI-proposed profile that cannot mark fields confirmed. */
export const profileSuggestionsSchema = z
  .object({
    ...suggestionEnvelopeFields,
    profile: suggestedBusinessProfileSchema,
  })
  .strict();
export type ProfileSuggestions = z.infer<typeof profileSuggestionsSchema>;

/** Step 2 suggestion: AI-proposed diagnostics answers (unknowns stay explicit). */
export const diagnosticsSuggestionsSchema = z
  .object({
    ...suggestionEnvelopeFields,
    diagnostics: diagnosticsSchema,
  })
  .strict();
export type DiagnosticsSuggestions = z.infer<typeof diagnosticsSuggestionsSchema>;

/** Step 3 suggestion: proposed, undecided recommendations. */
export const recommendationSuggestionsSchema = z
  .object({
    ...suggestionEnvelopeFields,
    recommendations: recommendationDraftListSchema,
  })
  .strict();
export type RecommendationSuggestions = z.infer<typeof recommendationSuggestionsSchema>;

/** Step 4 suggestion: a proposed strategy brief/roadmap preview for review. */
export const strategySuggestionsSchema = z
  .object({
    ...suggestionEnvelopeFields,
    strategyBrief: strategyBriefSchema,
  })
  .strict();
export type StrategySuggestions = z.infer<typeof strategySuggestionsSchema>;

const suggestionsObjectSchema = z
  .object({
    step1: profileSuggestionsSchema.optional(),
    step2: diagnosticsSuggestionsSchema.optional(),
    step3: recommendationSuggestionsSchema.optional(),
    step4: strategySuggestionsSchema.optional(),
  })
  .strict();

/** Per-step suggestions, kept separate from accepted `answers`. */
export const wizardSuggestionsSchema = suggestionsObjectSchema.superRefine((suggestions, ctx) => {
  STEP_KEYS.forEach((key, index) => {
    const suggestion = suggestions[key];
    if (suggestion !== undefined && jsonByteLength(suggestion) > MAX_SUGGESTION_JSON_BYTES) {
      addContractIssue(
        ctx,
        [key],
        `Step ${index + 1} suggestions exceed ${MAX_SUGGESTION_JSON_BYTES} bytes`,
      );
    }
  });
});
export type WizardSuggestions = z.infer<typeof wizardSuggestionsSchema>;

// ---------------------------------------------------------------------------
// Review snapshot
// ---------------------------------------------------------------------------

const reviewSnapshotObjectSchema = z
  .object({
    schemaVersion: schemaVersionSchema,
    revision: revisionSchema,
    capturedAt: isoDateTimeSchema,
    profile: confirmedBusinessProfileSchema,
    diagnostics: diagnosticsSchema,
    recommendations: recommendationListSchema,
    strategyBrief: strategyBriefSchema,
  })
  .strict();

/**
 * Frozen proposal reviewed at step 4 and copied into `projects.approved_brief`
 * on approval. Contains accepted recommendations only (never rejected or
 * pending suggestions); `selectedServiceIds` must equal the accepted service
 * ids and the roadmap may only reference those services.
 */
export const reviewSnapshotSchema = reviewSnapshotObjectSchema.superRefine((snapshot, ctx) => {
  if (snapshot.recommendations.length === 0) {
    addContractIssue(ctx, ["recommendations"], "A review snapshot requires at least one accepted recommendation");
  }

  const acceptedIds: string[] = [];
  snapshot.recommendations.forEach((recommendation, index) => {
    if (recommendation.decision !== "accepted") {
      addContractIssue(
        ctx,
        ["recommendations", index, "decision"],
        "A review snapshot may contain accepted recommendations only; rejected recommendations cannot enter the approved plan",
      );
    } else {
      acceptedIds.push(recommendation.serviceId);
    }
  });

  const selectedIds = snapshot.strategyBrief.selectedServiceIds;
  const selectedSet = new Set(selectedIds);
  const acceptedSet = new Set(acceptedIds);

  selectedIds.forEach((serviceId, index) => {
    if (!acceptedSet.has(serviceId)) {
      addContractIssue(
        ctx,
        ["strategyBrief", "selectedServiceIds", index],
        `Service "${serviceId}" in selectedServiceIds is not an accepted recommendation`,
      );
    }
  });
  acceptedIds.forEach((serviceId) => {
    if (!selectedSet.has(serviceId)) {
      addContractIssue(
        ctx,
        ["strategyBrief", "selectedServiceIds"],
        `Accepted service "${serviceId}" is missing from selectedServiceIds`,
      );
    }
  });

  if (jsonByteLength(snapshot) > MAX_SNAPSHOT_JSON_BYTES) {
    addContractIssue(ctx, [], `Review snapshot exceeds ${MAX_SNAPSHOT_JSON_BYTES} bytes`);
  }
});
export type ReviewSnapshot = z.infer<typeof reviewSnapshotSchema>;

// ---------------------------------------------------------------------------
// Wizard draft
// ---------------------------------------------------------------------------

const wizardDraftObjectSchema = z
  .object({
    schemaVersion: schemaVersionSchema,
    id: uuidSchema,
    currentStep: wizardStepSchema,
    status: wizardSessionStatusSchema,
    revision: revisionSchema,
    answers: wizardAnswersSchema,
    suggestions: wizardSuggestionsSchema,
    reviewedRevision: revisionSchema.nullable(),
    reviewSnapshot: reviewSnapshotSchema.nullable(),
    approvedAt: isoDateTimeSchema.nullable(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

function jsonEqual(a: unknown, b: unknown): boolean {
  // Both sides are Zod-parsed outputs with deterministic key order, so a
  // serialized comparison is sufficient for the frozen-snapshot equality checks.
  return JSON.stringify(a) === JSON.stringify(b);
}

type WizardDraftValue = z.infer<typeof wizardDraftObjectSchema>;

function validateFutureAnswers(draft: WizardDraftValue, ctx: z.RefinementCtx): void {
  STEP_KEYS.forEach((key, index) => {
    const step = index + 1;
    if (draft.answers[key] !== undefined && step > draft.currentStep) {
      addContractIssue(ctx, ["answers", key], `Step ${step} answers are not allowed while currentStep is ${draft.currentStep}`);
    }
  });
}

function validateAnswerContiguity(draft: WizardDraftValue, ctx: z.RefinementCtx): void {
  for (let step = 2; step <= 4; step += 1) {
    const key = STEP_KEYS[step - 1];
    if (draft.answers[key] === undefined) continue;
    for (let earlier = 1; earlier < step; earlier += 1) {
      if (draft.answers[STEP_KEYS[earlier - 1]] === undefined) {
        addContractIssue(ctx, ["answers", key], `Step ${earlier} answers are required before step ${step} answers`);
      }
    }
  }
}

function validateRequiredPreviousAnswers(draft: WizardDraftValue, ctx: z.RefinementCtx): void {
  for (let step = 2; step <= draft.currentStep; step += 1) {
    const previousKey = STEP_KEYS[step - 2];
    if (draft.answers[previousKey] === undefined) {
      addContractIssue(ctx, ["answers", previousKey], `Step ${step - 1} answers are required before advancing to step ${step}`);
    }
  }
}

function validateDraftAnswerSteps(draft: WizardDraftValue, ctx: z.RefinementCtx): void {
  validateFutureAnswers(draft, ctx);
  validateAnswerContiguity(draft, ctx);
  validateRequiredPreviousAnswers(draft, ctx);
}

function validateSuggestionForStep(
  draft: WizardDraftValue,
  key: (typeof STEP_KEYS)[number],
  step: number,
  ctx: z.RefinementCtx,
): void {
  const suggestion = draft.suggestions[key];
  if (suggestion === undefined) return;
  if (step > draft.currentStep) {
    addContractIssue(ctx, ["suggestions", key], `Step ${step} suggestions are not allowed while currentStep is ${draft.currentStep}`);
  }
  if (suggestion.inputRevision > draft.revision) {
    addContractIssue(
      ctx,
      ["suggestions", key, "inputRevision"],
      `Suggestion inputRevision ${suggestion.inputRevision} cannot be newer than draft revision ${draft.revision}`,
    );
  }
}

function validateDraftSuggestions(draft: WizardDraftValue, ctx: z.RefinementCtx): void {
  STEP_KEYS.forEach((key, index) => validateSuggestionForStep(draft, key, index + 1, ctx));
}

function validateReviewFieldPair(draft: WizardDraftValue, ctx: z.RefinementCtx): void {
  if ((draft.reviewedRevision === null) !== (draft.reviewSnapshot === null)) {
    addContractIssue(ctx, ["reviewedRevision"], "reviewedRevision and reviewSnapshot must be set together");
  }
}

function validateDraftStatus(draft: WizardDraftValue, ctx: z.RefinementCtx): void {
  if (draft.reviewedRevision !== null) {
    addContractIssue(ctx, ["reviewedRevision"], "A draft must not carry reviewedRevision; edits invalidate review (review -> draft)");
  }
  if (draft.reviewSnapshot !== null) {
    addContractIssue(ctx, ["reviewSnapshot"], "A draft must not carry a reviewSnapshot; edits invalidate review (review -> draft)");
  }
  if (draft.approvedAt !== null) {
    addContractIssue(ctx, ["approvedAt"], "approvedAt is only allowed when status is approved");
  }
}

function validateAbandonedStatus(draft: WizardDraftValue, ctx: z.RefinementCtx): void {
  if (draft.reviewedRevision !== null) {
    addContractIssue(ctx, ["reviewedRevision"], "An abandoned session must not carry reviewedRevision");
  }
  if (draft.reviewSnapshot !== null) {
    addContractIssue(ctx, ["reviewSnapshot"], "An abandoned session must not carry a reviewSnapshot");
  }
  if (draft.approvedAt !== null) {
    addContractIssue(ctx, ["approvedAt"], "An abandoned session cannot have approvedAt");
  }
}

/** Handles the draft/abandoned short-circuit states; returns true when handled. */
function validateNonReviewStatus(draft: WizardDraftValue, ctx: z.RefinementCtx): boolean {
  if (draft.status === "draft") {
    validateDraftStatus(draft, ctx);
    return true;
  }
  if (draft.status === "abandoned") {
    validateAbandonedStatus(draft, ctx);
    return true;
  }
  return false;
}

function validateReviewState(draft: WizardDraftValue, ctx: z.RefinementCtx): void {
  if (draft.currentStep !== 4) {
    addContractIssue(ctx, ["currentStep"], "Review and approval require currentStep to be 4");
  }
  STEP_KEYS.forEach((key) => {
    if (draft.answers[key] === undefined) {
      addContractIssue(ctx, ["answers", key], "Review and approval require answers for all four steps");
    }
  });
  if (draft.reviewedRevision === null) {
    addContractIssue(ctx, ["reviewedRevision"], "Review and approval require reviewedRevision");
  } else if (draft.reviewedRevision !== draft.revision) {
    addContractIssue(ctx, ["reviewedRevision"], "reviewedRevision must equal the current revision at review/approval time");
  }
  if (draft.reviewSnapshot === null) {
    addContractIssue(ctx, ["reviewSnapshot"], "Review and approval require reviewSnapshot");
  } else if (draft.reviewedRevision !== null && draft.reviewSnapshot.revision !== draft.reviewedRevision) {
    addContractIssue(ctx, ["reviewSnapshot", "revision"], "reviewSnapshot.revision must equal reviewedRevision");
  }
}

function validateSnapshotRecommendations(draft: WizardDraftValue, ctx: z.RefinementCtx): void {
  const snapshot = draft.reviewSnapshot;
  const step3 = draft.answers.step3;
  if (snapshot === null || step3 === undefined) return;
  const accepted = step3.recommendations.filter((recommendation) => recommendation.decision === "accepted");
  if (!jsonEqual(snapshot.recommendations, accepted)) {
    addContractIssue(
      ctx,
      ["reviewSnapshot", "recommendations"],
      "reviewSnapshot.recommendations must equal the accepted recommendations from step 3",
    );
  }
}

function validateSnapshotAgainstAnswers(draft: WizardDraftValue, ctx: z.RefinementCtx): void {
  const snapshot = draft.reviewSnapshot;
  if (snapshot === null) return;
  const { answers } = draft;
  if (answers.step1 !== undefined && !jsonEqual(snapshot.profile, answers.step1)) {
    addContractIssue(ctx, ["reviewSnapshot", "profile"], "reviewSnapshot.profile must match the saved step 1 answer");
  }
  if (answers.step2 !== undefined && !jsonEqual(snapshot.diagnostics, answers.step2)) {
    addContractIssue(ctx, ["reviewSnapshot", "diagnostics"], "reviewSnapshot.diagnostics must match the saved step 2 answer");
  }
  validateSnapshotRecommendations(draft, ctx);
  if (answers.step4 !== undefined && !jsonEqual(snapshot.strategyBrief, answers.step4)) {
    addContractIssue(ctx, ["reviewSnapshot", "strategyBrief"], "reviewSnapshot.strategyBrief must match the saved step 4 answer");
  }
}

function validateApprovalState(draft: WizardDraftValue, ctx: z.RefinementCtx): void {
  if (draft.status === "approved") {
    if (draft.approvedAt === null) {
      addContractIssue(ctx, ["approvedAt"], "An approved session requires approvedAt");
    }
  } else if (draft.approvedAt !== null) {
    addContractIssue(ctx, ["approvedAt"], "approvedAt is only allowed when status is approved");
  }
}

function validateWizardDraft(draft: WizardDraftValue, ctx: z.RefinementCtx): void {
  validateDraftAnswerSteps(draft, ctx);
  validateDraftSuggestions(draft, ctx);
  validateReviewFieldPair(draft, ctx);
  if (validateNonReviewStatus(draft, ctx)) return;
  validateReviewState(draft, ctx);
  validateSnapshotAgainstAnswers(draft, ctx);
  validateApprovalState(draft, ctx);
}

/**
 * Wizard draft/session read model. `answers` and `suggestions` are separate
 * channels; `reviewSnapshot` freezes the exact reviewed revision.
 */
export const wizardDraftSchema = wizardDraftObjectSchema.superRefine(validateWizardDraft);
export type WizardDraft = z.infer<typeof wizardDraftSchema>;


// ---------------------------------------------------------------------------
// RPC input contracts (AMO-40 / AMO-41 handoff)
// ---------------------------------------------------------------------------

/**
 * `save_wizard_step(session_id, step, expected_revision, answers, p_suggestions)`.
 * The step discriminates the answer/suggestion shape, so e.g. a diagnostics
 * payload cannot be saved as step 1. `sessionId` is the draft id, not an owner.
 */
export const saveWizardStepInputSchema = z
  .discriminatedUnion("step", [
    z
      .object({
        step: z.literal(1),
        sessionId: uuidSchema,
        expectedRevision: revisionSchema,
        answers: businessProfileSchema,
        suggestions: profileSuggestionsSchema.optional(),
      })
      .strict(),
    z
      .object({
        step: z.literal(2),
        sessionId: uuidSchema,
        expectedRevision: revisionSchema,
        answers: diagnosticsSchema,
        suggestions: diagnosticsSuggestionsSchema.optional(),
      })
      .strict(),
    z
      .object({
        step: z.literal(3),
        sessionId: uuidSchema,
        expectedRevision: revisionSchema,
        answers: recommendationSetSchema,
        suggestions: recommendationSuggestionsSchema.optional(),
      })
      .strict(),
    z
      .object({
        step: z.literal(4),
        sessionId: uuidSchema,
        expectedRevision: revisionSchema,
        answers: strategyBriefSchema,
        suggestions: strategySuggestionsSchema.optional(),
      })
      .strict(),
  ])
  .superRefine((input, ctx) => {
    if (jsonByteLength(input.answers) > MAX_STEP_JSON_BYTES) {
      addContractIssue(ctx, ["answers"], `Step ${input.step} answer exceeds ${MAX_STEP_JSON_BYTES} bytes`);
    }
    if (input.suggestions !== undefined && jsonByteLength(input.suggestions) > MAX_SUGGESTION_JSON_BYTES) {
      addContractIssue(ctx, ["suggestions"], `Step ${input.step} suggestions exceed ${MAX_SUGGESTION_JSON_BYTES} bytes`);
    }
  });
export type SaveWizardStepInput = z.infer<typeof saveWizardStepInputSchema>;

const sessionRevisionInputSchema = z
  .object({
    sessionId: uuidSchema,
    expectedRevision: revisionSchema,
  })
  .strict();

/** `prepare_review(session_id, expected_revision)` input. */
export const prepareReviewInputSchema = sessionRevisionInputSchema;
export type PrepareReviewInput = z.infer<typeof prepareReviewInputSchema>;

/** `approve_wizard(session_id, expected_revision)` input (explicit confirm action only). */
export const approveWizardInputSchema = sessionRevisionInputSchema;
export type ApproveWizardInput = z.infer<typeof approveWizardInputSchema>;
