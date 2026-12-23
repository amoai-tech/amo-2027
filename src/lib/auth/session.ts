/**
 * Session helpers (pure, safe to unit test offline).
 *
 * `getClaims()` has already verified the JWT signature and expiry before these
 * helpers run. `userFromClaims` re-checks the fields we rely on so a malformed
 * or expired claims object can never be treated as an authenticated user.
 */

export const PROTECTED_PATH_PREFIXES = ["/app", "/wizard"] as const;

export type AuthUser = {
  id: string;
  email: string | null;
};

/**
 * Authentication methods that prove a recent one-time-code / recovery
 * reauthentication. A normal password sign-in records `{ method: "password" }`
 * in `amr`; only recovery and email-OTP flows may change a password through
 * the reset route.
 */
export const RECOVERY_AMR_METHODS = ["otp", "recovery"] as const;

/** Password-reset AMR must be recent; a long-lived session keeps its old AMR. */
export const RECOVERY_AMR_MAX_AGE_SECONDS = 10 * 60;
const AMR_CLOCK_SKEW_SECONDS = 60;

function normalizePathname(pathname: string): string | null {
  if (typeof pathname !== "string" || !pathname.startsWith("/")) {
    return null;
  }
  try {
    return new URL(pathname, "http://amo.invalid").pathname;
  } catch {
    return null;
  }
}

/**
 * True for `/app`, `/wizard` and their subpaths. The pathname is normalised
 * first so `/wizard/../app` or encoded dot segments cannot dodge the check.
 */
export function isProtectedPathname(pathname: string): boolean {
  const normalized = normalizePathname(pathname);
  if (!normalized) {
    return false;
  }
  return PROTECTED_PATH_PREFIXES.some(
    (prefix) =>
      normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

/**
 * Converts verified Supabase JWT claims into a minimal user identity.
 * Rejects missing/blank `sub`, missing or expired `exp`, tokens that are not
 * valid yet (`nbf` with a small clock-skew allowance) and anonymous users.
 */
export function userFromClaims(
  claims: unknown,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): AuthUser | null {
  if (typeof claims !== "object" || claims === null || Array.isArray(claims)) {
    return null;
  }

  const record = claims as Record<string, unknown>;

  if (typeof record.sub !== "string" || record.sub.trim() === "") {
    return null;
  }
  if (record.is_anonymous === true) {
    return null;
  }
  if (typeof record.exp !== "number" || !Number.isFinite(record.exp)) {
    return null;
  }
  if (record.exp <= nowSeconds) {
    return null;
  }
  if (
    typeof record.nbf === "number" &&
    Number.isFinite(record.nbf) &&
    record.nbf > nowSeconds + 5
  ) {
    return null;
  }

  return {
    id: record.sub,
    email:
      typeof record.email === "string" && record.email !== ""
        ? record.email
        : null,
  };
}

/**
 * True when verified claims contain a recovery or OTP entry in the `amr`
 * (authentication methods) claim. Supabase sets `amr` to an array such as
 * `[{ method: "otp", timestamp: 1798... }]` after a recovery link is verified,
 * and `[{ method: "password", ... }]` for a normal password sign-in.
 *
 * The reset-password page and route require this so a stolen cookie or an
 * unattended signed-in browser cannot change the password without
 * reauthenticating. Missing, malformed or password-only `amr` claims fail
 * closed.
 */
export function hasRecoveryOrOtpAmr(
  claims: unknown,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (typeof claims !== "object" || claims === null || Array.isArray(claims)) {
    return false;
  }

  const amr = (claims as Record<string, unknown>).amr;
  if (!Array.isArray(amr)) {
    return false;
  }

  return amr.some((entry) => {
    if (typeof entry !== "object" || entry === null) {
      return false;
    }
    const { method, timestamp } = entry as Record<string, unknown>;
    if (
      typeof method !== "string" ||
      !(RECOVERY_AMR_METHODS as readonly string[]).includes(method)
    ) {
      return false;
    }
    const raw = typeof timestamp === "number" ? timestamp : Number(timestamp);
    if (!Number.isFinite(raw)) return false;
    // Supabase JWT amr timestamps are Unix seconds; tolerate milliseconds too.
    const seconds = raw > 1e12 ? raw / 1000 : raw;
    return (
      seconds <= nowSeconds + AMR_CLOCK_SKEW_SECONDS &&
      nowSeconds - seconds <= RECOVERY_AMR_MAX_AGE_SECONDS
    );
  });
}
