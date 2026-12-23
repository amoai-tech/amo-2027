import type { Metadata } from "next";
import Link from "next/link";
import {
  AuthCard,
  AuthShell,
  FormAlert,
  secondaryButtonClassName,
} from "@/app/auth/_components/auth-shell";
import { authErrorPageMessage } from "@/lib/auth/messages";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign-in link problem — AMO 2027",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Public error page for email links that are invalid, expired or already used,
 * and for recovery sessions that are missing. Never reflects arbitrary input.
 */
export default async function AuthCodeErrorPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const message = authErrorPageMessage(first(params.reason));

  return (
    <AuthShell
      title="Sign-in link problem"
      description="We could not finish signing you in from that link."
    >
      <FormAlert tone="error">{message}</FormAlert>
      <AuthCard>
        <div className="space-y-4 text-sm">
          <ul className="list-disc space-y-1 pl-5 text-[var(--muted-foreground)]">
            <li>Request a new link and use it once.</li>
            <li>Links expire after a short time.</li>
            <li>
              If you already have an account, sign in with your email and
              password.
            </li>
          </ul>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Link href="/auth" className={secondaryButtonClassName}>
              Go to sign in
            </Link>
            <Link
              href="/auth/forgot-password"
              className={secondaryButtonClassName}
            >
              Request a new reset link
            </Link>
          </div>
        </div>
      </AuthCard>
    </AuthShell>
  );
}
