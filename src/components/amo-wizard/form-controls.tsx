/* eslint-disable @typescript-eslint/no-unused-vars -- type-only callback parameter names (Codacy false positives) */
"use client";

/**
 * Accessible form primitives shared by the wizard steps. Every control has a
 * visible label, a hint and an error wired through `aria-describedby`, and
 * `aria-invalid` when validation fails. Errors are announced by an error
 * summary that receives focus when a submit fails.
 */
import type { ReactNode, RefObject } from "react";
import type { FormErrors } from "@/lib/amo-wizard/errors";
import { AlertIcon, ArrowLeftIcon, ArrowRightIcon, InfoIcon } from "./amo-ui";
import ui from "./amo-ui.module.css";

function describedBy(id: string, hint?: string, error?: string): string | undefined {
  const ids = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean);
  return ids.length > 0 ? ids.join(" ") : undefined;
}

interface FieldShellProps {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  optional?: boolean;
  required?: boolean;
  children: ReactNode;
}

function FieldShell({ id, label, hint, error, optional, required, children }: FieldShellProps) {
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

interface TextFieldProps {
  id: string;
  name?: string;
  label: string;
  value: string;
  onChange: (_value: string) => void;
  hint?: string;
  error?: string;
  optional?: boolean;
  required?: boolean;
  type?: "text" | "url" | "number";
  inputMode?: "text" | "url" | "numeric" | "decimal";
  placeholder?: string;
  autoComplete?: string;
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
}: TextFieldProps) {
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} optional={optional} required={required}>
      <input
        id={id}
        name={name ?? id}
        type={type}
        className={`${ui.input} ${error ? ui.invalid : ""}`}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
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

interface TextAreaFieldProps {
  id: string;
  name?: string;
  label: string;
  value: string;
  onChange: (_value: string) => void;
  hint?: string;
  error?: string;
  optional?: boolean;
  required?: boolean;
  rows?: number;
  placeholder?: string;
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
}: TextAreaFieldProps) {
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} optional={optional} required={required}>
      <textarea
        id={id}
        name={name ?? id}
        className={`${ui.textarea} ${error ? ui.invalid : ""}`}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        rows={rows}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        aria-required={required ? true : undefined}
      />
    </FieldShell>
  );
}

interface SelectFieldProps {
  id: string;
  name?: string;
  label: string;
  value: string;
  onChange: (_value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
  hint?: string;
  error?: string;
  optional?: boolean;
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
}: SelectFieldProps) {
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} optional={optional}>
      <select
        id={id}
        name={name ?? id}
        className={`${ui.select} ${error ? ui.invalid : ""}`}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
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
 * submit; lists every field error and any form-level error (`_form`).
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

/**
 * Shared tone-aware note for step intros and review banners. Keeps the icon +
 * text layout identical across wizard steps.
 */
export function InfoNote({
  tone = "info",
  children,
}: {
  tone?: "info" | "launch" | "frozen";
  children: ReactNode;
}) {
  const className = tone === "launch" ? ui.launchNote : tone === "frozen" ? ui.frozenNote : ui.infoNote;
  return (
    <p className={className}>
      <InfoIcon className={ui.noteIcon} />
      <span>{children}</span>
    </p>
  );
}

interface StepActionsProps {
  busy: boolean;
  busyLabel: string;
  submitLabel: string;
  onBack?: () => void;
  note?: string;
  submitDisabled?: boolean;
}

/** Primary + optional back action row for a step form. */
export function StepActions({
  busy,
  busyLabel,
  submitLabel,
  onBack,
  note,
  submitDisabled,
}: StepActionsProps) {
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
