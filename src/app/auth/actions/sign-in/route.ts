import type { NextRequest } from "next/server";
import { mapSignInError } from "@/lib/auth/errors";
import {
  isSameOriginRequest,
  isValidEmail,
  normalizeEmail,
  readFormText,
  readPassword,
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
 * POST /auth/actions/sign-in — email + password sign-in via the server
 * Supabase client. On success the session cookies are written through
 * `next/headers` and the browser is redirected to the sanitized `next` path.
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

  const rawNext = form.get("next");
  const next = safeNextPath(rawNext);

  if (!isSupabaseConfigured()) {
    return redirectToAuthError(request, "not_configured", next);
  }

  const emailRaw = readFormText(form, "email");
  const email = emailRaw ? normalizeEmail(emailRaw) : null;
  const password = readPassword(form, "password");

  if (!email || !isValidEmail(email) || !password) {
    return redirectToAuthError(request, "invalid_input", next);
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      // Generic for unknown credentials; `email_not_confirmed` gets its own
      // notice (and resend link) because it only appears after a correct
      // password, so it does not reveal whether the account exists.
      return redirectToAuthError(request, mapSignInError(error), next);
    }
  } catch {
    return redirectToAuthError(request, "unknown", next);
  }

  return redirectTo(request, next);
}
