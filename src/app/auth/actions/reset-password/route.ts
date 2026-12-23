import type { NextRequest } from "next/server";
import {
  isSameOriginRequest,
  isValidPassword,
  readPassword,
} from "@/lib/auth/http";
import {
  authErrorPagePath,
  safeNextPath,
} from "@/lib/auth/redirect";
import {
  forbiddenResponse,
  redirectTo,
} from "@/lib/auth/responses";
import { getRecoverySession } from "@/lib/auth/require-user";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

const RESET_PATH = "/auth/reset-password";

function resetErrorPath(code: string, next: string): string {
  return `${RESET_PATH}?${new URLSearchParams({ error: code, next }).toString()}`;
}

/**
 * POST /auth/actions/reset-password — set a new password for the signed-in
 * recovery session created by /auth/confirm.
 *
 * The session must be a recovery/OTP session (`amr` claim contains `otp` or
 * `recovery`). A normal password session is refused, so a stolen cookie or an
 * unattended signed-in browser cannot change the password without
 * reauthenticating. Hosted environments should also enable
 * `secure_password_change` (see docs/auth.md).
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return forbiddenResponse();
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return redirectTo(request, authErrorPagePath("link_expired"));
  }

  const next = safeNextPath(form.get("next"));

  if (!isSupabaseConfigured()) {
    return redirectTo(request, authErrorPagePath("not_configured"));
  }

  // Reauthentication gate: only a freshly verified recovery/OTP session may
  // update the password. This runs before input validation and updateUser.
  const recovery = await getRecoverySession();
  if (!recovery.ok) {
    return redirectTo(request, authErrorPagePath(recovery.reason));
  }

  const password = readPassword(form, "password");
  const confirmPassword = readPassword(form, "confirm_password");

  if (!password) {
    return redirectTo(request, resetErrorPath("invalid_input", next));
  }
  if (confirmPassword === null || confirmPassword !== password) {
    return redirectTo(request, resetErrorPath("password_mismatch", next));
  }
  if (!isValidPassword(password)) {
    return redirectTo(request, resetErrorPath("invalid_password", next));
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      const code = error.status === 429 ? "rate_limited" : "password_update_failed";
      return redirectTo(request, resetErrorPath(code, next));
    }
  } catch {
    return redirectTo(request, resetErrorPath("password_update_failed", next));
  }

  return redirectTo(request, next);
}
