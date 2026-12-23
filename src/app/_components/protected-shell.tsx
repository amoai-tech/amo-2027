import Link from "next/link";
import type { ReactNode } from "react";
import type { AuthUser } from "@/lib/auth/session";

const signOutButtonClassName =
  "inline-flex h-9 items-center justify-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] px-3 text-sm font-medium text-[var(--card-foreground)] transition-colors hover:bg-[var(--secondary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]";

/**
 * Shared header/shell for the authenticated placeholder pages (/app, /wizard).
 * The sign-out control is a POST form to the server sign-out route so it works
 * without client JavaScript.
 */
export function ProtectedShell({
  user,
  title,
  description,
  children,
}: {
  user: AuthUser;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto min-h-screen w-full max-w-4xl px-6 py-10">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border)] pb-6">
        <div className="space-y-1">
          <Link
            href="/app"
            className="text-sm font-semibold tracking-wide text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            AMO 2027
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {description ? (
            <p className="text-sm text-[var(--muted-foreground)]">
              {description}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span
            className="max-w-[16rem] truncate text-[var(--muted-foreground)]"
            title={user.email ?? undefined}
          >
            {user.email ?? "Signed in"}
          </span>
          <form method="post" action="/auth/actions/sign-out">
            <button type="submit" className={signOutButtonClassName}>
              Sign out
            </button>
          </form>
        </div>
      </header>
      <div className="mt-8">{children}</div>
    </main>
  );
}
