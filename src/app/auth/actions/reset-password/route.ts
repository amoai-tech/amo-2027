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
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

const RESET_PATH = "/auth/reset-password";

function resetErrorPath(code: string, next: string): string {
  return `${RESET_PATH}?${new URLSearchParams({ error: code, next }).toString()}`;
}

/**
 * POST /auth/actions/reset-password — set a new password for the signed-in
 * recovery session created by /auth/confirm. Requires a valid session; an
 * anonymous caller is sent to the public error page.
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

    // Confirm the recovery session against the Auth server before updating.
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) {
      return redirectTo(
        request,
        authErrorPagePath("recovery_session_missing"),
      );
    }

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
