"use client";

/**
 * Phases/tasks and milestones/success-measures cards. Tasks show their
 * committed status; canceled tasks stay visible but are marked as excluded
 * from progress. Everything here is read-only.
 */
import type { TaskStatus } from "@/lib/contracts";
import type {
  DashboardCriterionView,
  DashboardMilestoneView,
  DashboardPhaseView,
  DashboardTaskView,
  DashboardView,
} from "@/lib/amo-dashboard/view";
import {
  CheckCircleIcon,
  CircleIcon,
  ClockIcon,
  XCircleIcon,
} from "../amo-wizard/amo-ui";
import ui from "../amo-wizard/amo-ui.module.css";

function TaskStatusIcon({ status }: { status: TaskStatus }) {
  return (
    <span className={ui.taskStatusIcon} aria-hidden="true">
      {status === "done" ? (
        <CheckCircleIcon />
      ) : status === "doing" ? (
        <ClockIcon />
      ) : status === "canceled" ? (
        <XCircleIcon />
      ) : (
        <CircleIcon />
      )}
    </span>
  );
}

function PhaseHeader({ phase }: { phase: DashboardPhaseView }) {
  const tone =
    phase.status === "complete"
      ? ui.statusAccepted
      : phase.status === "in_progress"
        ? ui.statusPending
        : ui.statusNeutral;
  return (
    <div className={ui.dashPhaseHeader}>
      <div className={ui.dashPhaseTitleWrap}>
        <span className={ui.phasePosition}>Phase {phase.position}</span>
        <h3 id={`phase-${phase.id}`} className={ui.phaseTitle}>
          {phase.title}
        </h3>
      </div>
      <span className={`${ui.statusPill} ${tone}`}>{phase.statusLabel}</span>
    </div>
  );
}

function PhaseServices({ services }: { services: DashboardPhaseView["services"] }) {
  if (services.length === 0) return null;
  return (
    <div className={ui.tagRow}>
      {services.map((service) => (
        <span key={service.serviceId} className={ui.tag}>
          {service.name}
        </span>
      ))}
    </div>
  );
}

function TaskRow({ task }: { task: DashboardTaskView }) {
  const tone = task.isDone
    ? ui.taskDoneText
    : task.isCanceled
      ? ui.taskCanceledText
      : "";
  return (
    <li className={`${ui.dashTask} ${task.isCanceled ? ui.dashTaskCanceled : ""}`}>
      <TaskStatusIcon status={task.status} />
      <div className={ui.dashTaskBody}>
        <p className={ui.dashTaskTitle}>{task.title}</p>
        <p className={ui.dashTaskMeta}>
          <span className={tone}>{task.statusLabel}</span>
          {task.dueLabel ? ` · Due ${task.dueLabel}` : ""}
          {task.isCanceled ? " · excluded from progress" : ""}
        </p>
      </div>
    </li>
  );
}

function PhaseItem({ phase }: { phase: DashboardPhaseView }) {
  const target = phase.targetLabel ? `Target ${phase.targetLabel}` : "No target date";
  return (
    <li className={ui.dashPhase} aria-labelledby={`phase-${phase.id}`}>
      <PhaseHeader phase={phase} />
      <p className={ui.dashPhaseMeta}>
        {target} · {phase.progressSummary}
        {phase.progress.canceled > 0 ? ` · ${phase.progress.canceled} canceled` : ""}
      </p>
      <PhaseServices services={phase.services} />
      {phase.tasks.length > 0 ? (
        <ul className={ui.dashTaskList}>
          {phase.tasks.map((task) => (
            <TaskRow key={task.id} task={task} />
          ))}
        </ul>
      ) : (
        <p className={ui.mutedText}>No tasks in this phase.</p>
      )}
    </li>
  );
}

export function PhasesCard({ view }: { view: DashboardView }) {
  return (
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
          <PhaseItem key={phase.id} phase={phase} />
        ))}
      </ol>
    </section>
  );
}

function MilestoneList({ milestones }: { milestones: ReadonlyArray<DashboardMilestoneView> }) {
  return (
    <ul className={ui.dashList}>
      {milestones.map((milestone) => (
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
  );
}

function CriterionList({ criteria }: { criteria: ReadonlyArray<DashboardCriterionView> }) {
  return (
    <ul className={ui.dashList}>
      {criteria.map((criterion) => (
        <li key={criterion.id} className={ui.dashListItem}>
          <strong>{criterion.description}</strong>
          {criterion.metric ?? criterion.target ? (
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
  );
}

export function MilestonesCard({ view }: { view: DashboardView }) {
  return (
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
            <MilestoneList milestones={view.milestones} />
          ) : (
            <p className={ui.mutedText}>No milestones in this plan.</p>
          )}
        </div>
        <div>
          <h3 className={ui.subTitle}>Success measures</h3>
          {view.successCriteria.length > 0 ? (
            <CriterionList criteria={view.successCriteria} />
          ) : (
            <p className={ui.mutedText}>No success measures in this plan.</p>
          )}
        </div>
      </div>
    </section>
  );
}
