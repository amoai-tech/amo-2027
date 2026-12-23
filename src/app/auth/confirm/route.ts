import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import {
  AUTH_RESET_PASSWORD_PATH,
  authErrorPagePath,
  safeNextPath,
} from "@/lib/auth/redirect";
import { applyNoStore } from "@/lib/auth/responses";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

/**
 * Email link handler for confirmations and password recovery.
 *
 * Preferred (documented in docs/auth.md): email templates link directly to
 *   /auth/confirm?token_hash=<hash>&type=recovery|email&next=<safe path>
 * and this route calls `verifyOtp({ type, token_hash })`.
 *
 * The default Supabase templates route through GoTrue's `/auth/v1/verify`
 * endpoint first and then redirect here with a PKCE `code`; that path is
 * handled with `exchangeCodeForSession(code)` so local Mailpit and default
 * hosted templates work without changing them.
 *
 * On success the session cookies are set and the user is redirected to the
 * sanitized `next` path. Any failure goes to the public error page — never to
 * an attacker-supplied URL.
 */
const OTP_TYPES: ReadonlySet<string> = new Set<EmailOtpType>([
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
]);

function failure(request: NextRequest, reason: string): NextResponse {
  return applyNoStore(
    NextResponse.redirect(
      new URL(authErrorPagePath(reason), request.url),
      303,
    ),
  );
}

function success(request: NextRequest, next: string): NextResponse {
  return applyNoStore(
    NextResponse.redirect(new URL(next, request.url), 303),
  );
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const tokenHash = searchParams.get("token_hash");
  const typeParam = searchParams.get("type");
  const code = searchParams.get("code");
  const nextParam = searchParams.get("next");

  const type =
    typeParam && OTP_TYPES.has(typeParam) ? (typeParam as EmailOtpType) : null;
  const fallback =
    type === "recovery" || nextParam === AUTH_RESET_PASSWORD_PATH
      ? AUTH_RESET_PASSWORD_PATH
      : "/app";
  const next = safeNextPath(nextParam, fallback);

  if (!isSupabaseConfigured()) {
    return failure(request, "not_configured");
  }

  try {
    const supabase = await createClient();

    if (tokenHash && type) {
      const { error } = await supabase.auth.verifyOtp({
        type,
        token_hash: tokenHash,
      });
      if (!error) {
        return success(request, next);
      }
    } else if (code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        return success(request, next);
      }
    }
  } catch {
    // Fall through to the public error page.
  }

  return failure(request, "link_expired");
}
