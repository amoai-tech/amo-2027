/**
 * AMO 2027 wizard — typed, user-safe errors for the client/server boundary.
 *
 * The mock gateway and the pure state machine throw `AmoWizardError` with a
 * stable `code`. The UI shows `message` to the user and can branch on `code`
 * (for example reloading the draft after `REVISION_CONFLICT`). When the lead
 * swaps the mock gateway for the Supabase RPCs, map RPC failures onto the
 * same codes so the UI does not need to change.
 */

export type AmoWizardErrorCode =
  | "INVALID_INPUT"
  | "INVALID_STATE"
  | "STEP_NOT_READY"
  | "REVISION_CONFLICT"
  | "SESSION_MISMATCH"
  | "REVIEW_NOT_READY"
  | "ALREADY_APPROVED"
  | "APPROVAL_NOT_READY"
  | "CORRUPT_STATE"
  | "STORAGE_UNAVAILABLE"
  | "NOT_FOUND";

/** A single validation issue surfaced from a contract schema. */
export interface AmoIssue {
  /** Dot-joined contract path, e.g. `budget.maxMinor`. */
  path: string;
  message: string;
}

/** Field-keyed error map used by the wizard forms (`companyName`, `goals`, ...). */
export type FormErrors = Record<string, string>;

export class AmoWizardError extends Error {
  readonly code: AmoWizardErrorCode;
  readonly issues: AmoIssue[];

  constructor(code: AmoWizardErrorCode, message: string, issues: AmoIssue[] = []) {
    super(message);
    this.name = "AmoWizardError";
    this.code = code;
    this.issues = issues;
  }
}

export function isAmoWizardError(error: unknown): error is AmoWizardError {
  return error instanceof AmoWizardError;
}

interface ZodIssueLike {
  path: ReadonlyArray<PropertyKey>;
  message: string;
}

/** Convert a Zod error's issues into serializable `{ path, message }` pairs. */
export function issuesFromZod(error: { issues: ReadonlyArray<ZodIssueLike> }): AmoIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map((segment) => String(segment)).join("."),
    message: issue.message,
  }));
}

/**
 * Normalize an unknown throwable into a message that is safe to render.
 * Errors are expected to be `AmoWizardError`; anything else is treated as an
 * unexpected failure without leaking stack traces.
 */
export function userMessage(error: unknown): string {
  if (isAmoWizardError(error)) return error.message;
  if (error instanceof Error && error.message.trim() !== "") return error.message;
  return "Something went wrong. Please try again.";
}
