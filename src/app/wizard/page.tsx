import type { Metadata } from "next";
import Link from "next/link";
import { ProtectedShell } from "@/app/_components/protected-shell";
import { requireUser } from "@/lib/auth/require-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Wizard — AMO 2027",
  robots: { index: false, follow: false },
};

/**
 * Protected wizard placeholder (AMO-38). The four-stage wizard and approval
 * handoff are AMO-40/41; this page proves `/wizard` requires a verified session.
 */
export default async function WizardPage() {
  const user = await requireUser("/wizard");

  return (
    <ProtectedShell
      user={user}
      title="Wizard"
      description="Guided business planning."
    >
      <section className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] p-6 text-[var(--card-foreground)] shadow-sm">
        <h2 className="text-base font-semibold">The wizard is next</h2>
        <p className="mt-2 text-sm text-[var(--muted-foreground)]">
          You are signed in, so this protected route is reachable. The
          four-stage wizard, draft saving and the explicit approval handoff are
          delivered by AMO-40/41; this page is the AMO-38 route placeholder.
        </p>
        <Link
          href="/app"
          className="mt-4 inline-flex h-9 items-center justify-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] px-4 text-sm font-medium text-[var(--card-foreground)] transition-colors hover:bg-[var(--secondary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
        >
          Back to dashboard
        </Link>
      </section>
    </ProtectedShell>
  );
}
