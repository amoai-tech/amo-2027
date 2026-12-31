import type { Metadata } from "next";
import { DashboardApp } from "@/components/amo-dashboard/dashboard-app";
import { requireUser } from "@/lib/auth/require-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Project dashboard · AMO 2027",
  description:
    "The approved real-estate AI plan: executive brief, selected services, phased roadmap, next action and task progress.",
  robots: { index: false, follow: false },
};

/**
 * Protected approved-project dashboard (AMO-51). `/app` is a proxy-protected
 * prefix; `requireUser` is the defense-in-depth check for direct rendering.
 * The dashboard reads the committed project through `DashboardDataSource`
 * (`src/lib/amo-dashboard/data.ts`), whose default is the owner-scoped
 * Supabase query.
 */
export default async function DashboardPage() {
  const user = await requireUser("/app/dashboard");
  return <DashboardApp userId={user.id} accountEmail={user.email} />;
}
