"use client";

/**
 * AMO 2027 wizard — the four data stages plus the Launch handoff.
 *
 * Each step renders an accessible form (or a review panel for Launch) and
 * reports contract-valid answers upward through `onSubmit` / `onApprove`.
 * Steps never create a project and never persist directly: the controller in
 * `wizard-app.tsx` owns the gateway calls. Launch only calls `onApprove`,
 * which is wired to the isolated approval boundary.
 */
import { useRef, useState, type FormEvent, type RefObject } from "react";
import type {
  BusinessProfile,
  Diagnostics,
  RecommendationDraft,
  RecommendationSet,
  StrategyBrief,
  WizardDraft,
} from "@/lib/contracts";
import {
  BUDGET_CURRENCIES,
  DEMO_BUSINESS_CONTEXT,
  OPTIONAL_READINESS_OPTIONS,
  READINESS_LEVEL_OPTIONS,
  budgetPreview,
  businessContextToForm,
  createDemoDiagnosticsForm,
  diagnosticsToForm,
  validateBusinessContext,
  validateDiagnostics,
  type BusinessContextFormValues,
  type DiagnosticsFormValues,
} from "@/lib/amo-wizard/forms";
import {
  buildRecommendationSet,
  type RecommendationDecisions,
} from "@/lib/amo-wizard/recommendations";
import { getCatalogService, getServiceDisplay } from "@/lib/amo-wizard/catalog";
import { formatIsoDate } from "@/lib/amo-wizard/format";
import { makeProjectName } from "@/lib/amo-wizard/approval";
import type { FormErrors } from "@/lib/amo-wizard/errors";
import {
  AlertIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckCircleIcon,
  CheckIcon,
  FlagIcon,
  InfoIcon,
  XCircleIcon,
} from "./amo-ui";
import {
  ErrorSummary,
  SelectField,
  StepActions,
  TextAreaField,
  TextField,
} from "./form-controls";
import ui from "./amo-ui.module.css";

function focusSummary(ref: RefObject<HTMLDivElement | null>) {
  if (typeof window === "undefined") return;
  window.requestAnimationFrame(() => ref.current?.focus());
}

function levelClass(level: "low" | "medium" | "high"): string {
  if (level === "high") return ui.levelHigh;
  if (level === "medium") return ui.levelMedium;
  return ui.levelLow;
}

function levelLabel(level: "low" | "medium" | "high"): string {
  return level.charAt(0).toUpperCase() + level.slice(1);
}

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

// ---------------------------------------------------------------------------
// Step 1 — Business context
// ---------------------------------------------------------------------------

export function BusinessContextStep({
  initial,
  busy,
  onBack,
  onSubmit,
}: {
  initial: BusinessProfile | null;
  busy: boolean;
  onBack?: () => void;
  onSubmit: (profile: BusinessProfile) => void;
}) {
  const [values, setValues] = useState<BusinessContextFormValues>(() =>
    initial ? businessContextToForm(initial) : { ...DEMO_BUSINESS_CONTEXT },
  );
  const [errors, setErrors] = useState<FormErrors>({});
  const summaryRef = useRef<HTMLDivElement>(null);

  const update = (key: keyof BusinessContextFormValues) => (value: string) =>
    setValues((previous) => ({ ...previous, [key]: value }));

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const result = validateBusinessContext(values);
    setErrors(result.errors);
    if (!result.profile) {
      focusSummary(summaryRef);
      return;
    }
    onSubmit(result.profile);
  }

  return (
    <form className={ui.form} onSubmit={handleSubmit} noValidate>
      <ErrorSummary errors={errors} summaryRef={summaryRef} />
      <p className={ui.infoNote}>
        <InfoIcon className={ui.noteIcon} />
        <span>
          Manual entry mode — website research is not connected in this demo, so every field you
          fill is marked as confirmed. Leave an optional field blank to record it as an open
          question instead of guessing.
        </span>
      </p>

      <section className={ui.section} aria-labelledby="s1-basics">
        <h2 id="s1-basics" className={ui.sectionTitle}>
          Agency basics
        </h2>
        <div className={ui.grid2}>
          <TextField
            id="companyName"
            name="companyName"
            label="Agency name"
            value={values.companyName}
            onChange={update("companyName")}
            error={errors.companyName}
            hint="The name your clients know you by."
            autoComplete="organization"
            required
          />
          <TextField
            id="industry"
            name="industry"
            label="Industry"
            value={values.industry}
            onChange={update("industry")}
            error={errors.industry}
            hint="For example: Residential real estate agency."
            optional
          />
        </div>
        <TextField
          id="website"
          name="website"
          label="Website"
          type="url"
          inputMode="url"
          value={values.website}
          onChange={update("website")}
          error={errors.website}
          hint="Public https:// address. Leave blank if unknown."
          placeholder="https://youragency.ca"
          autoComplete="url"
          optional
        />
        <TextAreaField
          id="description"
          name="description"
          label="What the agency does"
          value={values.description}
          onChange={update("description")}
          error={errors.description}
          hint="A sentence or two about who you serve."
          rows={2}
          optional
        />
      </section>

      <section className={ui.section} aria-labelledby="s1-offer">
        <h2 id="s1-offer" className={ui.sectionTitle}>
          What you do and who you serve
        </h2>
        <p className={ui.sectionHint}>
          One item per line. Leave a field blank if it is not confirmed yet — we will record it as
          an open question.
        </p>
        <div className={ui.grid3}>
          <TextAreaField
            id="offerings"
            name="offerings"
            label="Services offered"
            value={values.offerings}
            onChange={update("offerings")}
            error={errors.offerings}
            hint="One per line."
            rows={3}
            optional
          />
          <TextAreaField
            id="segments"
            name="segments"
            label="Client segments"
            value={values.segments}
            onChange={update("segments")}
            error={errors.segments}
            hint="One per line."
            rows={3}
            optional
          />
          <TextAreaField
            id="geography"
            name="geography"
            label="Service areas"
            value={values.geography}
            onChange={update("geography")}
            error={errors.geography}
            hint="One per line."
            rows={3}
            optional
          />
        </div>
      </section>

      <section className={ui.section} aria-labelledby="s1-goals">
        <h2 id="s1-goals" className={ui.sectionTitle}>
          Goals for the next 12 months
        </h2>
        <TextAreaField
          id="objectives"
          name="objectives"
          label="What should improve?"
          value={values.objectives}
          onChange={update("objectives")}
          error={errors.objectives}
          hint="One goal per line. These seed the diagnostics stage."
          rows={3}
          optional
        />
      </section>

      <StepActions
        busy={busy}
        busyLabel="Saving…"
        submitLabel="Save & continue"
        onBack={onBack}
        note="Step 1 of 4 saved to this browser's draft store through the wizard boundary."
      />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Step 2 — Diagnostics
// ---------------------------------------------------------------------------

const CURRENCY_OPTIONS = BUDGET_CURRENCIES.map((currency) => ({
  value: currency,
  label: currency,
}));

export function DiagnosticsStep({
  initial,
  profile,
  busy,
  onBack,
  onSubmit,
}: {
  initial: Diagnostics | null;
  profile: BusinessProfile | null;
  busy: boolean;
  onBack?: () => void;
  onSubmit: (diagnostics: Diagnostics) => void;
}) {
  const [values, setValues] = useState<DiagnosticsFormValues>(() =>
    initial ? diagnosticsToForm(initial) : createDemoDiagnosticsForm(profile),
  );
  const [errors, setErrors] = useState<FormErrors>({});
  const summaryRef = useRef<HTMLDivElement>(null);

  function update<K extends keyof DiagnosticsFormValues>(key: K, value: DiagnosticsFormValues[K]) {
    setValues((previous) => ({ ...previous, [key]: value }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const result = validateDiagnostics(values);
    setErrors(result.errors);
    if (!result.diagnostics) {
      focusSummary(summaryRef);
      return;
    }
    onSubmit(result.diagnostics);
  }

  const preview = budgetPreview(values);

  return (
    <form className={ui.form} onSubmit={handleSubmit} noValidate>
      <ErrorSummary errors={errors} summaryRef={summaryRef} />
      <p className={ui.infoNote}>
        <InfoIcon className={ui.noteIcon} />
        <span>
          Industry-specific questions for a residential agency. Unknown numbers are fine — leave
          them blank and they stay explicit unknowns in your brief.
        </span>
      </p>

      <section className={ui.section} aria-labelledby="s2-goals">
        <h2 id="s2-goals" className={ui.sectionTitle}>
          Goals and pain points
        </h2>
        <div className={ui.grid2}>
          <TextAreaField
            id="goals"
            name="goals"
            label="What are you trying to achieve?"
            value={values.goals}
            onChange={(value) => update("goals", value)}
            error={errors.goals}
            hint="One goal per line."
            rows={3}
            required
          />
          <TextAreaField
            id="painPoints"
            name="painPoints"
            label="Where do leads or time slip today?"
            value={values.painPoints}
            onChange={(value) => update("painPoints", value)}
            error={errors.painPoints}
            hint="One pain point per line."
            rows={3}
            required
          />
        </div>
      </section>

      <section className={ui.section} aria-labelledby="s2-tools">
        <h2 id="s2-tools" className={ui.sectionTitle}>
          Current tools and volume
        </h2>
        <TextAreaField
          id="currentTools"
          name="currentTools"
          label="Tools the team uses today"
          value={values.currentTools}
          onChange={(value) => update("currentTools", value)}
          error={errors.currentTools}
          hint="One tool per line, for example WhatsApp Business or your CRM."
          rows={3}
          optional
        />
        <div className={ui.grid3}>
          <TextField
            id="monthlyEnquiries"
            name="monthlyEnquiries"
            label="Monthly enquiries"
            type="number"
            inputMode="numeric"
            value={values.monthlyEnquiries}
            onChange={(value) => update("monthlyEnquiries", value)}
            error={errors.monthlyEnquiries}
            hint="Leave blank if you do not track this."
            optional
          />
          <TextField
            id="monthlyTransactions"
            name="monthlyTransactions"
            label="Monthly completed transactions"
            type="number"
            inputMode="numeric"
            value={values.monthlyTransactions}
            onChange={(value) => update("monthlyTransactions", value)}
            error={errors.monthlyTransactions}
            hint="Deals or viewings that close each month."
            optional
          />
          <TextField
            id="volumeNote"
            name="volumeNote"
            label="Volume note"
            value={values.volumeNote}
            onChange={(value) => update("volumeNote", value)}
            error={errors.volumeNote}
            hint="Optional description, e.g. About 80 WhatsApp enquiries per month."
            optional
          />
        </div>
      </section>

      <section className={ui.section} aria-labelledby="s2-budget">
        <h2 id="s2-budget" className={ui.sectionTitle}>
          Budget range
        </h2>
        <p className={ui.sectionHint}>
          Enter amounts in major units (for example 5000 for $5,000). They are validated and
          stored as integer minor units — 5000 becomes 500000 CAD cents. Leave both blank if the
          budget is unknown.
        </p>
        <div className={ui.grid3}>
          <SelectField
            id="budgetCurrency"
            name="budgetCurrency"
            label="Currency"
            value={values.budgetCurrency}
            onChange={(value) => update("budgetCurrency", value)}
            options={CURRENCY_OPTIONS}
            error={errors.budgetCurrency}
          />
          <TextField
            id="budgetMin"
            name="budgetMin"
            label="Minimum budget"
            type="number"
            inputMode="decimal"
            value={values.budgetMin}
            onChange={(value) => update("budgetMin", value)}
            error={errors.budgetMin}
            hint="Whole dollars, or up to 2 decimals."
            optional
          />
          <TextField
            id="budgetMax"
            name="budgetMax"
            label="Maximum budget"
            type="number"
            inputMode="decimal"
            value={values.budgetMax}
            onChange={(value) => update("budgetMax", value)}
            error={errors.budgetMax}
            hint="Must be at least the minimum."
            optional
          />
        </div>
        <p className={ui.budgetPreview} aria-live="polite">
          <span className={ui.budgetPreviewLabel}>Stored range:</span>{" "}
          <strong>{preview ?? "Enter valid amounts to preview the range."}</strong>
        </p>
      </section>

      <section className={ui.section} aria-labelledby="s2-readiness">
        <h2 id="s2-readiness" className={ui.sectionTitle}>
          Constraints and readiness
        </h2>
        <TextAreaField
          id="constraints"
          name="constraints"
          label="Constraints to work within"
          value={values.constraints}
          onChange={(value) => update("constraints", value)}
          error={errors.constraints}
          hint="One per line, for example No CRM replacement this year."
          rows={2}
          optional
        />

        <fieldset
          className={ui.fieldset}
          aria-describedby={errors.readinessLevel ? "readinessLevel-error" : "readinessLevel-hint"}
          aria-invalid={errors.readinessLevel ? true : undefined}
        >
          <legend className={ui.legend}>
            How ready is the agency to start?
            <span className={ui.requiredTag}>Required</span>
          </legend>
          <div className={ui.radioCards}>
            {READINESS_LEVEL_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={`${ui.radioCard} ${values.readinessLevel === option.value ? ui.radioCardChecked : ""}`}
              >
                <input
                  type="radio"
                  name="readinessLevel"
                  value={option.value}
                  checked={values.readinessLevel === option.value}
                  onChange={() => update("readinessLevel", option.value)}
                  className={ui.radioInput}
                />
                <span className={ui.radioCardBody}>
                  <span className={ui.radioCardTitle}>{option.label}</span>
                  <span className={ui.radioCardDesc}>{option.description}</span>
                </span>
              </label>
            ))}
          </div>
          <p id="readinessLevel-hint" className={ui.hint}>
            This shapes the readiness assessment and how quickly the roadmap starts.
          </p>
          {errors.readinessLevel ? (
            <p id="readinessLevel-error" className={ui.fieldError} role="alert">
              <AlertIcon className={ui.fieldErrorIcon} />
              {errors.readinessLevel}
            </p>
          ) : null}
        </fieldset>

        <div className={ui.grid3}>
          <SelectField
            id="dataMaturity"
            name="dataMaturity"
            label="Data maturity"
            value={values.dataMaturity}
            onChange={(value) => update("dataMaturity", value as DiagnosticsFormValues["dataMaturity"])}
            options={OPTIONAL_READINESS_OPTIONS}
            error={errors.dataMaturity}
            optional
          />
          <SelectField
            id="teamCapacity"
            name="teamCapacity"
            label="Team capacity"
            value={values.teamCapacity}
            onChange={(value) => update("teamCapacity", value as DiagnosticsFormValues["teamCapacity"])}
            options={OPTIONAL_READINESS_OPTIONS}
            error={errors.teamCapacity}
            optional
          />
          <SelectField
            id="processClarity"
            name="processClarity"
            label="Process clarity"
            value={values.processClarity}
            onChange={(value) => update("processClarity", value as DiagnosticsFormValues["processClarity"])}
            options={OPTIONAL_READINESS_OPTIONS}
            error={errors.processClarity}
            optional
          />
        </div>

        <label className={ui.checkboxRow} htmlFor="budgetConfirmed">
          <input
            id="budgetConfirmed"
            name="budgetConfirmed"
            type="checkbox"
            className={ui.checkboxInput}
            checked={values.budgetConfirmed}
            onChange={(event) => update("budgetConfirmed", event.target.checked)}
          />
          <span className={ui.checkboxText}>We have confirmed a budget for this work</span>
        </label>

        <TextAreaField
          id="readinessNotes"
          name="readinessNotes"
          label="Readiness notes"
          value={values.readinessNotes}
          onChange={(value) => update("readinessNotes", value)}
          error={errors.readinessNotes}
          hint="Anything else that affects timing or capacity."
          rows={2}
          optional
        />
      </section>

      <section className={ui.section} aria-labelledby="s2-unknowns">
        <h2 id="s2-unknowns" className={ui.sectionTitle}>
          Open questions
        </h2>
        <TextAreaField
          id="unknowns"
          name="unknowns"
          label="What do you not know yet?"
          value={values.unknowns}
          onChange={(value) => update("unknowns", value)}
          error={errors.unknowns}
          hint="One per line. These stay visible as unknowns in your brief."
          rows={2}
          optional
        />
      </section>

      <StepActions
        busy={busy}
        busyLabel="Saving…"
        submitLabel="Save & continue"
        onBack={onBack}
        note="Step 2 of 4 saved to this browser's draft store through the wizard boundary."
      />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Step 3 — Recommendations (explicit accept / reject)
// ---------------------------------------------------------------------------

export function RecommendationsStep({
  proposals,
  initialDecisions,
  busy,
  onBack,
  onSubmit,
}: {
  proposals: ReadonlyArray<RecommendationDraft>;
  initialDecisions: RecommendationDecisions;
  busy: boolean;
  onBack?: () => void;
  onSubmit: (set: RecommendationSet) => void;
}) {
  const [decisions, setDecisions] = useState<RecommendationDecisions>(initialDecisions);
  const [errors, setErrors] = useState<FormErrors>({});
  const summaryRef = useRef<HTMLDivElement>(null);

  function setDecision(serviceId: string, decision: "accepted" | "rejected") {
    setDecisions((previous) => ({ ...previous, [serviceId]: decision }));
    setErrors((previous) => {
      if (!previous[`decision:${serviceId}`] && !previous._form) return previous;
      const next = { ...previous };
      delete next[`decision:${serviceId}`];
      delete next._form;
      return next;
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const result = buildRecommendationSet(proposals, decisions);
    setErrors(result.errors);
    if (!result.set) {
      focusSummary(summaryRef);
      return;
    }
    onSubmit(result.set);
  }

  const acceptedCount = proposals.filter((item) => decisions[item.serviceId] === "accepted").length;
  const rejectedCount = proposals.filter((item) => decisions[item.serviceId] === "rejected").length;
  const undecidedCount = proposals.length - acceptedCount - rejectedCount;

  return (
    <form className={ui.form} onSubmit={handleSubmit} noValidate>
      <ErrorSummary errors={errors} summaryRef={summaryRef} />
      <p className={ui.infoNote}>
        <InfoIcon className={ui.noteIcon} />
        <span>
          These proposals come from the demo catalog and your saved diagnostics — they are not
          verified findings and the rationale is demo content. Accept or reject every service
          explicitly: nothing is created here, and rejected services are excluded from the plan.
        </span>
      </p>

      <div className={ui.summaryBar} role="group" aria-label="Decision summary">
        <span className={`${ui.summaryChip} ${acceptedCount > 0 ? ui.summaryChipGood : ""}`}>
          {acceptedCount} accepted
        </span>
        <span className={ui.summaryChip}>{rejectedCount} rejected</span>
        <span className={`${ui.summaryChip} ${undecidedCount > 0 ? ui.summaryChipPending : ""}`}>
          {undecidedCount} undecided
        </span>
        <span className={ui.summaryNote}>At least one accepted service is needed to build a strategy.</span>
      </div>

      <div className={ui.recList}>
        {proposals.map((proposal) => {
          const display = getServiceDisplay(proposal.serviceId);
          const entry = getCatalogService(proposal.serviceId);
          const decision = decisions[proposal.serviceId];
          const error = errors[`decision:${proposal.serviceId}`];
          const titleId = `rec-${proposal.serviceId}-title`;
          const errorId = `decision-${proposal.serviceId}-error`;
          return (
            <article key={proposal.serviceId} className={ui.recCard} aria-labelledby={titleId}>
              <div className={ui.recHeader}>
                <div className={ui.recTitleWrap}>
                  <p className={ui.recKicker}>{entry ? "Proposed service" : "Service"}</p>
                  <h2 id={titleId} className={ui.recTitle}>
                    {display.name}
                  </h2>
                  <p className={ui.recSummary}>{display.summary}</p>
                </div>
                <span
                  className={`${ui.statusPill} ${
                    decision === "accepted"
                      ? ui.statusAccepted
                      : decision === "rejected"
                        ? ui.statusRejected
                        : ui.statusPending
                  }`}
                >
                  {decision === "accepted"
                    ? "Accepted"
                    : decision === "rejected"
                      ? "Rejected"
                      : "Decision needed"}
                </span>
              </div>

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
                  {(["accepted", "rejected"] as const).map((choice) => (
                    <label
                      key={choice}
                      className={`${ui.decisionOption} ${
                        decision === choice
                          ? choice === "accepted"
                            ? ui.decisionAccepted
                            : ui.decisionRejected
                          : ""
                      }`}
                    >
                      <input
                        type="radio"
                        name={`decision-${proposal.serviceId}`}
                        value={choice}
                        checked={decision === choice}
                        onChange={() => setDecision(proposal.serviceId, choice)}
                        className={ui.radioInput}
                      />
                      <span className={ui.decisionOptionText}>
                        {choice === "accepted" ? (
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
                  ))}
                </div>
                {error ? (
                  <p id={errorId} className={ui.fieldError} role="alert">
                    <AlertIcon className={ui.fieldErrorIcon} />
                    {error}
                  </p>
                ) : null}
              </fieldset>
            </article>
          );
        })}
      </div>

      <StepActions
        busy={busy}
        busyLabel="Saving decisions…"
        submitLabel="Save decisions & continue"
        onBack={onBack}
        submitDisabled={proposals.length === 0}
        note="Only accepted services enter the strategy brief and roadmap. Rejected services stay out of the plan."
      />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Shared read-only brief presentation
// ---------------------------------------------------------------------------

function RoadmapPhases({ brief, showServices = true }: { brief: StrategyBrief; showServices?: boolean }) {
  return (
    <ol className={ui.roadmapList}>
      {brief.roadmap.phases.map((phase) => (
        <li key={phase.id} className={ui.phaseCard}>
          <div className={ui.phaseHeader}>
            <span className={ui.phasePosition}>Phase {phase.position}</span>
            <h3 className={ui.phaseTitle}>{phase.title}</h3>
            {phase.targetDate ? (
              <span className={ui.phaseTarget}>Target {formatIsoDate(phase.targetDate)}</span>
            ) : null}
          </div>
          {showServices && phase.serviceIds && phase.serviceIds.length > 0 ? (
            <p className={ui.phaseServices}>
              Services: {phase.serviceIds.map((serviceId) => getServiceDisplay(serviceId).name).join(", ")}
            </p>
          ) : null}
          <ol className={ui.taskList}>
            {phase.tasks.map((task) => (
              <li key={task.id} className={ui.taskItem}>
                <span className={ui.taskNumber} aria-hidden="true">
                  {task.position}
                </span>
                <span className={ui.taskTitle}>{task.title}</span>
                {task.dueDate ? (
                  <span className={ui.taskDue}>Due {formatIsoDate(task.dueDate)}</span>
                ) : null}
              </li>
            ))}
          </ol>
        </li>
      ))}
    </ol>
  );
}

function StrategyBriefPreview({ brief }: { brief: StrategyBrief }) {
  return (
    <div className={ui.brief}>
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

      <section className={ui.briefSection} aria-labelledby="brief-readiness">
        <div className={ui.readinessHeader}>
          <h2 id="brief-readiness" className={ui.sectionTitle}>
            Readiness
          </h2>
          <span className={`${ui.levelChip} ${levelClass(brief.readiness.level)}`}>
            {levelLabel(brief.readiness.level)} readiness
          </span>
        </div>
        <p className={ui.bodyText}>{brief.readiness.rationale}</p>
        <div className={ui.grid2}>
          <div>
            <h3 className={ui.subTitle}>Prerequisites</h3>
            <ul className={ui.bulletList}>
              {brief.readiness.prerequisites.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className={ui.subTitle}>Risks and mitigations</h3>
            <ul className={ui.bulletList}>
              {brief.readiness.risks.map((risk) => (
                <li key={risk.description}>
                  <strong>{titleCase(risk.severity)}:</strong> {risk.description}
                  {risk.mitigation ? <span className={ui.mutedText}> Mitigation: {risk.mitigation}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        </div>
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
      </section>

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
                {display.summary ? <span className={ui.mutedText}> — {display.summary}</span> : null}
              </li>
            );
          })}
        </ul>
      </section>

      <section className={ui.briefSection} aria-labelledby="brief-roadmap">
        <h2 id="brief-roadmap" className={ui.sectionTitle}>
          Phased roadmap
        </h2>
        <RoadmapPhases brief={brief} />
      </section>

      <section className={ui.briefSection} aria-labelledby="brief-milestones">
        <h2 id="brief-milestones" className={ui.sectionTitle}>
          Milestones and success measures
        </h2>
        <div className={ui.grid2}>
          <div>
            <h3 className={ui.subTitle}>Milestones</h3>
            <ul className={ui.bulletList}>
              {brief.roadmap.milestones.map((milestone) => (
                <li key={milestone.id}>
                  <strong>{milestone.title}</strong>
                  {milestone.targetDate ? ` · ${formatIsoDate(milestone.targetDate)}` : ""}
                  {milestone.description ? (
                    <span className={ui.mutedText}> — {milestone.description}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className={ui.subTitle}>Success measures</h3>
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
          </div>
        </div>
      </section>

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
    </div>
  );
}

// ---------------------------------------------------------------------------
// Step 4 — Strategy brief + review snapshot preview
// ---------------------------------------------------------------------------

export function StrategyStep({
  brief,
  frozen,
  revision,
  busy,
  onBack,
  onContinue,
  onSubmit,
}: {
  brief: StrategyBrief | null;
  frozen: boolean;
  revision: number;
  busy: boolean;
  onBack: () => void;
  onContinue: () => void;
  onSubmit: (brief: StrategyBrief) => void;
}) {
  if (!brief) {
    return (
      <div className={ui.errorSummary} role="alert">
        <h2 className={ui.errorSummaryTitle}>
          <AlertIcon className={ui.fieldErrorIcon} />
          The strategy is not ready yet
        </h2>
        <p className={ui.errorSummaryForm}>
          Save your recommendations first. The strategy is generated from your saved business
          context, diagnostics and accepted services.
        </p>
        <div className={ui.actionsRow}>
          <button type="button" className={ui.secondaryButton} onClick={onBack}>
            <ArrowLeftIcon /> Back to recommendations
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={ui.form}>
      {frozen ? (
        <p className={ui.frozenNote} role="status">
          <CheckCircleIcon className={ui.noteIcon} />
          <span>
            Review frozen at revision {revision}. This is the exact snapshot that approval will
            copy into the project. Nothing has been created yet.
          </span>
        </p>
      ) : (
        <p className={ui.infoNote}>
          <InfoIcon className={ui.noteIcon} />
          <span>
            Preview generated from your saved answers. Saving freezes this exact brief for
            approval; nothing is created until you approve at Launch.
          </span>
        </p>
      )}

      <StrategyBriefPreview brief={brief} />

      <div className={ui.formActions}>
        <div className={ui.actionsRow}>
          <button type="button" className={ui.secondaryButton} onClick={onBack} disabled={busy}>
            <ArrowLeftIcon /> Back
          </button>
          {frozen ? (
            <button type="button" className={ui.primaryButton} onClick={onContinue} disabled={busy}>
              Continue to launch <ArrowRightIcon />
            </button>
          ) : (
            <button
              type="button"
              className={ui.primaryButton}
              onClick={() => onSubmit(brief)}
              disabled={busy}
              aria-busy={busy || undefined}
            >
              {busy ? "Preparing review…" : "Save plan & continue to launch"}
              <ArrowRightIcon />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Launch — explicit approval handoff
// ---------------------------------------------------------------------------

export function LaunchStep({
  draft,
  busy,
  onBack,
  onApprove,
}: {
  draft: WizardDraft;
  busy: boolean;
  onBack: () => void;
  onApprove: () => void;
}) {
  const snapshot = draft.reviewSnapshot;
  if (!snapshot) {
    return (
      <div className={ui.errorSummary} role="alert">
        <h2 className={ui.errorSummaryTitle}>
          <AlertIcon className={ui.fieldErrorIcon} />
          There is no frozen review to approve
        </h2>
        <p className={ui.errorSummaryForm}>
          Go back to the strategy brief, save it and prepare the review first.
        </p>
        <div className={ui.actionsRow}>
          <button type="button" className={ui.secondaryButton} onClick={onBack}>
            <ArrowLeftIcon /> Back to strategy
          </button>
        </div>
      </div>
    );
  }

  const brief = snapshot.strategyBrief;
  const projectName = makeProjectName(snapshot);
  const taskCount = brief.roadmap.phases.reduce((total, phase) => total + phase.tasks.length, 0);
  const serviceNames = brief.selectedServiceIds.map((serviceId) => getServiceDisplay(serviceId).name);

  return (
    <div className={ui.form}>
      <p className={ui.launchNote}>
        <InfoIcon className={ui.noteIcon} />
        <span>
          Nothing has been created yet. Approving is the only action that creates a project — it
          copies the frozen review at revision {snapshot.revision} into a new project. This is a
          demo: the project is saved in this browser, not on a server.
        </span>
      </p>

      <section className={ui.section} aria-labelledby="launch-create">
        <h2 id="launch-create" className={ui.sectionTitle}>
          What will be created
        </h2>
        <dl className={ui.createList}>
          <div className={ui.createRow}>
            <dt>Project</dt>
            <dd>{projectName}</dd>
          </div>
          <div className={ui.createRow}>
            <dt>Status</dt>
            <dd>Active</dd>
          </div>
          <div className={ui.createRow}>
            <dt>Services</dt>
            <dd>{serviceNames.join(", ")}</dd>
          </div>
          <div className={ui.createRow}>
            <dt>Roadmap</dt>
            <dd>
              {brief.roadmap.phases.length} phases · {taskCount} tasks
            </dd>
          </div>
          <div className={ui.createRow}>
            <dt>Milestones</dt>
            <dd>{brief.roadmap.milestones.length}</dd>
          </div>
          <div className={ui.createRow}>
            <dt>Next action</dt>
            <dd>{brief.nextAction}</dd>
          </div>
          <div className={ui.createRow}>
            <dt>Frozen revision</dt>
            <dd>Revision {snapshot.revision}</dd>
          </div>
        </dl>
      </section>

      <section className={ui.section} aria-labelledby="launch-plan">
        <h2 id="launch-plan" className={ui.sectionTitle}>
          Roadmap being committed
        </h2>
        <RoadmapPhases brief={brief} />
      </section>

      <div className={ui.approvePanel}>
        <div>
          <p className={ui.approveTitle}>Ready to launch?</p>
          <p className={ui.approveText}>
            Approve to create this project from the frozen brief. The approved brief stays frozen;
            you can start a new plan later without deleting this project.
          </p>
        </div>
        <div className={ui.actionsRow}>
          <button type="button" className={ui.secondaryButton} onClick={onBack} disabled={busy}>
            <ArrowLeftIcon /> Back to strategy
          </button>
          <button
            type="button"
            className={ui.primaryButton}
            onClick={onApprove}
            disabled={busy}
            aria-busy={busy || undefined}
          >
            <CheckIcon />
            {busy ? "Creating project…" : "Approve & create project"}
          </button>
        </div>
      </div>
    </div>
  );
}
