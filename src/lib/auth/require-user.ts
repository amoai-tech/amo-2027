import { redirect } from "next/navigation";
import { authLoginPath } from "@/lib/auth/redirect";
import {
  hasRecoveryOrOtpAmr,
  userFromClaims,
  type AuthUser,
} from "@/lib/auth/session";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export type VerifiedSession = {
  user: AuthUser;
  claims: Record<string, unknown>;
};

export type RecoverySessionResult =
  | { ok: true; user: AuthUser }
  | {
      ok: false;
      reason: "recovery_session_missing" | "recovery_required";
    };

/**
 * Resolves the signed-in user and verified claims on the server, or `null`.
 *
 * 1. `getClaims()` verifies the access token signature and expiry, and
 *    refreshes the session through the cookie adapter when it is near expiry.
 * 2. `getUser()` confirms the identity with the Auth server so a deleted user
 *    or a revoked session cannot render a protected page from a stale access
 *    token. The two subjects must match.
 *
 * Protected pages call `requireUser` in addition to the proxy gate: the proxy
 * is an optimization/redirect layer, not the only authorization check.
 */
export async function getVerifiedSession(): Promise<VerifiedSession | null> {
  if (!isSupabaseConfigured()) {
    return null;
  }

  try {
    const supabase = await createClient();
    const { data: claimsData, error: claimsError } =
      await supabase.auth.getClaims();
    if (claimsError) {
      return null;
    }

    const claims = claimsData?.claims;
    const claimed = userFromClaims(claims);
    if (!claimed) {
      return null;
    }

    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user || userData.user.id !== claimed.id) {
      return null;
    }

    return {
      user: {
        id: userData.user.id,
        email: userData.user.email ?? claimed.email,
      },
      claims: claims as Record<string, unknown>,
    };
  } catch {
    return null;
  }
}

export async function getVerifiedUser(): Promise<AuthUser | null> {
  const session = await getVerifiedSession();
  return session === null ? null : session.user;
}

/**
 * Verifies a session for the password reset page/action. In addition to a
 * verified user, the session must carry a recovery or OTP `amr` claim so a
 * normal password session (e.g. a stolen cookie) cannot change the password
 * without reauthentication. `secure_password_change` is the server-side
 * counterpart for hosted environments (see docs/auth.md).
 */
export async function getRecoverySession(): Promise<RecoverySessionResult> {
  const session = await getVerifiedSession();
  if (session === null) {
    return { ok: false, reason: "recovery_session_missing" };
  }
  if (!hasRecoveryOrOtpAmr(session.claims)) {
    return { ok: false, reason: "recovery_required" };
  }
  return { ok: true, user: session.user };
}

/**
 * Requires a verified user for a protected page. Unauthenticated requests are
 * redirected to `/auth?next=<safe path>` (the proxy normally does this first;
 * this is the defense-in-depth check for direct rendering).
 */
export async function requireUser(
  nextPath: string = "/app",
): Promise<AuthUser> {
  const user = await getVerifiedUser();
  if (!user) {
    redirect(authLoginPath(nextPath));
  }
  return user;
}
