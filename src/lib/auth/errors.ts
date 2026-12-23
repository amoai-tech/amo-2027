/**
 * Maps Supabase Auth error details to fixed app error codes (pure, offline
 * testable). Route handlers never forward Supabase error messages to the UI.
 */

export type SignInErrorCode =
  | "invalid_credentials"
  | "email_not_confirmed"
  | "rate_limited";

/**
 * `email_not_confirmed` is only returned when the supplied password was
 * correct, so surfacing it does not enable account enumeration. It gets its
 * own code/message instead of the generic "Invalid email or password" so the
 * user can resend the confirmation email.
 */
export function mapSignInError(
  error: { status?: number | null; code?: string | null } | null | undefined,
): SignInErrorCode {
  if (error?.status === 429) {
    return "rate_limited";
  }
  if (error?.code === "email_not_confirmed") {
    return "email_not_confirmed";
  }
  return "invalid_credentials";
}
