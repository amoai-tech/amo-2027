import type { Metadata } from "next";
import { redirect } from "next/navigation";
import {
  AuthCard,
  AuthShell,
  FormAlert,
  inputClassName,
  labelClassName,
  primaryButtonClassName,
} from "@/app/auth/_components/auth-shell";
import { authErrorMessage } from "@/lib/auth/messages";
import {
  authErrorPagePath,
  safeNextPath,
} from "@/lib/auth/redirect";
import { getRecoverySession } from "@/lib/auth/require-user";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Choose a new password — AMO 2027",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const error = authErrorMessage(first(params.error));
  const next = safeNextPath(first(params.next));
  const configured = isSupabaseConfigured();

  if (!configured) {
    return (
      <AuthShell title="Choose a new password">
        <FormAlert tone="error">
          Authentication is not configured for this environment. Set
          NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, then
          reload. See docs/auth.md for local setup.
        </FormAlert>
      </AuthShell>
    );
  }

  // A recovery link establishes an OTP/recovery session in /auth/confirm. A
  // normal password session (or no session at all) cannot use this page; both
  // cases go to the public error page with a specific reason.
  const recovery = await getRecoverySession();
  if (!recovery.ok) {
    redirect(authErrorPagePath(recovery.reason));
  }
  const user = recovery.user;

  return (
    <AuthShell
      title="Choose a new password"
      description={`Set a new password for ${user.email ?? "your account"}.`}
    >
      {error ? <FormAlert tone="error">{error}</FormAlert> : null}
      <AuthCard>
        <form
          method="post"
          action="/auth/actions/reset-password"
          className="space-y-4"
        >
          <input type="hidden" name="next" value={next} />
          <div className="space-y-1.5">
            <label htmlFor="reset-password" className={labelClassName}>
              New password
            </label>
            <input
              id="reset-password"
              name="password"
              type="password"
              required
              minLength={6}
              autoComplete="new-password"
              aria-describedby="reset-password-hint"
              className={inputClassName}
            />
            <p
              id="reset-password-hint"
              className="text-xs text-[var(--muted-foreground)]"
            >
              At least 6 characters.
            </p>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="reset-confirm" className={labelClassName}>
              Confirm new password
            </label>
            <input
              id="reset-confirm"
              name="confirm_password"
              type="password"
              required
              minLength={6}
              autoComplete="new-password"
              className={inputClassName}
            />
          </div>
          <button type="submit" className={primaryButtonClassName}>
            Update password
          </button>
        </form>
      </AuthCard>
    </AuthShell>
  );
}
