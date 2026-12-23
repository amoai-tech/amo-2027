import type { NextRequest } from "next/server";
import {
  isSameOriginRequest,
  isValidEmail,
  normalizeEmail,
  readFormText,
  resolveSiteOrigin,
} from "@/lib/auth/http";
import { forbiddenResponse, redirectTo } from "@/lib/auth/responses";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

const RESEND_PATH = "/auth/resend-confirmation";

function resendErrorPath(code: string): string {
  return `${RESEND_PATH}?${new URLSearchParams({ error: code }).toString()}`;
}

/**
 * POST /auth/actions/resend-confirmation — resend the sign-up confirmation
 * email for an unconfirmed account. Used by the `email_not_confirmed` sign-in
 * notice. Always returns the same `sent=1` state for valid-looking emails so
 * the endpoint does not reveal whether an account exists.
 *
 * The confirmation link targets `/auth/confirm?next=/app`, matching sign-up.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return forbiddenResponse();
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return redirectTo(request, resendErrorPath("invalid_input"));
  }

  if (!isSupabaseConfigured()) {
    return redirectTo(request, resendErrorPath("not_configured"));
  }

  const emailRaw = readFormText(form, "email");
  const email = emailRaw === null ? null : normalizeEmail(emailRaw);
  if (email === null || !isValidEmail(email)) {
    return redirectTo(request, resendErrorPath("invalid_input"));
  }

  try {
    const supabase = await createClient();
    const emailRedirectTo = new URL(
      `/auth/confirm?next=${encodeURIComponent("/app")}`,
      resolveSiteOrigin(request),
    ).toString();
    const { error } = await supabase.auth.resend({
      type: "signup",
      email,
      options: { emailRedirectTo },
    });
    if (error) {
      const code = error.status === 429 ? "rate_limited" : "email_failed";
      return redirectTo(request, resendErrorPath(code));
    }
  } catch {
    return redirectTo(request, resendErrorPath("email_failed"));
  }

  return redirectTo(request, `${RESEND_PATH}?sent=1`);
}
