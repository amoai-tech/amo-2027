"use client";

/**
 * `/app/dashboard` — approved-project dashboard for the real-estate journey.
 *
 * Reads the committed project through the `DashboardDataSource` boundary
 * (`src/lib/amo-dashboard/data.ts`) and derives all display data with
 * `buildDashboardView` (`src/lib/amo-dashboard/view.ts`). Today the source is
 * the mock localStorage project written by the approval boundary; swapping it
 * for the authorized server query requires no UI changes. The page handles
 * loading, empty, ready and error states, and keeps rendering resilient with
 * an error boundary around the content.
 */
import { Component, useCallback, useEffect, useState, type ErrorInfo, type ReactNode } from "react";
import Link from "next/link";
import type { ApprovedProjectSnapshot } from "@/lib/contracts";
import {
  DashboardDataError,
  getDashboardSource,
  resetDemoData,
  type DashboardDataSource,
} from "@/lib/amo-dashboard/data";
import { buildDashboardView, type DashboardView } from "@/lib/amo-dashboard/view";
import {
  AlertIcon,
  AmoShell,
  ArrowRightIcon,
  CheckCircleIcon,
  CircleIcon,
  ClockIcon,
  FlagIcon,
  InfoIcon,
  XCircleIcon,
} from "../amo-wizard/amo-ui";
import ui from "../amo-wizard/amo-ui.module.css";

type DashboardState =
  | { status: "loading" }
  | { status: "empty" }
  | { status: "error"; message: string; code: string | null }
  | { status: "ready"; project: ApprovedProjectSnapshot };

function levelClass(level: "low" | "medium" | "high"): string {
  if (level === "high") return ui.levelHigh;
  if (level === "medium") return ui.levelMedium;
  return ui.levelLow;
}

function severityClass(severity: "low" | "medium" | "high"): string {
  if (severity === "high") return ui.severityHigh;
  if (severity === "medium") return ui.severityMedium;
  return ui.severityLow;
}

function useDashboardProject(source?: DashboardDataSource) {
  const [state, setState] = useState<DashboardState>({ status: "loading" });
  const [nonce, setNonce] = useState(0);
  const retry = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    const dataSource = source ?? getDashboardSource();
    setState({ status: "loading" });
    (async () => {
      try {
        const project = await dataSource.loadProject();
        if (cancelled) return;
        setState(project ? { status: "ready", project } : { status: "empty" });
      } catch (error) {
        if (cancelled) return;
        const code = error instanceof DashboardDataError ? error.code : null;
        const message =
          error instanceof Error && error.message.trim() !== ""
            ? error.message
            : "The project could not be loaded. Please try again.";
        setState({ status: "error", message, code });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [source, nonce]);

  return { state, retry };
}

/** Last-resort UI boundary: a render bug in a server row must not blank the page. */
class DashboardErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Keep the diagnostic in the console for local debugging; do not surface internals in the UI.
    console.error("Dashboard render failed", error, info);
  }

  render() {
    if (this.state.failed) {
      return (
        <div className={ui.stateCard} role="alert">
          <span className={ui.stateIcon} aria-hidden="true">
            <AlertIcon />
          </span>
          <p className={ui.eyebrow}>Dashboard</p>
          <h1 className={ui.stateTitle}>We could not display this project</h1>
          <p className={ui.stateText}>
            The saved project loaded but could not be rendered. Try again, or open the wizard to
            start a new plan.
          </p>
          <div className={ui.actionsRow}>
            <button
              type="button"
              className={ui.primaryButton}
              onClick={() => this.setState({ failed: false })}
            >
              Try again
            </button>
            <Link href="/wizard" className={ui.secondaryButton}>
              Open wizard
            </Link>
          </div>
          <p className={ui.stateFinePrint}>
            Demo data is stored in this browser only. No server data was changed.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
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

function DashboardSkeleton() {
  return (
    <div className={ui.dashboardWrap} aria-busy="true">
      <div className={ui.srOnly} role="status" aria-live="polite">
        Loading your approved project…
      </div>
      <div className={ui.skeletonHero} aria-hidden="true">
        <span className={`${ui.skeletonLine} ${ui.skShort}`} />
        <span className={`${ui.skeletonLine} ${ui.skTitle}`} />
        <span className={`${ui.skeletonLine} ${ui.skMedium}`} />
      </div>
      <div className={ui.overviewGrid} aria-hidden="true">
        <div className={`${ui.skeletonCard} ${ui.skTall}`} />
        <div className={`${ui.skeletonCard} ${ui.skTall}`} />
      </div>
      <div className={ui.contentGrid} aria-hidden="true">
        <div className={ui.columnMain}>
          <div className={`${ui.skeletonCard} ${ui.skTall}`} />
          <div className={`${ui.skeletonCard} ${ui.skTall}`} />
        </div>
        <div className={ui.columnSide}>
          <div className={`${ui.skeletonCard} ${ui.skMedium}`} />
          <div className={`${ui.skeletonCard} ${ui.skMedium}`} />
        </div>
      </div>
    </div>
  );
}

function DashboardViewContent({ view }: { view: DashboardView }) {
  return (
    <>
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

      <div className={ui.overviewGrid}>
        <section className={ui.nextActionCard} aria-labelledby="next-action-title">
          <span className={ui.nextActionIcon} aria-hidden="true">
            <FlagIcon />
          </span>
          <div>
            <p className={ui.eyebrow} id="next-action-title">
              Next action
            </p>
            <p className={ui.nextActionText}>{view.nextAction}</p>
            <p className={ui.nextActionMeta}>
              From your approved brief at revision {view.sourceRevision}. Continue in the wizard to
              adjust the plan.
            </p>
          </div>
        </section>

        <section className={ui.progressCard} aria-labelledby="progress-title">
          <div className={ui.progressTop}>
            <div>
              <p className={ui.eyebrow} id="progress-title">
                Task progress
              </p>
              <p className={ui.progressBig}>{view.progressPercentLabel}</p>
              <p className={ui.progressSummary}>{view.progressSummary}</p>
            </div>
            <ProgressRing percent={view.progress.percent} />
          </div>
          {view.hasTasks ? (
            <div
              className={ui.progressBar}
              role="progressbar"
              aria-label="Task progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={view.progress.percent ?? 0}
              aria-valuetext={view.progressAriaLabel}
            >
              <span
                className={ui.progressBarFill}
                style={{ width: `${view.progress.percent ?? 0}%` }}
              />
            </div>
          ) : null}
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
          <p className={ui.progressNote}>
            {view.progress.canceled > 0
              ? `${view.progress.canceled} canceled task${view.progress.canceled === 1 ? " is" : "s are"} excluded from the total and percentage.`
              : "Canceled tasks are excluded from the total and percentage."}
          </p>
        </section>
      </div>

      <div className={ui.contentGrid}>
        <div className={ui.columnMain}>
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
            {view.assumptions.length > 0 ? (
              <>
                <h3 className={ui.subTitle}>Assumptions</h3>
                <ul className={ui.bulletList}>
                  {view.assumptions.map((assumption) => (
                    <li key={assumption}>{assumption}</li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>

          <section className={ui.dashCard} aria-labelledby="phases-title">
            <header className={ui.dashCardHeader}>
              <div>
                <p className={ui.eyebrow}>Roadmap</p>
                <h2 id="phases-title" className={ui.dashCardTitle}>
                  Phases &amp; tasks
                </h2>
              </div>
              <p className={ui.dashCardMeta}>
                {view.progressSummary}
                {view.progress.canceled > 0 ? ` · ${view.progress.canceled} canceled excluded` : ""}
              </p>
            </header>
            <ol className={ui.dashPhaseList}>
              {view.phases.map((phase) => (
                <li key={phase.id} className={ui.dashPhase} aria-labelledby={`phase-${phase.id}`}>
                  <div className={ui.dashPhaseHeader}>
                    <div className={ui.dashPhaseTitleWrap}>
                      <span className={ui.phasePosition}>Phase {phase.position}</span>
                      <h3 id={`phase-${phase.id}`} className={ui.phaseTitle}>
                        {phase.title}
                      </h3>
                    </div>
                    <span
                      className={`${ui.statusPill} ${
                        phase.status === "complete"
                          ? ui.statusAccepted
                          : phase.status === "in_progress"
                            ? ui.statusPending
                            : ui.statusNeutral
                      }`}
                    >
                      {phase.statusLabel}
                    </span>
                  </div>
                  <p className={ui.dashPhaseMeta}>
                    {phase.targetLabel ? `Target ${phase.targetLabel}` : "No target date"} ·{" "}
                    {phase.progressSummary}
                    {phase.progress.canceled > 0 ? ` · ${phase.progress.canceled} canceled` : ""}
                  </p>
                  {phase.services.length > 0 ? (
                    <div className={ui.tagRow}>
                      {phase.services.map((service) => (
                        <span key={service.serviceId} className={ui.tag}>
                          {service.name}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {phase.tasks.length > 0 ? (
                    <ul className={ui.dashTaskList}>
                      {phase.tasks.map((task) => (
                        <li
                          key={task.id}
                          className={`${ui.dashTask} ${task.isCanceled ? ui.dashTaskCanceled : ""}`}
                        >
                          <span className={ui.taskStatusIcon} aria-hidden="true">
                            {task.status === "done" ? (
                              <CheckCircleIcon />
                            ) : task.status === "doing" ? (
                              <ClockIcon />
                            ) : task.status === "canceled" ? (
                              <XCircleIcon />
                            ) : (
                              <CircleIcon />
                            )}
                          </span>
                          <div className={ui.dashTaskBody}>
                            <p className={ui.dashTaskTitle}>{task.title}</p>
                            <p className={ui.dashTaskMeta}>
                              <span
                                className={
                                  task.isDone
                                    ? ui.taskDoneText
                                    : task.isCanceled
                                      ? ui.taskCanceledText
                                      : ""
                                }
                              >
                                {task.statusLabel}
                              </span>
                              {task.dueLabel ? ` · Due ${task.dueLabel}` : ""}
                              {task.isCanceled ? " · excluded from progress" : ""}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className={ui.mutedText}>No tasks in this phase.</p>
                  )}
                </li>
              ))}
            </ol>
          </section>

          <section className={ui.dashCard} aria-labelledby="milestones-title">
            <header className={ui.dashCardHeader}>
              <div>
                <p className={ui.eyebrow}>Checkpoints</p>
                <h2 id="milestones-title" className={ui.dashCardTitle}>
                  Milestones &amp; success measures
                </h2>
              </div>
            </header>
            <div className={ui.scopeGrid}>
              <div>
                <h3 className={ui.subTitle}>Milestones</h3>
                {view.milestones.length > 0 ? (
                  <ul className={ui.dashList}>
                    {view.milestones.map((milestone) => (
                      <li key={milestone.id} className={ui.dashListItem}>
                        <strong>{milestone.title}</strong>
                        <span className={ui.dashListMeta}>
                          {milestone.targetLabel ? `Target ${milestone.targetLabel}` : "No target date"}
                          {milestone.phaseTitle ? ` · ${milestone.phaseTitle}` : ""}
                        </span>
                        {milestone.description ? (
                          <span className={ui.dashListText}>{milestone.description}</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={ui.mutedText}>No milestones in this plan.</p>
                )}
              </div>
              <div>
                <h3 className={ui.subTitle}>Success measures</h3>
                {view.successCriteria.length > 0 ? (
                  <ul className={ui.dashList}>
                    {view.successCriteria.map((criterion) => (
                      <li key={criterion.id} className={ui.dashListItem}>
                        <strong>{criterion.description}</strong>
                        {criterion.metric || criterion.target ? (
                          <span className={ui.dashListMeta}>
                            {[criterion.metric, criterion.target].filter(Boolean).join(": ")}
                          </span>
                        ) : null}
                        {criterion.serviceName ? (
                          <span className={ui.dashListText}>{criterion.serviceName}</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={ui.mutedText}>No success measures in this plan.</p>
                )}
              </div>
            </div>
          </section>
        </div>

        <div className={ui.columnSide}>
          <section className={ui.dashCard} aria-labelledby="services-title">
            <header className={ui.dashCardHeader}>
              <div>
                <p className={ui.eyebrow}>Selected services</p>
                <h2 id="services-title" className={ui.dashCardTitle}>
                  What you approved
                </h2>
              </div>
            </header>
            {view.selectedServices.length > 0 ? (
              <ul className={ui.serviceList}>
                {view.selectedServices.map((service, index) => (
                  <li key={service.serviceId} className={ui.serviceItem}>
                    <span className={ui.serviceNumber} aria-hidden="true">
                      {index + 1}
                    </span>
                    <div>
                      <p className={ui.serviceName}>{service.name}</p>
                      {service.summary ? (
                        <p className={ui.serviceSummary}>{service.summary}</p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={ui.mutedText}>No services were selected.</p>
            )}
          </section>

          <section className={ui.dashCard} aria-labelledby="readiness-title">
            <header className={ui.dashCardHeader}>
              <div>
                <p className={ui.eyebrow}>Readiness</p>
                <h2 id="readiness-title" className={ui.dashCardTitle}>
                  Risks &amp; prerequisites
                </h2>
              </div>
              <span className={`${ui.levelChip} ${levelClass(view.readiness.level)}`}>
                {view.readiness.levelLabel}
              </span>
            </header>
            <p className={ui.bodyText}>{view.readiness.rationale}</p>
            {view.readiness.prerequisites.length > 0 ? (
              <>
                <h3 className={ui.subTitle}>Prerequisites</h3>
                <ul className={ui.bulletList}>
                  {view.readiness.prerequisites.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </>
            ) : null}
            {view.readiness.risks.length > 0 ? (
              <>
                <h3 className={ui.subTitle}>Risks</h3>
                <ul className={ui.dashList}>
                  {view.readiness.risks.map((risk) => (
                    <li key={risk.description} className={ui.dashListItem}>
                      <span className={`${ui.severityChip} ${severityClass(risk.severity)}`}>
                        {risk.severityLabel}
                      </span>
                      <span className={ui.dashListText}>{risk.description}</span>
                      {risk.mitigation ? (
                        <span className={ui.dashListMeta}>Mitigation: {risk.mitigation}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>
        </div>
      </div>

      <p className={ui.dashboardFootnote}>
        <InfoIcon className={ui.noteIcon} />
        <span>
          Demo project: one task is marked done and one canceled by the mock approval boundary so
          the progress rule (canceled tasks excluded) is visible. Canceled tasks stay in the list
          with their status. Replace the mock data source with the authorized project query to show
          real task progress.
        </span>
      </p>
    </>
  );
}

export function DashboardApp({ source }: { source?: DashboardDataSource } = {}) {
  const { state, retry } = useDashboardProject(source);
  const [resetError, setResetError] = useState<string | null>(null);
  const [content, setContent] = useState<{ projectId: string; view: DashboardView } | null>(null);

  useEffect(() => {
    if (state.status !== "ready") {
      setContent(null);
      return;
    }
    try {
      setContent({ projectId: state.project.id, view: buildDashboardView(state.project) });
    } catch (error) {
      // A view-model failure is surfaced through the error boundary/try-again
      // path rather than a blank page. The boundary catches render errors; this
      // catches derivation errors before render.
      console.error("Dashboard view derivation failed", error);
      setContent(null);
    }
  }, [state]);

  const resetAndRetry = useCallback(() => {
    setResetError(null);
    try {
      resetDemoData();
      retry();
    } catch (error) {
      setResetError(
        error instanceof Error && error.message.trim() !== ""
          ? error.message
          : "The demo data could not be reset.",
      );
    }
  }, [retry]);

  return (
    <AmoShell active="dashboard">
      <div className={ui.dashboardWrap}>
        {state.status === "loading" ? <DashboardSkeleton /> : null}

        {state.status === "empty" ? (
          <div className={ui.stateCard}>
            <span className={ui.stateIcon} aria-hidden="true">
              <FlagIcon />
            </span>
            <p className={ui.eyebrow}>Dashboard</p>
            <h1 className={ui.stateTitle}>No approved project yet</h1>
            <p className={ui.stateText}>
              Approve a plan in the wizard and it will appear here with its brief, roadmap,
              selected services and task progress. Nothing is shown until a project is committed.
            </p>
            <div className={ui.actionsRow}>
              <Link href="/wizard" className={ui.primaryButton}>
                Continue in wizard <ArrowRightIcon />
              </Link>
            </div>
            <p className={ui.stateFinePrint}>
              Already have a saved draft? The wizard picks up where you left off. This demo stores
              data in this browser only — no server is connected.
            </p>
          </div>
        ) : null}

        {state.status === "error" ? (
          <div className={ui.stateCard} role="alert">
            <span className={ui.stateIcon} aria-hidden="true">
              <AlertIcon />
            </span>
            <p className={ui.eyebrow}>Dashboard</p>
            <h1 className={ui.stateTitle}>We could not load your project</h1>
            <p className={ui.stateText}>{state.message}</p>
            {resetError ? (
              <p className={ui.fieldError} role="alert">
                <AlertIcon className={ui.fieldErrorIcon} />
                {resetError}
              </p>
            ) : null}
            <div className={ui.actionsRow}>
              <button type="button" className={ui.primaryButton} onClick={retry}>
                Try again
              </button>
              {state.code === "CORRUPT_PROJECT" ? (
                <button type="button" className={ui.secondaryButton} onClick={resetAndRetry}>
                  Reset demo data
                </button>
              ) : null}
              <Link href="/wizard" className={ui.secondaryButton}>
                Open wizard
              </Link>
            </div>
            <p className={ui.stateFinePrint}>
              If the saved demo data is damaged, resetting clears the demo draft and project in
              this browser. No server data is touched.
            </p>
          </div>
        ) : null}

        {state.status === "ready" && content ? (
          <DashboardErrorBoundary>
            <DashboardViewContent view={content.view} />
          </DashboardErrorBoundary>
        ) : null}

        {state.status === "ready" && !content ? (
          <div className={ui.stateCard} role="alert">
            <span className={ui.stateIcon} aria-hidden="true">
              <AlertIcon />
            </span>
            <p className={ui.eyebrow}>Dashboard</p>
            <h1 className={ui.stateTitle}>We could not display this project</h1>
            <p className={ui.stateText}>
              The saved project loaded but its summary could not be prepared. Try again, or open
              the wizard to start a new plan.
            </p>
            <div className={ui.actionsRow}>
              <button type="button" className={ui.primaryButton} onClick={retry}>
                Try again
              </button>
              <Link href="/wizard" className={ui.secondaryButton}>
                Open wizard
              </Link>
            </div>
          </div>
        ) : null}
      </div>
    </AmoShell>
  );
}
