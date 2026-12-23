import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { authLoginPath, safeNextPath } from "@/lib/auth/redirect";
import { isProtectedPathname, userFromClaims, type AuthUser } from "@/lib/auth/session";
import { getSupabaseEnv } from "@/lib/supabase/config";
import type { Database } from "@/lib/supabase/database.types";

const AUTH_PATH = "/auth";
const AUTH_PATH_PREFIX = "/auth/";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0",
  Expires: "0",
  Pragma: "no-cache",
} as const;

function setNoStore(response: NextResponse): void {
  for (const [key, value] of Object.entries(NO_STORE_HEADERS)) {
    response.headers.set(key, value);
  }
}

/**
 * Copies refreshed session cookies and the no-store cache headers from the
 * Supabase response onto a different response (redirect). Without this the
 * browser and server lose sync and the user is signed out on the next request.
 */
function withAuthState(source: NextResponse, target: NextResponse): NextResponse {
  for (const cookie of source.cookies.getAll()) {
    target.cookies.set(cookie);
  }
  setNoStore(target);
  return target;
}

/**
 * Refreshes the Supabase session (via `getClaims()`) and gates `/app` and
 * `/wizard`. Runs in `src/proxy.ts` before App Router rendering.
 *
 * - Unauthenticated protected requests -> 307 to `/auth?next=<safe path>`.
 * - Authenticated requests to `/auth` -> 307 to the sanitized `next` target.
 * - Everything else passes through with any refreshed cookies attached.
 *
 * `/api/copilotkit` is intentionally not redirected here: its existing
 * fail-closed guard (503 outside development) is preserved until AMO-30
 * replaces the demo identity with a verified session gate. The proxy still
 * refreshes the session for authenticated API calls.
 *
 * `getClaims()` verifies the JWT signature/expiry (and refreshes when the
 * session is near expiry). `getSession()` is never trusted on its own.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const env = getSupabaseEnv();
  if (!env) {
    // Auth is not configured (e.g. a CI build without Supabase env). Keep the
    // app serving; protected pages fail closed in `requireUser` with a clear
    // "not configured" state on /auth.
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient<Database>(env.url, env.publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          supabaseResponse.cookies.set(name, value, options);
        });
        Object.entries(headers).forEach(([key, value]) => {
          supabaseResponse.headers.set(key, value);
        });
      },
    },
  });

  // Do not run code between createServerClient and getClaims(): the refresh
  // must happen before any response is produced so refreshed cookies are
  // written back to the browser.
  let user: AuthUser | null = null;
  try {
    const { data, error } = await supabase.auth.getClaims();
    if (!error) {
      user = userFromClaims(data?.claims);
    }
  } catch {
    // Treat verification failures as anonymous; protected requests fail closed.
    user = null;
  }

  const { pathname, search } = request.nextUrl;
  const isProtected = isProtectedPathname(pathname);
  const isAuthRoute =
    pathname === AUTH_PATH || pathname.startsWith(AUTH_PATH_PREFIX);

  if (isProtected || isAuthRoute) {
    setNoStore(supabaseResponse);
  }

  if (!user && isProtected) {
    const loginUrl = new URL(
      authLoginPath(`${pathname}${search}`),
      request.url,
    );
    return withAuthState(supabaseResponse, NextResponse.redirect(loginUrl));
  }

  if (user && pathname === AUTH_PATH) {
    const target = safeNextPath(request.nextUrl.searchParams.get("next"));
    return withAuthState(
      supabaseResponse,
      NextResponse.redirect(new URL(target, request.url)),
    );
  }

  return supabaseResponse;
}
