"use client";

/**
 * Accessible form primitives shared by the wizard steps. Every control has a
 * visible label, a hint and an error wired through `aria-describedby`, and
 * `aria-invalid` when validation fails. Errors are announced by an error
 * summary that receives focus when a submit fails.
 */
import type { ReactNode, RefObject } from "react";
import type { FormErrors } from "@/lib/amo-wizard/errors";
import { AlertIcon, ArrowLeftIcon, ArrowRightIcon } from "./amo-ui";
import ui from "./amo-ui.module.css";

function describedBy(id: string, hint?: string, error?: string): string | undefined {
  const ids = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean);
  return ids.length > 0 ? ids.join(" ") : undefined;
}

function FieldShell({
  id,
  label,
  hint,
  error,
  optional,
  required,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  optional?: boolean;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={ui.field}>
      <div className={ui.labelRow}>
        <label htmlFor={id} className={ui.label}>
          {label}
          {required ? <span className={ui.requiredTag}>Required</span> : null}
          {optional ? <span className={ui.optionalTag}>Optional</span> : null}
        </label>
      </div>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className={ui.hint}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className={ui.fieldError} role="alert">
          <AlertIcon className={ui.fieldErrorIcon} />
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function TextField({
  id,
  name,
  label,
  value,
  onChange,
  hint,
  error,
  optional,
  required,
  type = "text",
  inputMode,
  placeholder,
  autoComplete,
  className,
}: {
  id: string;
  name?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
  optional?: boolean;
  required?: boolean;
  type?: "text" | "url" | "number";
  inputMode?: "text" | "url" | "numeric" | "decimal";
  placeholder?: string;
  autoComplete?: string;
  className?: string;
}) {
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} optional={optional} required={required}>
      <input
        id={id}
        name={name ?? id}
        type={type}
        className={`${ui.input} ${error ? ui.invalid : ""} ${className ?? ""}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        inputMode={inputMode}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        aria-required={required ? true : undefined}
      />
    </FieldShell>
  );
}

export function TextAreaField({
  id,
  name,
  label,
  value,
  onChange,
  hint,
  error,
  optional,
  required,
  rows = 3,
  placeholder,
}: {
  id: string;
  name?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
  optional?: boolean;
  required?: boolean;
  rows?: number;
  placeholder?: string;
}) {
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} optional={optional} required={required}>
      <textarea
        id={id}
        name={name ?? id}
        className={`${ui.textarea} ${error ? ui.invalid : ""}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={rows}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        aria-required={required ? true : undefined}
      />
    </FieldShell>
  );
}

export function SelectField({
  id,
  name,
  label,
  value,
  onChange,
  options,
  hint,
  error,
  optional,
}: {
  id: string;
  name?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
  hint?: string;
  error?: string;
  optional?: boolean;
}) {
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} optional={optional}>
      <select
        id={id}
        name={name ?? id}
        className={`${ui.select} ${error ? ui.invalid : ""}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

/**
 * Error summary shown at the top of a step's form. Focused after a failed
 * submit; lists every field error with an anchor to the field where one
 * exists, and any form-level error (`_form`).
 */
export function ErrorSummary({
  errors,
  summaryRef,
}: {
  errors: FormErrors;
  summaryRef?: RefObject<HTMLDivElement | null>;
}) {
  const entries = Object.entries(errors);
  if (entries.length === 0) return null;
  const formError = errors._form;
  const fieldEntries = entries.filter(([key]) => key !== "_form");
  return (
    <div
      className={ui.errorSummary}
      role="alert"
      tabIndex={-1}
      ref={summaryRef}
      aria-labelledby="error-summary-title"
    >
      <h2 id="error-summary-title" className={ui.errorSummaryTitle}>
        <AlertIcon className={ui.fieldErrorIcon} />
        Please fix the highlighted fields before continuing
      </h2>
      {formError ? <p className={ui.errorSummaryForm}>{formError}</p> : null}
      {fieldEntries.length > 0 ? (
        <ul className={ui.errorSummaryList}>
          {fieldEntries.map(([key, message]) => (
            <li key={key}>{message}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Primary + optional back action row for a step form. */
export function StepActions({
  busy,
  busyLabel,
  submitLabel,
  onBack,
  note,
  submitDisabled,
}: {
  busy: boolean;
  busyLabel: string;
  submitLabel: string;
  onBack?: () => void;
  note?: string;
  submitDisabled?: boolean;
}) {
  return (
    <div className={ui.formActions}>
      {note ? <p className={ui.actionsNote}>{note}</p> : null}
      <div className={ui.actionsRow}>
        {onBack ? (
          <button type="button" className={ui.secondaryButton} onClick={onBack} disabled={busy}>
            <ArrowLeftIcon />
            Back
          </button>
        ) : null}
        <button
          type="submit"
          className={ui.primaryButton}
          disabled={busy || submitDisabled}
          aria-busy={busy || undefined}
        >
          {busy ? busyLabel : submitLabel}
          <ArrowRightIcon />
        </button>
      </div>
    </div>
  );
}
