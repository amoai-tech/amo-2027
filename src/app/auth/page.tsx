import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  AuthCard,
  AuthShell,
  FormAlert,
  inputClassName,
  labelClassName,
  linkClassName,
  primaryButtonClassName,
} from "@/app/auth/_components/auth-shell";
import { authErrorMessage, authNoticeMessage } from "@/lib/auth/messages";
import { safeNextPath } from "@/lib/auth/redirect";
import { getVerifiedUser } from "@/lib/auth/require-user";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in — AMO 2027",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function AuthPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const next = safeNextPath(first(params.next));
  const error = authErrorMessage(first(params.error));
  const notice = authNoticeMessage(first(params.notice));
  const configured = isSupabaseConfigured();

  if (configured) {
    // Defence in depth: the proxy also redirects authenticated users away from
    // /auth. `next` is sanitized before it can become a Location header.
    const user = await getVerifiedUser();
    if (user) {
      redirect(next);
    }
  }

  return (
    <AuthShell
      title="Sign in to AMO 2027"
      description="Sign in or create an account to reach your dashboard and wizard."
    >
      {error ? <FormAlert tone="error">{error}</FormAlert> : null}
      {notice ? <FormAlert tone="success">{notice}</FormAlert> : null}

      {!configured ? (
        <FormAlert tone="error">
          Authentication is not configured for this environment. Set
          NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, then
          reload. See docs/auth.md for local setup.
        </FormAlert>
      ) : (
        <>
          <AuthCard>
            <form
              method="post"
              action="/auth/actions/sign-in"
              className="space-y-4"
            >
              <div className="space-y-1">
                <h2 className="text-base font-semibold">Sign in</h2>
                <p className="text-sm text-[var(--muted-foreground)]">
                  Use the email and password for your account.
                </p>
              </div>
              <input type="hidden" name="next" value={next} />
              <div className="space-y-1.5">
                <label htmlFor="sign-in-email" className={labelClassName}>
                  Email
                </label>
                <input
                  id="sign-in-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  inputMode="email"
                  placeholder="you@example.com"
                  className={inputClassName}
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="sign-in-password" className={labelClassName}>
                    Password
                  </label>
                  <Link
                    href="/auth/forgot-password"
                    className={`${linkClassName} text-xs text-[var(--muted-foreground)]`}
                  >
                    Forgot password?
                  </Link>
                </div>
                <input
                  id="sign-in-password"
                  name="password"
                  type="password"
                  required
                  autoComplete="current-password"
                  className={inputClassName}
                />
              </div>
              <button type="submit" className={primaryButtonClassName}>
                Sign in
              </button>
            </form>
          </AuthCard>

          <AuthCard>
            <form
              method="post"
              action="/auth/actions/sign-up"
              className="space-y-4"
            >
              <div className="space-y-1">
                <h2 className="text-base font-semibold">Create an account</h2>
                <p className="text-sm text-[var(--muted-foreground)]">
                  New to AMO 2027? Create an account with your email.
                </p>
              </div>
              <input type="hidden" name="next" value={next} />
              <div className="space-y-1.5">
                <label htmlFor="sign-up-email" className={labelClassName}>
                  Email
                </label>
                <input
                  id="sign-up-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  inputMode="email"
                  placeholder="you@example.com"
                  className={inputClassName}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="sign-up-password" className={labelClassName}>
                  Password
                </label>
                <input
                  id="sign-up-password"
                  name="password"
                  type="password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  aria-describedby="sign-up-password-hint"
                  className={inputClassName}
                />
                <p
                  id="sign-up-password-hint"
                  className="text-xs text-[var(--muted-foreground)]"
                >
                  At least 6 characters.
                </p>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="sign-up-confirm" className={labelClassName}>
                  Confirm password
                </label>
                <input
                  id="sign-up-confirm"
                  name="confirm_password"
                  type="password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  className={inputClassName}
                />
              </div>
              <button type="submit" className={primaryButtonClassName}>
                Create account
              </button>
            </form>
          </AuthCard>
        </>
      )}

      <p className="text-center text-xs text-[var(--muted-foreground)]">
        <Link href="/" className="underline underline-offset-4">
          Back to the CopilotKit demo
        </Link>
      </p>
    </AuthShell>
  );
}
