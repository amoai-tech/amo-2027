import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { requireSupabaseEnv } from "@/lib/supabase/config";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Server Supabase client for Server Components, Route Handlers and Server
 * Actions. Create a new client for every request; never cache it at module
 * scope (Fluid compute can reuse instances across requests).
 *
 * `setAll` writes refreshed/rotated cookies. Server Components cannot write
 * cookies, so the write is ignored there — `src/proxy.ts` performs the refresh
 * before rendering and attaches the new cookies to the response. Route
 * handlers and Server Actions can write cookies through `next/headers`.
 */
export async function createClient() {
  const { url, publishableKey } = requireSupabaseEnv();
  const cookieStore = await cookies();

  return createServerClient<Database>(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Called from a Server Component. The proxy refreshes sessions and
          // attaches the refreshed cookies to the response.
        }
      },
    },
  });
}
