import type { Metadata } from "next";
import { DashboardApp } from "@/components/amo-dashboard/dashboard-app";

export const metadata: Metadata = {
  title: "Project dashboard · AMO 2027",
  description:
    "The approved real-estate AI plan: executive brief, selected services, phased roadmap, next action and task progress.",
};

export default function DashboardPage() {
  return <DashboardApp />;
}
