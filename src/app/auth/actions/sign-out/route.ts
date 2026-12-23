import type { NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/auth/http";
import { forbiddenResponse, redirectTo } from "@/lib/auth/responses";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

/**
 * POST /auth/actions/sign-out — revoke the session server-side and clear the
 * auth cookies. The browser is then sent to /auth with a signed-out notice.
 * The protected pages listen for this via a small POST form (no JS required).
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return forbiddenResponse();
  }

  if (isSupabaseConfigured()) {
    try {
      const supabase = await createClient();
      await supabase.auth.signOut();
    } catch {
      // Still redirect to /auth. If the Auth server is unreachable the cookies
      // may remain until the next refresh; the user can retry sign-out.
    }
  }

  return redirectTo(request, "/auth?notice=signed-out");
}
