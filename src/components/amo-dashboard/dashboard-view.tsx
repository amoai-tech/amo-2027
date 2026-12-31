"use client";

/** Composes the approved-project dashboard from its cards. Pure view. */
import type { DashboardView } from "@/lib/amo-dashboard/view";
import { InfoIcon } from "../amo-wizard/amo-ui";
import { BriefCard } from "./dashboard-brief";
import { DashboardHero, DashboardOverview } from "./dashboard-overview";
import { MilestonesCard, PhasesCard } from "./dashboard-roadmap";
import { ReadinessCard, ServicesCard } from "./dashboard-side";
import ui from "../amo-wizard/amo-ui.module.css";

function DashboardFootnote() {
  return (
    <p className={ui.dashboardFootnote}>
      <InfoIcon className={ui.noteIcon} />
      <span>
        Task progress excludes canceled tasks from the total and percentage. Canceled tasks stay
        in the list with their status.
      </span>
    </p>
  );
}

export function DashboardContent({ view }: { view: DashboardView }) {
  return (
    <>
      <DashboardHero view={view} />
      <DashboardOverview view={view} />
      <div className={ui.contentGrid}>
        <div className={ui.columnMain}>
          <BriefCard view={view} />
          <PhasesCard view={view} />
          <MilestonesCard view={view} />
        </div>
        <div className={ui.columnSide}>
          <ServicesCard view={view} />
          <ReadinessCard view={view} />
        </div>
      </div>
      <DashboardFootnote />
    </>
  );
}
