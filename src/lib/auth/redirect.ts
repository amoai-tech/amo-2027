/**
 * Safe post-authentication redirects (pure helpers, safe to unit test offline).
 *
 * Every `next` value that arrives from a URL, form field or email link is
 * untrusted. Only same-origin relative paths from the allowlist below are
 * accepted; anything else (absolute URLs, protocol-relative URLs, backslashes,
 * encoded dot segments, unknown internal routes, ...) falls back to `/app`.
 */

export const AUTH_LOGIN_PATH = "/auth";
export const AUTH_ERROR_PAGE_PATH = "/auth/auth-code-error";
export const AUTH_RESET_PASSWORD_PATH = "/auth/reset-password";
export const DEFAULT_AUTH_NEXT = "/app";

/** Internal destinations a user may be sent to after authenticating. */
export const ALLOWED_NEXT_PATHS = [
  "/app",
  "/wizard",
  AUTH_RESET_PASSWORD_PATH,
] as const;

const ALLOWED_PREFIX_PATHS = ["/app", "/wizard"] as const;
const PARSE_BASE = "http://amo.invalid";
const MAX_NEXT_LENGTH = 2048;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function isAllowedPathname(pathname: string): boolean {
  if (pathname === AUTH_RESET_PASSWORD_PATH) {
    return true;
  }
  return ALLOWED_PREFIX_PATHS.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/**
 * True when `value` is a relative, same-origin path under an allowlisted
 * destination. Query strings and fragments are preserved for allowlisted
 * paths; they cannot change the origin.
 */
export function isSafeNextPath(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  if (value.length === 0 || value.length > MAX_NEXT_LENGTH) {
    return false;
  }
  if (!value.startsWith("/") || value.startsWith("//")) {
    return false;
  }
  if (value.includes("\\") || CONTROL_CHARS.test(value)) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(value, PARSE_BASE);
  } catch {
    return false;
  }

  if (parsed.origin !== PARSE_BASE) {
    return false;
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return false;
  }

  return isAllowedPathname(parsed.pathname);
}

/**
 * Returns a normalized allowlisted relative path, or `fallback` (which itself
 * must be safe; otherwise `/app`). Use the returned value for redirects and
 * for hidden form fields — never echo the raw input.
 */
export function safeNextPath(
  value: unknown,
  fallback: string = DEFAULT_AUTH_NEXT,
): string {
  if (isSafeNextPath(value)) {
    const parsed = new URL(value, PARSE_BASE);
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  }
  return isSafeNextPath(fallback) ? fallback : DEFAULT_AUTH_NEXT;
}

/** `/auth?next=<safe path>` — used for unauthenticated protected requests. */
export function authLoginPath(next?: unknown): string {
  const safeNext = safeNextPath(next, DEFAULT_AUTH_NEXT);
  return `${AUTH_LOGIN_PATH}?next=${encodeURIComponent(safeNext)}`;
}

/** `/auth?error=<code>&next=<safe path>` for failed sign-in/sign-up attempts. */
export function authErrorPath(code: string, next?: unknown): string {
  const params = new URLSearchParams({
    error: code,
    next: safeNextPath(next, DEFAULT_AUTH_NEXT),
  });
  return `${AUTH_LOGIN_PATH}?${params.toString()}`;
}

/** Public error page for invalid/expired email links and recovery sessions. */
export function authErrorPagePath(reason: string): string {
  return `${AUTH_ERROR_PAGE_PATH}?reason=${encodeURIComponent(reason)}`;
}
