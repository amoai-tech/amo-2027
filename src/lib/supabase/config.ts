/**
 * Supabase Auth configuration shared by browser and server clients.
 *
 * Only the public project URL and publishable key are read here. Secret /
 * service-role keys must never be referenced by application code: they are
 * reserved for local-only verification scripts and server-side administration
 * outside this module.
 */

export type SupabaseEnv = {
  url: string;
  publishableKey: string;
};

/**
 * Reads the public Supabase environment variables.
 *
 * Returns `null` when either value is missing so pages can render a clear
 * "not configured" state instead of throwing during build or request handling.
 * The literal `process.env.NEXT_PUBLIC_*` accesses are required for Next.js to
 * inline the values into client bundles.
 */
export function getSupabaseEnv(): SupabaseEnv | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();

  if (!url || !publishableKey) {
    return null;
  }

  return { url, publishableKey };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseEnv() !== null;
}

/**
 * Returns the public Supabase configuration or throws with an actionable
 * message. Never includes a key value in the error.
 */
export function requireSupabaseEnv(): SupabaseEnv {
  const env = getSupabaseEnv();
  if (!env) {
    throw new Error(
      "Supabase Auth is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (see docs/auth.md).",
    );
  }
  return env;
}
