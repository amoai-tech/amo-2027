import type { Metadata } from "next";
import { WizardApp } from "@/components/amo-wizard/wizard-app";
import { requireUser } from "@/lib/auth/require-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Plan your AI rollout · AMO 2027",
  description:
    "A four-stage planning wizard for residential real-estate agencies: business context, diagnostics, AI service recommendations and a strategy brief, followed by an explicit launch handoff.",
  robots: { index: false, follow: false },
};

/**
 * Protected four-stage wizard (AMO-51). Replaces the AMO-38 route placeholder.
 * `requireUser` is defense in depth on top of the proxy gate; the client
 * wizard reads/writes the draft through the isolated gateway
 * (`src/lib/amo-wizard/gateway.ts`), which is still the localStorage mock
 * until the real RPCs replace it.
 */
export default async function WizardPage() {
  const user = await requireUser("/wizard");
  return <WizardApp userId={user.id} accountEmail={user.email} />;
}
