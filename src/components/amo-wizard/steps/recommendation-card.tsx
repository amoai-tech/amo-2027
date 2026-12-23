/* eslint-disable @typescript-eslint/no-unused-vars -- type-only callback parameter names (Codacy false positives) */
"use client";

/**
 * One proposed AI service with its rationale, scores and an explicit
 * accept/reject radio group. Proposals carry no decision; the card is
 * controlled by the step's decision map. Native radios give arrow-key
 * behaviour and the fieldset/legend binds each choice to its service.
 */
import type { RecommendationDecision, RecommendationDraft } from "@/lib/contracts";
import { getCatalogService, getServiceDisplay } from "@/lib/amo-wizard/catalog";
import { AlertIcon, CheckIcon, XCircleIcon } from "../amo-ui";
import { titleCase } from "./step-utils";
import ui from "../amo-ui.module.css";

function DecisionStatus({ decision }: { decision?: RecommendationDecision }) {
  if (decision === "accepted") {
    return <span className={`${ui.statusPill} ${ui.statusAccepted}`}>Accepted</span>;
  }
  if (decision === "rejected") {
    return <span className={`${ui.statusPill} ${ui.statusRejected}`}>Rejected</span>;
  }
  return <span className={`${ui.statusPill} ${ui.statusPending}`}>Decision needed</span>;
}

function RecommendationHeader({
  proposal,
  decision,
}: {
  proposal: RecommendationDraft;
  decision?: RecommendationDecision;
}) {
  const display = getServiceDisplay(proposal.serviceId);
  const entry = getCatalogService(proposal.serviceId);
  return (
    <div className={ui.recHeader}>
      <div className={ui.recTitleWrap}>
        <p className={ui.recKicker}>{entry ? "Proposed service" : "Service"}</p>
        <h2 id={`rec-${proposal.serviceId}-title`} className={ui.recTitle}>
          {display.name}
        </h2>
        <p className={ui.recSummary}>{display.summary}</p>
      </div>
      <DecisionStatus decision={decision} />
    </div>
  );
}

function RecommendationMeta({ proposal }: { proposal: RecommendationDraft }) {
  return (
    <div className={ui.metaRow}>
      <span className={ui.metaPill}>
        Impact <strong>{titleCase(proposal.impact)}</strong>
      </span>
      <span className={ui.metaPill}>
        Effort <strong>{titleCase(proposal.effort)}</strong>
      </span>
      <span className={ui.metaPill}>
        Readiness <strong>{titleCase(proposal.readiness)}</strong>
      </span>
    </div>
  );
}

function RecommendationBody({ proposal }: { proposal: RecommendationDraft }) {
  return (
    <div className={ui.recBody}>
      <div>
        <h3 className={ui.subTitle}>Why this fits</h3>
        <p className={ui.bodyText}>{proposal.rationale}</p>
      </div>
      <div>
        <h3 className={ui.subTitle}>Assumes</h3>
        <ul className={ui.bulletList}>
          {proposal.assumptions.map((assumption) => (
            <li key={assumption}>{assumption}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

type DecisionHandler = (serviceId: string, decision: RecommendationDecision) => void;

interface DecisionChoiceProps {
  proposal: RecommendationDraft;
  choice: RecommendationDecision;
  selected: boolean;
  onDecision: DecisionHandler;
}

function DecisionChoice({ proposal, choice, selected, onDecision }: DecisionChoiceProps) {
  const accepted = choice === "accepted";
  const tone = selected ? (accepted ? ui.decisionAccepted : ui.decisionRejected) : "";
  return (
    <label className={`${ui.decisionOption} ${tone}`}>
      <input
        type="radio"
        name={`decision-${proposal.serviceId}`}
        value={choice}
        checked={selected}
        onChange={() => {
          onDecision(proposal.serviceId, choice);
        }}
        className={ui.radioInput}
      />
      <span className={ui.decisionOptionText}>
        {accepted ? (
          <>
            <CheckIcon /> Accept
          </>
        ) : (
          <>
            <XCircleIcon /> Reject
          </>
        )}
      </span>
    </label>
  );
}

interface DecisionToggleProps {
  proposal: RecommendationDraft;
  decision?: RecommendationDecision;
  error?: string;
  onDecision: DecisionHandler;
}

function DecisionToggle({ proposal, decision, error, onDecision }: DecisionToggleProps) {
  const display = getServiceDisplay(proposal.serviceId);
  const errorId = `decision-${proposal.serviceId}-error`;
  return (
    <fieldset
      className={ui.decisionFieldset}
      aria-describedby={error ? errorId : undefined}
      aria-invalid={error ? true : undefined}
    >
      <legend className={ui.decisionLegend}>
        Decision for {display.name}
        <span className={ui.requiredTag}>Required</span>
      </legend>
      <div className={ui.decisionToggle}>
        <DecisionChoice
          proposal={proposal}
          choice="accepted"
          selected={decision === "accepted"}
          onDecision={onDecision}
        />
        <DecisionChoice
          proposal={proposal}
          choice="rejected"
          selected={decision === "rejected"}
          onDecision={onDecision}
        />
      </div>
      {error ? (
        <p id={errorId} className={ui.fieldError} role="alert">
          <AlertIcon className={ui.fieldErrorIcon} />
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

interface RecommendationCardProps {
  proposal: RecommendationDraft;
  decision?: RecommendationDecision;
  error?: string;
  onDecision: DecisionHandler;
}

export function RecommendationCard({ proposal, decision, error, onDecision }: RecommendationCardProps) {
  return (
    <article className={ui.recCard} aria-labelledby={`rec-${proposal.serviceId}-title`}>
      <RecommendationHeader proposal={proposal} decision={decision} />
      <RecommendationMeta proposal={proposal} />
      <RecommendationBody proposal={proposal} />
      <DecisionToggle
        proposal={proposal}
        decision={decision}
        error={error}
        onDecision={onDecision}
      />
    </article>
  );
}
