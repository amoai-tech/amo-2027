/**
 * AMO 2027 wizard — client/server action boundary (MOCK implementation).
 *
 * This is the ONLY place the UI mutates wizard/project state. The UI calls
 * these async methods; today they validate against the shared contracts and
 * persist to namespaced localStorage. When auth + RLS + the Supabase RPCs are
 * ready, replace `createMockWizardGateway()` with an RPC-backed gateway that
 * implements the same `WizardGateway` interface:
 *
 * | Gateway method | Supabase replacement (AMO-40/41)                              |
 * | -------------- | ------------------------------------------------------------- |
 * | `startDraft`   | `start_wizard()` -> owned draft                                |
 * | `saveStep`     | `save_wizard_step(session_id, step, expected_revision, answers, suggestions)` |
 * | `prepareReview`| `prepare_review(session_id, expected_revision)`                |
 * | `approve`      | `approve_wizard(session_id, expected_revision)` -> project     |
 * | `loadDraft`    | `wizard_sessions` + `wizard_answers` (owner-scoped by RLS)     |
 * | `resetDraft`   | explicit cleanup / abandon + `start_wizard()`                  |
 *
 * Ownership is server-derived: never send an owner/user id from the client
 * and never trust the mock's session id as authorization. The gateway already
 * models the RPC's revision/status checks and idempotent approval so the UI
 * error paths (`REVISION_CONFLICT`, `ALREADY_APPROVED`, retries) are exercised
 * offline. `approve` is NEVER called by rendering or by the mock suggestions;
 * only the explicit Launch confirmation calls it.
 */
import {
  approveWizardInputSchema,
  prepareReviewInputSchema,
  saveWizardStepInputSchema,
  type ApprovedProjectSnapshot,
  type ApproveWizardInput,
  type PrepareReviewInput,
  type SaveWizardStepInput,
  type WizardDraft,
} from "@/lib/contracts";
import { buildApprovedProject, simulateDemoProgress } from "./approval";
import { AmoWizardError, issuesFromZod, isAmoWizardError } from "./errors";
import {
  createInitialDraft,
  markApproved,
  prepareReview,
  saveStep,
  type StepSuggestion,
} from "./state";
import {
  clearStoredDraft,
  createMemoryStorage,
  getBrowserStorage,
  readStoredDraft,
  readStoredProject,
  writeStoredDraft,
  writeStoredProject,
  type StorageLike,
} from "./storage";

export interface WizardGateway {
  /** Load the saved draft; `null` when none exists. Throws on corrupt data. */
  loadDraft(): Promise<WizardDraft | null>;
  /** Load the saved draft or create+persist a fresh one (idempotent). */
  startDraft(): Promise<WizardDraft>;
  /** Save one step answer with optimistic revision check. */
  saveStep(input: SaveWizardStepInput): Promise<WizardDraft>;
  /** Freeze the reviewed revision (idempotent at the same revision). */
  prepareReview(input: PrepareReviewInput): Promise<WizardDraft>;
  /** Explicit approval: commits the project, marks the draft approved. */
  approve(input: ApproveWizardInput): Promise<ApprovedProjectSnapshot>;
  /** Abandon the current draft and start a fresh one (does not touch the project). */
  resetDraft(): Promise<WizardDraft>;
}

export interface MockWizardGatewayOptions {
  /** Storage override (tests). Defaults to browser localStorage per call. */
  storage?: StorageLike;
  /** Clock override (tests). Defaults to `new Date().toISOString()`. */
  now?: () => string;
  /** Id factory override (tests). Defaults to `crypto.randomUUID()`. */
  createId?: () => string;
  /**
   * Apply deterministic demo progress on commit (first task done, last task
   * canceled). Default `true`; the real RPC never does this.
   */
  simulateProgress?: boolean;
}

function defaultCreateId(): string {
  return globalThis.crypto.randomUUID();
}

function invalidInput(error: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }> }): AmoWizardError {
  // The RPC-shaped input schema nests step answers under `answers`/`suggestions`;
  // strip that envelope so callers see contract field paths (`company.website`).
  return new AmoWizardError(
    "INVALID_INPUT",
    "The form data is not valid. Check the highlighted fields and try again.",
    issuesFromZod(error).map((issue) => ({
      ...issue,
      path: issue.path.replace(/^(answers|suggestions)\./, ""),
    })),
  );
}

/**
 * Create the mock gateway. All methods are async to match the shape of a
 * server action / RPC call and to keep the UI's loading states honest.
 */
export function createMockWizardGateway(options: MockWizardGatewayOptions = {}): WizardGateway {
  const now = options.now ?? (() => new Date().toISOString());
  const createId = options.createId ?? defaultCreateId;
  const simulateProgress = options.simulateProgress ?? true;

  const requireStorage = (): StorageLike => {
    const storage = options.storage ?? getBrowserStorage();
    if (!storage) {
      throw new AmoWizardError(
        "STORAGE_UNAVAILABLE",
        "This browser blocked local storage, so the demo draft cannot be saved. Enable site data and try again.",
      );
    }
    return storage;
  };

  const readDraftOrThrow = (storage: StorageLike): WizardDraft | null => {
    const result = readStoredDraft(storage);
    if (result.status === "corrupt") {
      throw new AmoWizardError("CORRUPT_STATE", result.reason);
    }
    return result.status === "ok" ? result.draft : null;
  };

  const loadDraft: WizardGateway["loadDraft"] = async () => {
    const storage = requireStorage();
    return readDraftOrThrow(storage);
  };

  const startDraft: WizardGateway["startDraft"] = async () => {
    const storage = requireStorage();
    const existing = readDraftOrThrow(storage);
    if (existing) return existing;
    const fresh = createInitialDraft({ id: createId(), now: now() });
    writeStoredDraft(storage, fresh, now());
    return fresh;
  };

  const resetDraft: WizardGateway["resetDraft"] = async () => {
    const storage = requireStorage();
    clearStoredDraft(storage);
    const fresh = createInitialDraft({ id: createId(), now: now() });
    writeStoredDraft(storage, fresh, now());
    return fresh;
  };

  const saveStepMethod: WizardGateway["saveStep"] = async (input) => {
    const parsedInput = saveWizardStepInputSchema.safeParse(input);
    if (!parsedInput.success) throw invalidInput(parsedInput.error);
    const request = parsedInput.data;
    const storage = requireStorage();
    const draft = readDraftOrThrow(storage);
    if (!draft) {
      throw new AmoWizardError(
        "NOT_FOUND",
        "No saved draft was found in this browser. Reload the wizard to start a new draft.",
      );
    }
    if (draft.id !== request.sessionId) {
      throw new AmoWizardError(
        "SESSION_MISMATCH",
        "This draft was replaced by another session. Reload the wizard to continue with the latest draft.",
      );
    }
    if (draft.revision !== request.expectedRevision) {
      throw new AmoWizardError(
        "REVISION_CONFLICT",
        "Your draft changed since this form loaded. We reloaded the latest saved version — check it and try again.",
      );
    }

    const stepOptions = {
      now: now(),
      ...(request.suggestions === undefined
        ? {}
        : { suggestions: request.suggestions as StepSuggestion }),
    };
    let next: WizardDraft;
    switch (request.step) {
      case 1:
        next = saveStep(draft, { step: 1, answers: request.answers }, stepOptions);
        break;
      case 2:
        next = saveStep(draft, { step: 2, answers: request.answers }, stepOptions);
        break;
      case 3:
        next = saveStep(draft, { step: 3, answers: request.answers }, stepOptions);
        break;
      case 4:
        next = saveStep(draft, { step: 4, answers: request.answers }, stepOptions);
        break;
    }
    writeStoredDraft(storage, next, now());
    return next;
  };

  const prepareReviewMethod: WizardGateway["prepareReview"] = async (input) => {
    const parsedInput = prepareReviewInputSchema.safeParse(input);
    if (!parsedInput.success) throw invalidInput(parsedInput.error);
    const request = parsedInput.data;
    const storage = requireStorage();
    const draft = readDraftOrThrow(storage);
    if (!draft) {
      throw new AmoWizardError(
        "NOT_FOUND",
        "No saved draft was found in this browser. Reload the wizard to start a new draft.",
      );
    }
    if (draft.id !== request.sessionId) {
      throw new AmoWizardError(
        "SESSION_MISMATCH",
        "This draft was replaced by another session. Reload the wizard to continue with the latest draft.",
      );
    }
    if (draft.status === "approved") {
      throw new AmoWizardError(
        "ALREADY_APPROVED",
        "This plan is already approved. Open the dashboard or start a new plan.",
      );
    }
    if (draft.revision !== request.expectedRevision) {
      throw new AmoWizardError(
        "REVISION_CONFLICT",
        "Your plan changed since this review was prepared. Reload the draft and review the latest version.",
      );
    }
    const next = prepareReview(draft, { now: now() });
    writeStoredDraft(storage, next, now());
    return next;
  };

  const approveMethod: WizardGateway["approve"] = async (input) => {
    const parsedInput = approveWizardInputSchema.safeParse(input);
    if (!parsedInput.success) throw invalidInput(parsedInput.error);
    const request = parsedInput.data;
    const storage = requireStorage();
    const draft = readDraftOrThrow(storage);
    if (!draft) {
      throw new AmoWizardError(
        "NOT_FOUND",
        "No saved draft was found in this browser. Reload the wizard to start a new draft.",
      );
    }
    if (draft.id !== request.sessionId) {
      throw new AmoWizardError(
        "SESSION_MISMATCH",
        "This draft was replaced by another session. Reload the wizard to continue with the latest draft.",
      );
    }

    const projectRead = readStoredProject(storage);
    if (projectRead.status === "corrupt") {
      throw new AmoWizardError(
        "CORRUPT_STATE",
        "The saved demo project is unreadable. Reset the demo data, then approve the plan again.",
      );
    }
    const existing = projectRead.status === "ok" ? projectRead.project : null;

    // Idempotent retry: the project for this session + revision already exists.
    if (
      draft.status === "approved" &&
      existing &&
      existing.sourceSessionId === draft.id &&
      existing.sourceRevision === request.expectedRevision
    ) {
      return existing;
    }
    if (draft.status === "approved") {
      throw new AmoWizardError(
        "ALREADY_APPROVED",
        "This plan is already approved. Open the dashboard or start a new plan.",
      );
    }
    if (
      draft.status !== "review" ||
      draft.reviewedRevision === null ||
      draft.reviewSnapshot === null ||
      draft.currentStep !== 4
    ) {
      throw new AmoWizardError(
        "APPROVAL_NOT_READY",
        "Review the strategy brief before approving the plan.",
      );
    }
    if (draft.revision !== request.expectedRevision || draft.reviewedRevision !== request.expectedRevision) {
      throw new AmoWizardError(
        "REVISION_CONFLICT",
        "Your plan changed since you reviewed it. Reload the draft and review the latest version before approving.",
      );
    }

    // Recovery: a previous attempt committed the project but did not finish
    // marking the draft (e.g. a storage write failed after the RPC succeeded).
    if (
      existing &&
      existing.sourceSessionId === draft.id &&
      existing.sourceRevision === request.expectedRevision
    ) {
      const recovered = markApproved(draft, { now: now() });
      writeStoredDraft(storage, recovered, now());
      return existing;
    }

    const approvedAt = now();
    const snapshot = draft.reviewSnapshot;
    const built = buildApprovedProject(snapshot, {
      id: createId(),
      sourceSessionId: draft.id,
      approvedAt,
      newId: createId,
    });
    const committed = simulateProgress ? simulateDemoProgress(built) : built;
    const approvedDraft = markApproved(draft, { now: approvedAt });

    // Validate everything before writing (both writes validate against the
    // contracts first), then persist project + draft. The real RPC does this
    // atomically; the mock writes the project first and is retry-safe above.
    writeStoredProject(storage, committed, approvedAt);
    writeStoredDraft(storage, approvedDraft, approvedAt);
    return committed;
  };

  return {
    loadDraft,
    startDraft,
    saveStep: saveStepMethod,
    prepareReview: prepareReviewMethod,
    approve: approveMethod,
    resetDraft,
  };
}

let defaultGateway: WizardGateway | null = null;

/**
 * Process-wide mock gateway used by the wizard UI. Replace this factory (or
 * inject a different `WizardGateway` into the controller) with the RPC-backed
 * implementation when the backend is ready.
 */
export function getWizardGateway(): WizardGateway {
  defaultGateway ??= createMockWizardGateway();
  return defaultGateway;
}

/** Error helper for the UI: any throwable -> user-safe message. */
export function toUserMessage(error: unknown): string {
  if (isAmoWizardError(error)) return error.message;
  if (error instanceof Error && error.message.trim() !== "") return error.message;
  return "Something went wrong. Please try again.";
}
