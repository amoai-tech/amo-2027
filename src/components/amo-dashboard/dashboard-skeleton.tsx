"use client";

/** Loading skeleton for the dashboard, with a polite status for screen readers. */
import ui from "../amo-wizard/amo-ui.module.css";

function SkeletonBlock({ className }: { className: string }) {
  return <div className={`${ui.skeletonCard} ${className}`} aria-hidden="true" />;
}

export function DashboardSkeleton() {
  return (
    <div>
      <div className={ui.srOnly} role="status" aria-live="polite">
        Loading your approved project…
      </div>
      <div aria-busy="true">
        <div className={ui.skeletonHero} aria-hidden="true">
          <span className={`${ui.skeletonLine} ${ui.skShort}`} />
          <span className={`${ui.skeletonLine} ${ui.skTitle}`} />
          <span className={`${ui.skeletonLine} ${ui.skMedium}`} />
        </div>
        <div className={ui.overviewGrid} aria-hidden="true">
          <SkeletonBlock className={ui.skTall} />
          <SkeletonBlock className={ui.skTall} />
        </div>
        <div className={ui.contentGrid} aria-hidden="true">
          <div className={ui.columnMain}>
            <SkeletonBlock className={ui.skTall} />
            <SkeletonBlock className={ui.skTall} />
          </div>
          <div className={ui.columnSide}>
            <SkeletonBlock className={ui.skMedium} />
            <SkeletonBlock className={ui.skMedium} />
          </div>
        </div>
      </div>
    </div>
  );
}
