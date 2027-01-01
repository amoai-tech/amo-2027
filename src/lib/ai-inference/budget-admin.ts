import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { requireSupabaseEnv } from "@/lib/supabase/config";

/**
 * Narrow server-only exception to the no-secret-in-app-code rule.
 *
 * The paid-inference budget RPCs are executable only by `service_role`. The
 * API route uses this client only to reserve/settle a provider call; it must
 * never be used for user-scoped reads, writes, session handling or responses.
 * `tests/auth-boundaries.test.mts` enforces that this module is the sole
 * secret-key reference under `src/` and is imported only by the CopilotKit
 * route handler.
 *
 * The owner id is passed explicitly from the verified server session. It is
 * never accepted from a request body, header or client thread.
 */
export function createSupabaseAiBudgetAdminClient(): SupabaseClient<Database> {
  const { url } = requireSupabaseEnv();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!serviceRoleKey) {
    throw new Error("AI budget server credentials are not configured");
  }
  return createClient<Database>(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
