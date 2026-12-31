"use client";

/** Approved-brief card: executive summary, scope in/out and assumptions. */
import type { DashboardView } from "@/lib/amo-dashboard/view";
import ui from "../amo-wizard/amo-ui.module.css";

function ScopeLists({ view }: { view: DashboardView }) {
  return (
    <div className={ui.scopeGrid}>
      <div>
        <h3 className={ui.subTitle}>In scope</h3>
        <ul className={ui.bulletList}>
          {view.readiness.scopeIncluded.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className={ui.subTitle}>Not in scope</h3>
        <ul className={ui.bulletList}>
          {view.readiness.scopeExcluded.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function AssumptionList({ assumptions }: { assumptions: ReadonlyArray<string> }) {
  if (assumptions.length === 0) return null;
  return (
    <>
      <h3 className={ui.subTitle}>Assumptions</h3>
      <ul className={ui.bulletList}>
        {assumptions.map((assumption) => (
          <li key={assumption}>{assumption}</li>
        ))}
      </ul>
    </>
  );
}

export function BriefCard({ view }: { view: DashboardView }) {
  return (
    <section className={ui.dashCard} aria-labelledby="brief-title">
      <header className={ui.dashCardHeader}>
        <div>
          <p className={ui.eyebrow}>Approved brief</p>
          <h2 id="brief-title" className={ui.dashCardTitle}>
            Executive summary
          </h2>
        </div>
        <p className={ui.dashCardMeta}>Frozen {view.capturedLabel}</p>
      </header>
      <p className={ui.bodyText}>{view.executiveSummary}</p>
      <ScopeLists view={view} />
      <AssumptionList assumptions={view.assumptions} />
    </section>
  );
}
