import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  FormAlert,
  AuthShell,
  linkClassName,
} from "@/app/auth/_components/auth-shell";
import { SignInForm, SignUpForm } from "@/app/auth/_components/auth-forms";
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

export default async function AuthPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const next = safeNextPath(first(params.next));
  const errorCode = first(params.error);
  const error = authErrorMessage(errorCode);
  const notice = authNoticeMessage(first(params.notice));
  const configured = isSupabaseConfigured();
  // Defence in depth: the proxy also redirects authenticated users away from
  // /auth. `next` is sanitized before it can become a Location header.
  if (configured && (await getVerifiedUser())) redirect(next);

  return (
    <AuthShell title="Sign in to AMO 2027" description="Sign in or create an account to reach your dashboard and wizard.">
      {error ? (
        <FormAlert tone="error">
          {error}
          {errorCode === "email_not_confirmed" ? (
            <>
              {" "}
              <Link href="/auth/resend-confirmation" className={linkClassName}>
                Resend confirmation email
              </Link>
            </>
          ) : null}
        </FormAlert>
      ) : null}
      {notice ? <FormAlert tone="success">{notice}</FormAlert> : null}
      {!configured ? (
        <FormAlert tone="error">
          Authentication is not configured for this environment. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, then reload. See docs/auth.md for local setup.
        </FormAlert>
      ) : (
        <>
          <SignInForm next={next} />
          <SignUpForm next={next} />
        </>
      )}
      <p className="text-center text-xs text-[var(--muted-foreground)]">
        <Link href="/" className="underline underline-offset-4">Back to the CopilotKit demo</Link>
      </p>
    </AuthShell>
  );
}
