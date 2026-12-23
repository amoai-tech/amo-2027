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

/**
 * Shared layout for the two "email me a link" pages (password reset and
 * confirmation resend). Keeps the markup and error/notice handling identical
 * without duplicating the page bodies.
 */
export function EmailRequestPage({
  title,
  description,
  action,
  submitLabel,
  sent,
  sentMessage,
  error,
  configured,
}: {
  title: string;
  description: string;
  action: string;
  submitLabel: string;
  sent: boolean;
  sentMessage: string;
  error: string | null;
  configured: boolean;
}) {
  return (
    <AuthShell title={title} description={description}>
      {sent ? <FormAlert tone="success">{sentMessage}</FormAlert> : null}
      {error ? <FormAlert tone="error">{error}</FormAlert> : null}
      {!configured ? (
        <FormAlert tone="error">
          Authentication is not configured for this environment. Set
          NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, then
          reload. See docs/auth.md for local setup.
        </FormAlert>
      ) : (
        <AuthCard>
          <form method="post" action={action} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="email" className={labelClassName}>
                Email
              </label>
              <input
                id="email"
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
              {submitLabel}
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
