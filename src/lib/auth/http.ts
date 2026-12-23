/**
 * Request/form helpers shared by the auth route handlers (pure, offline
 * testable). Nothing here touches Supabase or Next.js.
 */

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 320;
const MIN_PASSWORD_LENGTH = 6;
const MAX_PASSWORD_LENGTH = 200;

/**
 * CSRF guard for form POSTs: browser-originated requests must be same-origin.
 *
 * Requests without an `Origin` header (curl, local verification script) are
 * allowed. A cross-site `Origin`, an opaque `Origin: null`, or a cross-site
 * `Sec-Fetch-Site` value is rejected.
 */
export function isSameOriginRequest(request: Request): boolean {
  let requestOrigin: string;
  try {
    requestOrigin = new URL(request.url).origin;
  } catch {
    return false;
  }

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return false;
  }

  const origin = request.headers.get("origin");
  if (origin === null) {
    return true;
  }
  if (origin === "null") {
    return false;
  }
  try {
    return new URL(origin).origin === requestOrigin;
  } catch {
    return false;
  }
}

/** Reads a trimmed, non-empty text form field. */
export function readFormText(form: FormData, name: string): string | null {
  const value = form.get(name);
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** Reads a password field verbatim (never trim passwords). */
export function readPassword(form: FormData, name: string): string | null {
  const value = form.get(name);
  if (typeof value !== "string" || value === "") {
    return null;
  }
  return value;
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return email.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(email);
}

/** Matches the local Supabase `minimum_password_length` (6). */
export function isValidPassword(password: string): boolean {
  return (
    password.length >= MIN_PASSWORD_LENGTH &&
    password.length <= MAX_PASSWORD_LENGTH
  );
}

/**
 * Canonical app origin used for Supabase email redirect URLs. Uses
 * `NEXT_PUBLIC_SITE_URL` when it is a valid http(s) origin (local default:
 * http://localhost:3000), otherwise the current request origin.
 */
export function resolveSiteOrigin(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.origin;
      }
    } catch {
      // Fall through to the request origin.
    }
  }
  return new URL(request.url).origin;
}
