"use client";

/**
 * Read-only presentation of a strategy brief: executive summary, readiness,
 * selected services, phased roadmap, milestones/success measures and
 * assumptions. Shared by the Step 4 preview and review states.
 */
import type { StrategyBrief } from "@/lib/contracts";
import { getServiceDisplay } from "@/lib/amo-wizard/catalog";
import { formatIsoDate } from "@/lib/amo-wizard/format";
import { FlagIcon } from "../amo-ui";
import { RoadmapPhases } from "./roadmap-phases";
import { levelClass, levelLabel, titleCase } from "./step-utils";
import ui from "../amo-ui.module.css";

function ExecutiveSummarySection({ brief }: { brief: StrategyBrief }) {
  return (
    <section className={ui.briefSection} aria-labelledby="brief-summary">
      <h2 id="brief-summary" className={ui.sectionTitle}>
        Executive summary
      </h2>
      <p className={ui.bodyText}>{brief.executiveSummary}</p>
      <div className={ui.callout}>
        <FlagIcon className={ui.calloutIcon} />
        <div>
          <p className={ui.calloutLabel}>Next action</p>
          <p className={ui.calloutText}>{brief.nextAction}</p>
        </div>
      </div>
    </section>
  );
}

function ScopeLists({ brief }: { brief: StrategyBrief }) {
  return (
    <div className={ui.grid2}>
      <div>
        <h3 className={ui.subTitle}>In scope</h3>
        <ul className={ui.bulletList}>
          {brief.readiness.scope.included.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className={ui.subTitle}>Not in scope</h3>
        <ul className={ui.bulletList}>
          {brief.readiness.scope.excluded.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function ReadinessSection({ brief }: { brief: StrategyBrief }) {
  const { readiness } = brief;
  return (
    <section className={ui.briefSection} aria-labelledby="brief-readiness">
      <div className={ui.readinessHeader}>
        <h2 id="brief-readiness" className={ui.sectionTitle}>
          Readiness
        </h2>
        <span className={`${ui.levelChip} ${levelClass(readiness.level)}`}>
          {levelLabel(readiness.level)} readiness
        </span>
      </div>
      <p className={ui.bodyText}>{readiness.rationale}</p>
      <div className={ui.grid2}>
        <div>
          <h3 className={ui.subTitle}>Prerequisites</h3>
          <ul className={ui.bulletList}>
            {readiness.prerequisites.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className={ui.subTitle}>Risks and mitigations</h3>
          <ul className={ui.bulletList}>
            {readiness.risks.map((risk) => (
              <li key={risk.description}>
                <strong>{titleCase(risk.severity)}:</strong> {risk.description}
                {risk.mitigation ? (
                  <span className={ui.mutedText}> Mitigation: {risk.mitigation}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <ScopeLists brief={brief} />
    </section>
  );
}

function SelectedServicesSection({ brief }: { brief: StrategyBrief }) {
  return (
    <section className={ui.briefSection} aria-labelledby="brief-services">
      <h2 id="brief-services" className={ui.sectionTitle}>
        Selected services
      </h2>
      <ul className={ui.bulletList}>
        {brief.selectedServiceIds.map((serviceId) => {
          const display = getServiceDisplay(serviceId);
          return (
            <li key={serviceId}>
              <strong>{display.name}</strong>
              {display.summary ? (
                <span className={ui.mutedText}> — {display.summary}</span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function MilestoneList({ brief }: { brief: StrategyBrief }) {
  return (
    <ul className={ui.bulletList}>
      {brief.roadmap.milestones.map((milestone) => {
        const target = formatIsoDate(milestone.targetDate);
        return (
          <li key={milestone.id}>
            <strong>{milestone.title}</strong>
            {target ? ` · ${target}` : ""}
            {milestone.description ? (
              <span className={ui.mutedText}> — {milestone.description}</span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function CriterionList({ brief }: { brief: StrategyBrief }) {
  return (
    <ul className={ui.bulletList}>
      {brief.roadmap.successCriteria.map((criterion) => (
        <li key={criterion.id}>
          {criterion.description}
          {criterion.metric ? (
            <span className={ui.mutedText}>
              {" "}
              ({criterion.metric}
              {criterion.target ? `: ${criterion.target}` : ""})
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function MilestonesSection({ brief }: { brief: StrategyBrief }) {
  return (
    <section className={ui.briefSection} aria-labelledby="brief-milestones">
      <h2 id="brief-milestones" className={ui.sectionTitle}>
        Milestones and success measures
      </h2>
      <div className={ui.grid2}>
        <div>
          <h3 className={ui.subTitle}>Milestones</h3>
          <MilestoneList brief={brief} />
        </div>
        <div>
          <h3 className={ui.subTitle}>Success measures</h3>
          <CriterionList brief={brief} />
        </div>
      </div>
    </section>
  );
}

function AssumptionsSection({ brief }: { brief: StrategyBrief }) {
  return (
    <section className={ui.briefSection} aria-labelledby="brief-assumptions">
      <h2 id="brief-assumptions" className={ui.sectionTitle}>
        Assumptions
      </h2>
      <ul className={ui.bulletList}>
        {brief.assumptions.map((assumption) => (
          <li key={assumption}>{assumption}</li>
        ))}
      </ul>
    </section>
  );
}

function RoadmapSection({ brief }: { brief: StrategyBrief }) {
  return (
    <section className={ui.briefSection} aria-labelledby="brief-roadmap">
      <h2 id="brief-roadmap" className={ui.sectionTitle}>
        Phased roadmap
      </h2>
      <RoadmapPhases brief={brief} />
    </section>
  );
}

export function StrategyPreview({ brief }: { brief: StrategyBrief }) {
  return (
    <div className={ui.brief}>
      <ExecutiveSummarySection brief={brief} />
      <ReadinessSection brief={brief} />
      <SelectedServicesSection brief={brief} />
      <RoadmapSection brief={brief} />
      <MilestonesSection brief={brief} />
      <AssumptionsSection brief={brief} />
    </div>
  );
}
