import type { Metadata } from "next";
import { WizardApp } from "@/components/amo-wizard/wizard-app";

export const metadata: Metadata = {
  title: "Plan your AI rollout · AMO 2027",
  description:
    "A four-stage planning wizard for residential real-estate agencies: business context, diagnostics, AI service recommendations and a strategy brief, followed by an explicit launch handoff.",
};

export default function WizardPage() {
  return <WizardApp />;
}
