"use client";

/** Read-only phased roadmap used by the Strategy brief and the Launch handoff. */
import type { RoadmapPhase, RoadmapTask, StrategyBrief } from "@/lib/contracts";
import { getServiceDisplay } from "@/lib/amo-wizard/catalog";
import { formatIsoDate } from "@/lib/amo-wizard/format";
import ui from "../amo-ui.module.css";

function RoadmapTaskRow({ task }: { task: RoadmapTask }) {
  const due = formatIsoDate(task.dueDate);
  return (
    <li className={ui.taskItem}>
      <span className={ui.taskNumber} aria-hidden="true">
        {task.position}
      </span>
      <span className={ui.taskTitle}>{task.title}</span>
      {due ? <span className={ui.taskDue}>Due {due}</span> : null}
    </li>
  );
}

function RoadmapPhaseCard({
  phase,
  showServices,
}: {
  phase: RoadmapPhase;
  showServices: boolean;
}) {
  const target = formatIsoDate(phase.targetDate);
  const services = (phase.serviceIds ?? [])
    .map((serviceId) => getServiceDisplay(serviceId).name)
    .join(", ");
  return (
    <li className={ui.phaseCard}>
      <div className={ui.phaseHeader}>
        <span className={ui.phasePosition}>Phase {phase.position}</span>
        <h3 className={ui.phaseTitle}>{phase.title}</h3>
        {target ? <span className={ui.phaseTarget}>Target {target}</span> : null}
      </div>
      {showServices && services !== "" ? (
        <p className={ui.phaseServices}>Services: {services}</p>
      ) : null}
      <ol className={ui.taskList}>
        {phase.tasks.map((task) => (
          <RoadmapTaskRow key={task.id} task={task} />
        ))}
      </ol>
    </li>
  );
}

export function RoadmapPhases({
  brief,
  showServices = true,
}: {
  brief: StrategyBrief;
  showServices?: boolean;
}) {
  return (
    <ol className={ui.roadmapList}>
      {brief.roadmap.phases.map((phase) => (
        <RoadmapPhaseCard key={phase.id} phase={phase} showServices={showServices} />
      ))}
    </ol>
  );
}
