import type { NextRequest } from "next/server";
import {
  isSameOriginRequest,
  isValidEmail,
  normalizeEmail,
  readFormText,
  resolveSiteOrigin,
} from "@/lib/auth/http";
import {
  AUTH_RESET_PASSWORD_PATH,
} from "@/lib/auth/redirect";
import { forbiddenResponse, redirectTo } from "@/lib/auth/responses";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

const FORGOT_PATH = "/auth/forgot-password";

function forgotErrorPath(code: string): string {
  return `${FORGOT_PATH}?${new URLSearchParams({ error: code }).toString()}`;
}

/**
 * POST /auth/actions/forgot-password — send a recovery email.
 *
 * `redirectTo` points at `/auth/confirm?next=/auth/reset-password`. With the
 * default Supabase email template the user first hits GoTrue's verify URL and
 * is then redirected to /auth/confirm with a PKCE `code`; with the documented
 * `token_hash` template the user hits /auth/confirm directly. Both are handled.
 *
 * The response is always the same `sent=1` state for valid-looking emails so
 * the endpoint does not reveal whether an account exists.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return forbiddenResponse();
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return redirectTo(request, forgotErrorPath("invalid_input"));
  }

  if (!isSupabaseConfigured()) {
    return redirectTo(request, forgotErrorPath("not_configured"));
  }

  const emailRaw = readFormText(form, "email");
  const email = emailRaw ? normalizeEmail(emailRaw) : null;
  if (!email || !isValidEmail(email)) {
    return redirectTo(request, forgotErrorPath("invalid_input"));
  }

  try {
    const supabase = await createClient();
    const siteOrigin = resolveSiteOrigin(request);
    const redirectToUrl = new URL(
      `/auth/confirm?next=${encodeURIComponent(AUTH_RESET_PASSWORD_PATH)}`,
      siteOrigin,
    ).toString();

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: redirectToUrl,
    });

    if (error) {
      const code = error.status === 429 ? "rate_limited" : "email_failed";
      return redirectTo(request, forgotErrorPath(code));
    }
  } catch {
    return redirectTo(request, forgotErrorPath("email_failed"));
  }

  return redirectTo(request, `${FORGOT_PATH}?sent=1`);
}
