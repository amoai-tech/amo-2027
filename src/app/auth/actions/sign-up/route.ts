import type { NextRequest } from "next/server";
import {
  isSameOriginRequest,
  isValidEmail,
  isValidPassword,
  normalizeEmail,
  readFormText,
  readPassword,
  resolveSiteOrigin,
} from "@/lib/auth/http";
import { safeNextPath } from "@/lib/auth/redirect";
import {
  forbiddenResponse,
  redirectTo,
  redirectToAuthError,
} from "@/lib/auth/responses";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

/**
 * POST /auth/actions/sign-up — create an email + password account.
 *
 * Local development disables email confirmations, so Supabase returns a
 * session immediately and the user lands on `next`. When confirmations are
 * enabled (hosted), no session is returned: the user is sent back to /auth
 * with a "check your email" notice and the confirmation link targets
 * `/auth/confirm` (verifyOtp token_hash or PKCE code exchange).
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return forbiddenResponse();
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return redirectToAuthError(request, "invalid_input", "/app");
  }

  const next = safeNextPath(form.get("next"));

  if (!isSupabaseConfigured()) {
    return redirectToAuthError(request, "not_configured", next);
  }

  const emailRaw = readFormText(form, "email");
  const email = emailRaw ? normalizeEmail(emailRaw) : null;
  const password = readPassword(form, "password");
  const confirmPassword = readPassword(form, "confirm_password");

  if (!email || !isValidEmail(email) || !password) {
    return redirectToAuthError(request, "invalid_input", next);
  }
  if (confirmPassword === null || confirmPassword !== password) {
    return redirectToAuthError(request, "password_mismatch", next);
  }
  if (!isValidPassword(password)) {
    return redirectToAuthError(request, "invalid_password", next);
  }

  try {
    const supabase = await createClient();
    const siteOrigin = resolveSiteOrigin(request);
    const emailRedirectTo = new URL(
      `/auth/confirm?next=${encodeURIComponent(next)}`,
      siteOrigin,
    ).toString();

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo },
    });

    if (error) {
      if (error.status === 429) {
        return redirectToAuthError(request, "rate_limited", next);
      }
      return redirectToAuthError(request, "signup_failed", next);
    }

    if (data.session) {
      return redirectTo(request, next);
    }

    const checkEmailParams = new URLSearchParams({
      notice: "check-email",
      next,
    });
    return redirectTo(request, `/auth?${checkEmailParams.toString()}`);
  } catch {
    return redirectToAuthError(request, "unknown", next);
  }
}
