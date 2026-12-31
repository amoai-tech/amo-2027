"use client";

/** Side column: selected services and readiness (prerequisites + risks). */
import type { DashboardView, DashboardRiskView } from "@/lib/amo-dashboard/view";
import ui from "../amo-wizard/amo-ui.module.css";

function levelClass(level: "low" | "medium" | "high"): string {
  switch (level) {
    case "high":
      return ui.levelHigh;
    case "medium":
      return ui.levelMedium;
    case "low":
      return ui.levelLow;
  }
}

function severityClass(severity: "low" | "medium" | "high"): string {
  switch (severity) {
    case "high":
      return ui.severityHigh;
    case "medium":
      return ui.severityMedium;
    case "low":
      return ui.severityLow;
  }
}

function PrerequisiteList({ prerequisites }: { prerequisites: ReadonlyArray<string> }) {
  if (prerequisites.length === 0) return null;
  return (
    <>
      <h3 className={ui.subTitle}>Prerequisites</h3>
      <ul className={ui.bulletList}>
        {prerequisites.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </>
  );
}

function RiskItem({ risk }: { risk: DashboardRiskView }) {
  return (
    <li className={ui.dashListItem}>
      <span className={`${ui.severityChip} ${severityClass(risk.severity)}`}>
        {risk.severityLabel}
      </span>
      <span className={ui.dashListText}>{risk.description}</span>
      {risk.mitigation ? (
        <span className={ui.dashListMeta}>Mitigation: {risk.mitigation}</span>
      ) : null}
    </li>
  );
}

function RiskList({ risks }: { risks: ReadonlyArray<DashboardRiskView> }) {
  if (risks.length === 0) return null;
  return (
    <>
      <h3 className={ui.subTitle}>Risks</h3>
      <ul className={ui.dashList}>
        {risks.map((risk) => (
          <RiskItem key={risk.description} risk={risk} />
        ))}
      </ul>
    </>
  );
}

export function ServicesCard({ view }: { view: DashboardView }) {
  return (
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
                {service.summary ? <p className={ui.serviceSummary}>{service.summary}</p> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className={ui.mutedText}>No services were selected.</p>
      )}
    </section>
  );
}

export function ReadinessCard({ view }: { view: DashboardView }) {
  const { readiness } = view;
  return (
    <section className={ui.dashCard} aria-labelledby="readiness-title">
      <header className={ui.dashCardHeader}>
        <div>
          <p className={ui.eyebrow}>Readiness</p>
          <h2 id="readiness-title" className={ui.dashCardTitle}>
            Risks &amp; prerequisites
          </h2>
        </div>
        <span className={`${ui.levelChip} ${levelClass(readiness.level)}`}>
          {readiness.levelLabel}
        </span>
      </header>
      <p className={ui.bodyText}>{readiness.rationale}</p>
      <PrerequisiteList prerequisites={readiness.prerequisites} />
      <RiskList risks={readiness.risks} />
    </section>
  );
}
