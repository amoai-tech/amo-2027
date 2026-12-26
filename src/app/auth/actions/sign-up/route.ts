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
function readSignUpInput(form: FormData) {
  const emailRaw = readFormText(form, "email");
  return {
    email: emailRaw ? normalizeEmail(emailRaw) : null,
    password: readPassword(form, "password"),
    confirmPassword: readPassword(form, "confirm_password"),
  };
}

function signUpError(input: ReturnType<typeof readSignUpInput>): string | null {
  if (!input.email || !isValidEmail(input.email) || !input.password) return "invalid_input";
  if (input.confirmPassword === null || input.confirmPassword !== input.password) return "password_mismatch";
  if (!isValidPassword(input.password)) return "invalid_password";
  return null;
}

async function submitSignUp(request: NextRequest, next: string, email: string, password: string) {
  const supabase = await createClient();
  const emailRedirectTo = new URL(`/auth/confirm?next=${encodeURIComponent(next)}`, resolveSiteOrigin(request)).toString();
  const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo } });
  if (error) return redirectToAuthError(request, error.status === 429 ? "rate_limited" : "signup_failed", next);
  if (data.session) return redirectTo(request, next);
  return redirectTo(request, `/auth?${new URLSearchParams({ notice: "check-email", next }).toString()}`);
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return forbiddenResponse();
  let form: FormData;
  try { form = await request.formData(); } catch { return redirectToAuthError(request, "invalid_input", "/app"); }
  const next = safeNextPath(form.get("next"));
  if (!isSupabaseConfigured()) return redirectToAuthError(request, "not_configured", next);
  const input = readSignUpInput(form);
  const invalid = signUpError(input);
  if (invalid !== null) return redirectToAuthError(request, invalid, next);
  if (input.email === null) return redirectToAuthError(request, "invalid_input", next);
  if (input.password === null) return redirectToAuthError(request, "invalid_input", next);
  try {
    return await submitSignUp(request, next, input.email, input.password);
  } catch {
    return redirectToAuthError(request, "unknown", next);
  }
}
