/**
 * User-facing auth messages. Route handlers redirect with short error/notice
 * codes; pages map those codes to fixed text. Never reflect arbitrary query
 * text into the UI.
 */

const ERROR_MESSAGES: Record<string, string> = {
  invalid_input: "Enter a valid email address and password.",
  invalid_password: "Use a password with at least 6 characters.",
  password_mismatch: "The passwords do not match.",
  invalid_credentials: "Invalid email or password.",
  email_not_confirmed:
    "Your email address is not confirmed yet. Check your inbox for the confirmation link, or request a new one.",
  signup_failed:
    "We could not create your account. Try signing in or resetting your password.",
  rate_limited: "Too many attempts. Wait a moment and try again.",
  email_failed: "We could not send the email right now. Try again shortly.",
  password_update_failed:
    "We could not update your password. Request a new reset link and try again.",
  not_configured: "Authentication is not configured for this environment.",
  unknown: "Something went wrong. Try again.",
};

const NOTICE_MESSAGES: Record<string, string> = {
  "signed-out": "You have been signed out.",
  "check-email":
    "Check your email for a confirmation link, then sign in.",
};

export function authErrorMessage(code: unknown): string | null {
  if (typeof code !== "string" || code === "") {
    return null;
  }
  return ERROR_MESSAGES[code] ?? ERROR_MESSAGES.unknown;
}

export function authNoticeMessage(code: unknown): string | null {
  if (typeof code !== "string" || code === "") {
    return null;
  }
  return NOTICE_MESSAGES[code] ?? null;
}

export function authErrorPageMessage(reason: unknown): string {
  switch (reason) {
    case "link_expired":
      return "This link is invalid, expired, or has already been used. Request a new link and try again.";
    case "recovery_session_missing":
      return "Your password reset session is missing or has expired. Request a new reset link and try again.";
    case "recovery_required":
      return "Changing your password requires a fresh password reset link. Request a reset link and use it to choose a new password.";
    case "not_configured":
      return "Authentication is not configured for this environment.";
    default:
      return "We could not complete sign-in from that link. Request a new link and try again.";
  }
}
