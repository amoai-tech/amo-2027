"use client";

/** Dashboard hero + the overview band: next action and computed task progress. */
import Link from "next/link";
import type { DashboardView } from "@/lib/amo-dashboard/view";
import { ArrowRightIcon, FlagIcon } from "../amo-wizard/amo-ui";
import ui from "../amo-wizard/amo-ui.module.css";

export function DashboardHero({ view }: { view: DashboardView }) {
  return (
    <header className={ui.hero}>
      <div className={ui.heroMain}>
        <p className={ui.eyebrow}>Approved project · Demo data</p>
        <h1 className={ui.heroTitle}>{view.name}</h1>
        <div className={ui.heroMeta}>
          <span className={`${ui.statusPill} ${ui.statusAccepted}`}>{view.statusLabel}</span>
          <span>Approved {view.approvedLabel}</span>
          <span className={ui.metaDot} aria-hidden="true">
            ·
          </span>
          <span>Brief frozen at revision {view.sourceRevision}</span>
        </div>
        <p className={ui.heroLead}>
          Plan for {view.agencyName}
          {view.industry ? ` · ${view.industry}` : ""}. Budget: {view.budgetLabel}.
        </p>
      </div>
      <div className={ui.heroActions}>
        <Link href="/wizard" className={ui.primaryButton}>
          Continue in wizard <ArrowRightIcon />
        </Link>
      </div>
    </header>
  );
}

function NextActionCard({
  nextAction,
  sourceRevision,
}: {
  nextAction: string;
  sourceRevision: number;
}) {
  return (
    <section className={ui.nextActionCard} aria-labelledby="next-action-title">
      <span className={ui.nextActionIcon} aria-hidden="true">
        <FlagIcon />
      </span>
      <div>
        <p className={ui.eyebrow} id="next-action-title">
          Next action
        </p>
        <p className={ui.nextActionText}>{nextAction}</p>
        <p className={ui.nextActionMeta}>
          From your approved brief at revision {sourceRevision}. Continue in the wizard to adjust
          the plan.
        </p>
      </div>
    </section>
  );
}

function ProgressRing({ percent }: { percent: number | null }) {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - (percent ?? 0) / 100);
  return (
    <div className={ui.ringWrap} aria-hidden="true">
      <svg viewBox="0 0 120 120" className={ui.ring}>
        <circle cx="60" cy="60" r={radius} className={ui.ringTrack} />
        {percent !== null ? (
          <circle
            cx="60"
            cy="60"
            r={radius}
            className={ui.ringValue}
            strokeDasharray={circumference}
            strokeDashoffset={offset}
          />
        ) : null}
      </svg>
      <span className={ui.ringCenter}>{percent === null ? "—" : `${percent}%`}</span>
    </div>
  );
}

function ProgressStats({ view }: { view: DashboardView }) {
  return (
    <dl className={ui.progressStats}>
      <div>
        <dt>Done</dt>
        <dd>{view.progress.completed}</dd>
      </div>
      <div>
        <dt>Remaining</dt>
        <dd>{view.progress.remaining}</dd>
      </div>
      <div>
        <dt>Canceled</dt>
        <dd>{view.progress.canceled}</dd>
      </div>
    </dl>
  );
}

function ProgressNote({ canceled }: { canceled: number }) {
  return (
    <p className={ui.progressNote}>
      {canceled > 0
        ? `${canceled} canceled task${canceled === 1 ? " is" : "s are"} excluded from the total and percentage.`
        : "Canceled tasks are excluded from the total and percentage."}
    </p>
  );
}

function ProgressCard({ view }: { view: DashboardView }) {
  const { progress } = view;
  return (
    <section className={ui.progressCard} aria-labelledby="progress-title">
      <div className={ui.progressTop}>
        <div>
          <p className={ui.eyebrow} id="progress-title">
            Task progress
          </p>
          <p className={ui.progressBig}>{view.progressPercentLabel}</p>
          <p className={ui.progressSummary}>{view.progressSummary}</p>
        </div>
        <ProgressRing percent={progress.percent} />
      </div>
      {view.hasTasks ? (
        <div
          className={ui.progressBar}
          role="progressbar"
          aria-label="Task progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress.percent ?? 0}
          aria-valuetext={view.progressAriaLabel}
        >
          <span
            className={ui.progressBarFill}
            style={{ width: `${progress.percent ?? 0}%` }}
          />
        </div>
      ) : null}
      <ProgressStats view={view} />
      <ProgressNote canceled={progress.canceled} />
    </section>
  );
}

export function DashboardOverview({ view }: { view: DashboardView }) {
  return (
    <div className={ui.overviewGrid}>
      <NextActionCard nextAction={view.nextAction} sourceRevision={view.sourceRevision} />
      <ProgressCard view={view} />
    </div>
  );
}
