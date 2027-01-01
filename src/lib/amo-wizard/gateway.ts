/**
 * AMO 2027 wizard — client/server action boundary.
 *
 * This is the ONLY place the UI mutates wizard/project state. The UI calls
 * these async methods; the default gateway calls the owner-scoped Supabase
 * RPCs. The localStorage mock remains for offline tests and implements the
 * same `WizardGateway` interface:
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
 *
 * MOCK SCOPING: the mock persists under keys scoped to the signed-in user id
 * passed in by the protected page (`userId` from `requireUser`). That keeps
 * two accounts sharing one browser from seeing or editing each other's draft
 * or committed project. It is not an authorization boundary — the real RPCs
 * derive ownership from verified Supabase claims and RLS.
 */
import {
  approveWizardInputSchema,
  prepareReviewInputSchema,
  saveWizardStepInputSchema,
  type ApprovedProjectSnapshot,
  type ApproveWizardInput,
  type PrepareReviewInput,
  type SaveWizardStepInput,
  type StrategyWorkspaceState,
  type WizardDraft,
} from "@/lib/contracts";
import { createSupabaseWizardGateway } from "./supabase-gateway";
import { buildApprovedProject, simulateDemoProgress } from "./approval";
import { AmoWizardError, issuesFromZod } from "./errors";
import {
  createInitialDraft,
  markApproved,
  prepareReview,
  saveStep,
  type SaveStepOptions,
  type StepAnswerInput,
  type StepSuggestion,
} from "./state";
import {
  clearStoredDraft,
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
  /** Read the signed-in user's durable AI strategy workspace (when available). */
  loadAiWorkspace?(): Promise<StrategyWorkspaceState | null>;
  /** Sync one confirmed wizard step into that workspace with revision checks. */
  syncAiWorkspaceStep?(input: StepAnswerInput): Promise<StrategyWorkspaceState | null>;
}

export interface MockWizardGatewayOptions {
  /** Verified signed-in user id (from `requireUser`); scopes the mock storage keys. */
  userId: string;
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

function invalidInput(error: {
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>;
}): AmoWizardError {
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

function notFoundError(): AmoWizardError {
  return new AmoWizardError(
    "NOT_FOUND",
    "No saved draft was found in this browser. Reload the wizard to start a new draft.",
  );
}

function sessionMismatchError(): AmoWizardError {
  return new AmoWizardError(
    "SESSION_MISMATCH",
    "This draft was replaced by another session. Reload the wizard to continue with the latest draft.",
  );
}

function alreadyApprovedError(): AmoWizardError {
  return new AmoWizardError(
    "ALREADY_APPROVED",
    "This plan is already approved. Open the dashboard or start a new plan.",
  );
}

function draftChangedError(): AmoWizardError {
  return new AmoWizardError(
    "REVISION_CONFLICT",
    "Your draft changed since this form loaded. We reloaded the latest saved version — check it and try again.",
  );
}

function reviewChangedError(): AmoWizardError {
  return new AmoWizardError(
    "REVISION_CONFLICT",
    "Your plan changed since this review was prepared. Reload the draft and review the latest version.",
  );
}

function approvalChangedError(): AmoWizardError {
  return new AmoWizardError(
    "REVISION_CONFLICT",
    "Your plan changed since you reviewed it. Reload the draft and review the latest version before approving.",
  );
}

/**
 * Mock gateway backed by namespaced localStorage. Methods mirror the future
 * RPC calls: revision/session checks, frozen-review approval and idempotent
 * retries. They are async to match the shape of a server action / RPC call.
 */
class MockWizardGateway implements WizardGateway {
  private readonly userId: string;
  private readonly storageOption?: StorageLike;
  private readonly now: () => string;
  private readonly createId: () => string;
  private readonly simulateProgress: boolean;

  constructor(options: MockWizardGatewayOptions) {
    this.userId = options.userId;
    this.storageOption = options.storage;
    this.now = options.now ?? (() => new Date().toISOString());
    this.createId = options.createId ?? defaultCreateId;
    this.simulateProgress = options.simulateProgress ?? true;
  }

  private requireStorage(): StorageLike {
    const storage = this.storageOption ?? getBrowserStorage();
    if (!storage) {
      throw new AmoWizardError(
        "STORAGE_UNAVAILABLE",
        "This browser blocked local storage, so the demo draft cannot be saved. Enable site data and try again.",
      );
    }
    return storage;
  }

  private readDraftOrThrow(storage: StorageLike): WizardDraft | null {
    const result = readStoredDraft(storage, this.userId);
    if (result.status === "corrupt") throw new AmoWizardError("CORRUPT_STATE", result.reason);
    return result.status === "ok" ? result.draft : null;
  }

  private readProjectOrThrow(storage: StorageLike): ApprovedProjectSnapshot | null {
    const result = readStoredProject(storage, this.userId);
    if (result.status === "corrupt") {
      throw new AmoWizardError(
        "CORRUPT_STATE",
        "The saved demo project is unreadable. Reset the demo data, then approve the plan again.",
      );
    }
    return result.status === "ok" ? result.project : null;
  }

  private requireDraft(storage: StorageLike, sessionId: string): WizardDraft {
    const draft = this.readDraftOrThrow(storage);
    if (!draft) throw notFoundError();
    if (draft.id !== sessionId) throw sessionMismatchError();
    return draft;
  }

  private applySaveStep(
    draft: WizardDraft,
    request: SaveWizardStepInput,
    options: SaveStepOptions,
  ): WizardDraft {
    switch (request.step) {
      case 1:
        return saveStep(draft, { step: 1, answers: request.answers }, options);
      case 2:
        return saveStep(draft, { step: 2, answers: request.answers }, options);
      case 3:
        return saveStep(draft, { step: 3, answers: request.answers }, options);
      case 4:
        return saveStep(draft, { step: 4, answers: request.answers }, options);
    }
  }

  private matchesExisting(
    project: ApprovedProjectSnapshot,
    draft: WizardDraft,
    expectedRevision: number,
  ): boolean {
    return project.sourceSessionId === draft.id && project.sourceRevision === expectedRevision;
  }

  /** Idempotent retry: the project for this session + revision already exists. */
  private existingApprovedProject(
    draft: WizardDraft,
    existing: ApprovedProjectSnapshot | null,
    expectedRevision: number,
  ): ApprovedProjectSnapshot {
    if (existing && this.matchesExisting(existing, draft, expectedRevision)) return existing;
    throw alreadyApprovedError();
  }

  private assertReviewReady(draft: WizardDraft, expectedRevision: number): void {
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
    if (draft.revision !== expectedRevision || draft.reviewedRevision !== expectedRevision) {
      throw approvalChangedError();
    }
  }

  // Recovery: a previous attempt committed the project but did not finish
  // marking the draft (e.g. a storage write failed after the RPC succeeded).
  private recoverApproval(
    storage: StorageLike,
    draft: WizardDraft,
    existing: ApprovedProjectSnapshot,
  ): ApprovedProjectSnapshot {
    const now = this.now();
    const recovered = markApproved(draft, { now: existing.approvedAt });
    writeStoredDraft(storage, recovered, now, this.userId);
    return existing;
  }

  private commitProject(storage: StorageLike, draft: WizardDraft): ApprovedProjectSnapshot {
    const snapshot = draft.reviewSnapshot;
    if (!snapshot) throw new AmoWizardError("APPROVAL_NOT_READY", "Review the strategy brief before approving the plan.");
    const approvedAt = this.now();
    const built = buildApprovedProject(snapshot, {
      id: this.createId(),
      sourceSessionId: draft.id,
      approvedAt,
      newId: this.createId,
    });
    const committed = this.simulateProgress ? simulateDemoProgress(built) : built;
    const approvedDraft = markApproved(draft, { now: approvedAt });
    // Validate both writes against the contracts first; the real RPC does this
    // atomically. The mock writes the project first and is retry-safe above.
    writeStoredProject(storage, committed, approvedAt, this.userId);
    writeStoredDraft(storage, approvedDraft, approvedAt, this.userId);
    return committed;
  }

  async loadDraft(): Promise<WizardDraft | null> {
    return this.readDraftOrThrow(this.requireStorage());
  }

  async startDraft(): Promise<WizardDraft> {
    const storage = this.requireStorage();
    const existing = this.readDraftOrThrow(storage);
    if (existing) return existing;
    const now = this.now();
    const fresh = createInitialDraft({ id: this.createId(), now });
    writeStoredDraft(storage, fresh, now, this.userId);
    return fresh;
  }

  async resetDraft(): Promise<WizardDraft> {
    const storage = this.requireStorage();
    clearStoredDraft(storage, this.userId);
    const now = this.now();
    const fresh = createInitialDraft({ id: this.createId(), now });
    writeStoredDraft(storage, fresh, now, this.userId);
    return fresh;
  }

  async saveStep(input: SaveWizardStepInput): Promise<WizardDraft> {
    const parsedInput = saveWizardStepInputSchema.safeParse(input);
    if (!parsedInput.success) throw invalidInput(parsedInput.error);
    const request = parsedInput.data;
    const storage = this.requireStorage();
    const draft = this.requireDraft(storage, request.sessionId);
    if (draft.revision !== request.expectedRevision) throw draftChangedError();
    const options: SaveStepOptions = {
      now: this.now(),
      ...(request.suggestions === undefined
        ? {}
        : { suggestions: request.suggestions as StepSuggestion }),
    };
    const next = this.applySaveStep(draft, request, options);
    writeStoredDraft(storage, next, options.now ?? this.now(), this.userId);
    return next;
  }

  async prepareReview(input: PrepareReviewInput): Promise<WizardDraft> {
    const parsedInput = prepareReviewInputSchema.safeParse(input);
    if (!parsedInput.success) throw invalidInput(parsedInput.error);
    const request = parsedInput.data;
    const storage = this.requireStorage();
    const draft = this.requireDraft(storage, request.sessionId);
    if (draft.status === "approved") throw alreadyApprovedError();
    if (draft.revision !== request.expectedRevision) throw reviewChangedError();
    const now = this.now();
    const next = prepareReview(draft, { now });
    writeStoredDraft(storage, next, now, this.userId);
    return next;
  }

  async approve(input: ApproveWizardInput): Promise<ApprovedProjectSnapshot> {
    const parsedInput = approveWizardInputSchema.safeParse(input);
    if (!parsedInput.success) throw invalidInput(parsedInput.error);
    const request = parsedInput.data;
    const storage = this.requireStorage();
    const draft = this.requireDraft(storage, request.sessionId);
    const existing = this.readProjectOrThrow(storage);
    if (draft.status === "approved") {
      return this.existingApprovedProject(draft, existing, request.expectedRevision);
    }
    this.assertReviewReady(draft, request.expectedRevision);
    if (existing && this.matchesExisting(existing, draft, request.expectedRevision)) {
      return this.recoverApproval(storage, draft, existing);
    }
    return this.commitProject(storage, draft);
  }
}

/**
 * Create the mock gateway. All methods are async to match the shape of a
 * server action / RPC call and to keep the UI's loading states honest.
 */
export function createMockWizardGateway(options: MockWizardGatewayOptions): WizardGateway {
  return new MockWizardGateway(options);
}

const defaultGateways = new Map<string, WizardGateway>();

/**
 * Per-user gateway used by the wizard UI (cached so the hook effect sees a
 * stable instance). It derives ownership from the verified Supabase session
 * instead of trusting a client-supplied id. Tests inject the mock gateway.
 */
export function getWizardGateway(userId: string): WizardGateway {
  const existing = defaultGateways.get(userId);
  if (existing) return existing;
  const created = createSupabaseWizardGateway(undefined, userId);
  defaultGateways.set(userId, created);
  return created;
}
