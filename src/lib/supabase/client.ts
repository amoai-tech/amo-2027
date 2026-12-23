"use client";

import { createBrowserClient } from "@supabase/ssr";
import { requireSupabaseEnv } from "@/lib/supabase/config";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Browser Supabase client.
 *
 * The session lives in cookies managed by `@supabase/ssr`, so server
 * components and route handlers can read it. Only the publishable key is
 * available in the browser bundle; never pass a secret/service-role key here.
 */
export function createClient() {
  const { url, publishableKey } = requireSupabaseEnv();
  return createBrowserClient<Database>(url, publishableKey);
}
