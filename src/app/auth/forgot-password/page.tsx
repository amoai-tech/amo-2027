import type { Metadata } from "next";
import Link from "next/link";
import {
  AuthCard,
  AuthShell,
  FormAlert,
  inputClassName,
  labelClassName,
  linkClassName,
  primaryButtonClassName,
} from "@/app/auth/_components/auth-shell";
import { authErrorMessage } from "@/lib/auth/messages";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Reset password — AMO 2027",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const sent = first(params.sent) === "1";
  const error = authErrorMessage(first(params.error));
  const configured = isSupabaseConfigured();

  return (
    <AuthShell
      title="Reset your password"
      description="Enter your account email and we will send you a reset link."
    >
      {sent ? (
        <FormAlert tone="success">
          If an account exists for that email, a reset link is on its way. Check
          your inbox and follow the link to choose a new password.
        </FormAlert>
      ) : null}
      {error ? <FormAlert tone="error">{error}</FormAlert> : null}

      {!configured ? (
        <FormAlert tone="error">
          Authentication is not configured for this environment. Set
          NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, then
          reload. See docs/auth.md for local setup.
        </FormAlert>
      ) : (
        <AuthCard>
          <form
            method="post"
            action="/auth/actions/forgot-password"
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <label htmlFor="forgot-email" className={labelClassName}>
                Email
              </label>
              <input
                id="forgot-email"
                name="email"
                type="email"
                required
                autoComplete="email"
                inputMode="email"
                placeholder="you@example.com"
                className={inputClassName}
              />
            </div>
            <button type="submit" className={primaryButtonClassName}>
              Send reset link
            </button>
          </form>
        </AuthCard>
      )}

      <p className="text-center text-sm text-[var(--muted-foreground)]">
        <Link href="/auth" className={linkClassName}>
          Back to sign in
        </Link>
      </p>
    </AuthShell>
  );
}
