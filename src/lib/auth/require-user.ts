import { redirect } from "next/navigation";
import { authLoginPath } from "@/lib/auth/redirect";
import { userFromClaims, type AuthUser } from "@/lib/auth/session";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

/**
 * Resolves the signed-in user on the server, or `null`.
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
export async function getVerifiedUser(): Promise<AuthUser | null> {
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

    const claimed = userFromClaims(claimsData?.claims);
    if (!claimed) {
      return null;
    }

    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user || userData.user.id !== claimed.id) {
      return null;
    }

    return {
      id: userData.user.id,
      email: userData.user.email ?? claimed.email,
    };
  } catch {
    return null;
  }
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
