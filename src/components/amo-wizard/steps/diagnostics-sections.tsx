/* eslint-disable @typescript-eslint/no-unused-vars -- type-only callback parameter names (Codacy false positives) */
"use client";

/**
 * Step 2 sections — goals/pain, tools/volume, budget, readiness and open
 * questions. Each section is a small component fed by the step's form state
 * (`values`, field-keyed `errors`, and a typed `update`).
 */
import type { ReadinessLevel } from "@/lib/contracts";
import {
  BUDGET_CURRENCIES,
  OPTIONAL_READINESS_OPTIONS,
  READINESS_LEVEL_OPTIONS,
  budgetPreview,
  type DiagnosticsFormValues,
} from "@/lib/amo-wizard/forms";
import type { FormErrors } from "@/lib/amo-wizard/errors";
import { AlertIcon } from "../amo-ui";
import { SelectField, TextAreaField, TextField } from "../form-controls";
import ui from "../amo-ui.module.css";

export type DiagnosticsUpdate = <K extends keyof DiagnosticsFormValues>(
  key: K,
  value: DiagnosticsFormValues[K],
) => void;

export interface DiagnosticsFieldsProps {
  values: DiagnosticsFormValues;
  errors: FormErrors;
  update: DiagnosticsUpdate;
}

const CURRENCY_OPTIONS = BUDGET_CURRENCIES.map((currency) => ({
  value: currency,
  label: currency,
}));

export function GoalsSection({ values, errors, update }: DiagnosticsFieldsProps) {
  return (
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
          onChange={(value) => {
            update("goals", value);
          }}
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
          onChange={(value) => {
            update("painPoints", value);
          }}
          error={errors.painPoints}
          hint="One pain point per line."
          rows={3}
          required
        />
      </div>
    </section>
  );
}

function CurrentToolsField({ values, errors, update }: DiagnosticsFieldsProps) {
  return (
    <TextAreaField
      id="currentTools"
      name="currentTools"
      label="Tools the team uses today"
      value={values.currentTools}
      onChange={(value) => {
        update("currentTools", value);
      }}
      error={errors.currentTools}
      hint="One tool per line, for example WhatsApp Business or your CRM."
      rows={3}
      optional
    />
  );
}

function VolumeFields({ values, errors, update }: DiagnosticsFieldsProps) {
  return (
    <div className={ui.grid3}>
      <TextField
        id="monthlyEnquiries"
        name="monthlyEnquiries"
        label="Monthly enquiries"
        type="number"
        inputMode="numeric"
        value={values.monthlyEnquiries}
        onChange={(value) => {
          update("monthlyEnquiries", value);
        }}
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
        onChange={(value) => {
          update("monthlyTransactions", value);
        }}
        error={errors.monthlyTransactions}
        hint="Deals or viewings that close each month."
        optional
      />
      <TextField
        id="volumeNote"
        name="volumeNote"
        label="Volume note"
        value={values.volumeNote}
        onChange={(value) => {
          update("volumeNote", value);
        }}
        error={errors.volumeNote}
        hint="Optional description, e.g. About 80 WhatsApp enquiries per month."
        optional
      />
    </div>
  );
}

export function ToolsVolumeSection(props: DiagnosticsFieldsProps) {
  return (
    <section className={ui.section} aria-labelledby="s2-tools">
      <h2 id="s2-tools" className={ui.sectionTitle}>
        Current tools and volume
      </h2>
      <CurrentToolsField {...props} />
      <VolumeFields {...props} />
    </section>
  );
}

function BudgetFields({ values, errors, update }: DiagnosticsFieldsProps) {
  return (
    <div className={ui.grid3}>
      <SelectField
        id="budgetCurrency"
        name="budgetCurrency"
        label="Currency"
        value={values.budgetCurrency}
        onChange={(value) => {
          update("budgetCurrency", value);
        }}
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
        onChange={(value) => {
          update("budgetMin", value);
        }}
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
        onChange={(value) => {
          update("budgetMax", value);
        }}
        error={errors.budgetMax}
        hint="Must be at least the minimum."
        optional
      />
    </div>
  );
}

export function BudgetSection({ values, errors, update }: DiagnosticsFieldsProps) {
  const preview = budgetPreview(values);
  return (
    <section className={ui.section} aria-labelledby="s2-budget">
      <h2 id="s2-budget" className={ui.sectionTitle}>
        Budget range
      </h2>
      <p className={ui.sectionHint}>
        Enter amounts in major units (for example 5000 for $5,000). They are validated and stored
        as integer minor units — 5000 becomes 500000 CAD cents. Leave both blank if the budget is
        unknown.
      </p>
      <BudgetFields values={values} errors={errors} update={update} />
      <p className={ui.budgetPreview} aria-live="polite">
        <span className={ui.budgetPreviewLabel}>Stored range:</span>{" "}
        <strong>{preview ?? "Enter valid amounts to preview the range."}</strong>
      </p>
    </section>
  );
}

function ConstraintsField({ values, errors, update }: DiagnosticsFieldsProps) {
  return (
    <TextAreaField
      id="constraints"
      name="constraints"
      label="Constraints to work within"
      value={values.constraints}
      onChange={(value) => {
        update("constraints", value);
      }}
      error={errors.constraints}
      hint="One per line, for example No CRM replacement this year."
      rows={2}
      optional
    />
  );
}

function ReadinessOptions({
  value,
  onSelect,
}: {
  value: DiagnosticsFormValues["readinessLevel"];
  onSelect: (level: ReadinessLevel) => void;
}) {
  return (
    <div className={ui.radioCards}>
      {READINESS_LEVEL_OPTIONS.map((option) => (
        <label
          key={option.value}
          className={`${ui.radioCard} ${value === option.value ? ui.radioCardChecked : ""}`}
        >
          <input
            type="radio"
            name="readinessLevel"
            value={option.value}
            checked={value === option.value}
            onChange={() => {
              onSelect(option.value);
            }}
            className={ui.radioInput}
          />
          <span className={ui.radioCardBody}>
            <span className={ui.radioCardTitle}>{option.label}</span>
            <span className={ui.radioCardDesc}>{option.description}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

function ReadinessLevelFieldset({
  value,
  error,
  onSelect,
}: {
  value: DiagnosticsFormValues["readinessLevel"];
  error?: string;
  onSelect: (level: ReadinessLevel) => void;
}) {
  return (
    <fieldset
      className={ui.fieldset}
      aria-describedby={error ? "readinessLevel-error" : "readinessLevel-hint"}
      aria-invalid={error ? true : undefined}
    >
      <legend className={ui.legend}>
        How ready is the agency to start?
        <span className={ui.requiredTag}>Required</span>
      </legend>
      <ReadinessOptions value={value} onSelect={onSelect} />
      <p id="readinessLevel-hint" className={ui.hint}>
        This shapes the readiness assessment and how quickly the roadmap starts.
      </p>
      {error ? (
        <p id="readinessLevel-error" className={ui.fieldError} role="alert">
          <AlertIcon className={ui.fieldErrorIcon} />
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

function ReadinessFactorsFields({ values, errors, update }: DiagnosticsFieldsProps) {
  return (
    <div className={ui.grid3}>
      <SelectField
        id="dataMaturity"
        name="dataMaturity"
        label="Data maturity"
        value={values.dataMaturity}
        onChange={(value) => {
          update("dataMaturity", value as DiagnosticsFormValues["dataMaturity"]);
        }}
        options={OPTIONAL_READINESS_OPTIONS}
        error={errors.dataMaturity}
        optional
      />
      <SelectField
        id="teamCapacity"
        name="teamCapacity"
        label="Team capacity"
        value={values.teamCapacity}
        onChange={(value) => {
          update("teamCapacity", value as DiagnosticsFormValues["teamCapacity"]);
        }}
        options={OPTIONAL_READINESS_OPTIONS}
        error={errors.teamCapacity}
        optional
      />
      <SelectField
        id="processClarity"
        name="processClarity"
        label="Process clarity"
        value={values.processClarity}
        onChange={(value) => {
          update("processClarity", value as DiagnosticsFormValues["processClarity"]);
        }}
        options={OPTIONAL_READINESS_OPTIONS}
        error={errors.processClarity}
        optional
      />
    </div>
  );
}

function BudgetConfirmedField({ values, update }: DiagnosticsFieldsProps) {
  return (
    <label className={ui.checkboxRow} htmlFor="budgetConfirmed">
      <input
        id="budgetConfirmed"
        name="budgetConfirmed"
        type="checkbox"
        className={ui.checkboxInput}
        checked={values.budgetConfirmed}
        onChange={(event) => {
          update("budgetConfirmed", event.target.checked);
        }}
      />
      <span className={ui.checkboxText}>We have confirmed a budget for this work</span>
    </label>
  );
}

function ReadinessNotesField({ values, errors, update }: DiagnosticsFieldsProps) {
  return (
    <TextAreaField
      id="readinessNotes"
      name="readinessNotes"
      label="Readiness notes"
      value={values.readinessNotes}
      onChange={(value) => {
        update("readinessNotes", value);
      }}
      error={errors.readinessNotes}
      hint="Anything else that affects timing or capacity."
      rows={2}
      optional
    />
  );
}

export function ReadinessSection({ values, errors, update }: DiagnosticsFieldsProps) {
  return (
    <section className={ui.section} aria-labelledby="s2-readiness">
      <h2 id="s2-readiness" className={ui.sectionTitle}>
        Constraints and readiness
      </h2>
      <ConstraintsField values={values} errors={errors} update={update} />
      <ReadinessLevelFieldset
        value={values.readinessLevel}
        error={errors.readinessLevel}
        onSelect={(level) => {
          update("readinessLevel", level);
        }}
      />
      <ReadinessFactorsFields values={values} errors={errors} update={update} />
      <BudgetConfirmedField values={values} errors={errors} update={update} />
      <ReadinessNotesField values={values} errors={errors} update={update} />
    </section>
  );
}

export function OpenQuestionsSection({ values, errors, update }: DiagnosticsFieldsProps) {
  return (
    <section className={ui.section} aria-labelledby="s2-unknowns">
      <h2 id="s2-unknowns" className={ui.sectionTitle}>
        Open questions
      </h2>
      <TextAreaField
        id="unknowns"
        name="unknowns"
        label="What do you not know yet?"
        value={values.unknowns}
        onChange={(value) => {
          update("unknowns", value);
        }}
        error={errors.unknowns}
        hint="One per line. These stay visible as unknowns in your brief."
        rows={2}
        optional
      />
    </section>
  );
}
