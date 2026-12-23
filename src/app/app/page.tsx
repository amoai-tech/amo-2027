import type { Metadata } from "next";
import Link from "next/link";
import { ProtectedShell } from "@/app/_components/protected-shell";
import { requireUser } from "@/lib/auth/require-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Dashboard — AMO 2027",
  robots: { index: false, follow: false },
};

/**
 * Protected dashboard shell (AMO-38 placeholder). Real approved-brief and
 * roadmap data arrives with AMO-39/40/41; this page exists so the proxy,
 * `requireUser` and sign-out flows are exercised against a real protected route.
 */
export default async function DashboardPage() {
  const user = await requireUser("/app");

  return (
    <ProtectedShell
      user={user}
      title="Dashboard"
      description="Your business planning workspace."
    >
      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] p-6 text-[var(--card-foreground)] shadow-sm">
          <h2 className="text-base font-semibold">No approved brief yet</h2>
          <p className="mt-2 text-sm text-[var(--muted-foreground)]">
            Once you approve a wizard brief, the approved project, roadmap
            phases and tasks will appear here. The dashboard reads saved
            business records only — not generated demo data.
          </p>
          <Link
            href="/wizard"
            className="mt-4 inline-flex h-9 items-center justify-center rounded-[var(--radius)] bg-[var(--primary)] px-4 text-sm font-medium text-[var(--primary-foreground)] transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          >
            Open the wizard
          </Link>
        </section>
        <section className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] p-6 text-[var(--card-foreground)] shadow-sm">
          <h2 className="text-base font-semibold">Account</h2>
          <p className="mt-2 break-words text-sm text-[var(--muted-foreground)]">
            Signed in as {user.email ?? "your account"}.
          </p>
          <p className="mt-2 text-xs text-[var(--muted-foreground)]">
            This is a protected shell. Drafts and dashboard data are delivered
            by AMO-39/40/41; session handling is AMO-38.
          </p>
        </section>
      </div>
      <p className="mt-6 text-sm text-[var(--muted-foreground)]">
        <Link href="/" className="underline underline-offset-4">
          Open the public CopilotKit demo
        </Link>
      </p>
    </ProtectedShell>
  );
}
