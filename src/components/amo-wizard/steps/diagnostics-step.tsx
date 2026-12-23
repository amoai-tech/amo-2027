/* eslint-disable @typescript-eslint/no-unused-vars -- type-only callback parameter names (Codacy false positives) */
"use client";

/**
 * Step 2 — Diagnostics. Collects goals, pain points, tools, volume, budget
 * (major units converted to integer minor units), constraints, readiness and
 * explicit unknowns. The contract-valid payload is produced by
 * `validateDiagnostics`; blank numbers stay unknown.
 */
import { useRef, useState, type FormEvent } from "react";
import type { BusinessProfile, Diagnostics } from "@/lib/contracts";
import type { FormErrors } from "@/lib/amo-wizard/errors";
import {
  createDemoDiagnosticsForm,
  diagnosticsToForm,
  validateDiagnostics,
  type DiagnosticsFormValues,
} from "@/lib/amo-wizard/forms";
import { ErrorSummary, InfoNote, StepActions } from "../form-controls";
import {
  BudgetSection,
  GoalsSection,
  OpenQuestionsSection,
  ReadinessSection,
  ToolsVolumeSection,
  type DiagnosticsFieldsProps,
  type DiagnosticsUpdate,
} from "./diagnostics-sections";
import { focusSummary } from "./step-utils";
import ui from "../amo-ui.module.css";

interface DiagnosticsStepProps {
  initial?: Diagnostics;
  profile?: BusinessProfile;
  busy: boolean;
  onBack?: () => void;
  onSubmit: (_diagnostics: Diagnostics) => void;
}

function DiagnosticsSections({ fields }: { fields: DiagnosticsFieldsProps }) {
  return (
    <>
      <GoalsSection {...fields} />
      <ToolsVolumeSection {...fields} />
      <BudgetSection {...fields} />
      <ReadinessSection {...fields} />
      <OpenQuestionsSection {...fields} />
    </>
  );
}

export function DiagnosticsStep({
  initial,
  profile,
  busy,
  onBack,
  onSubmit,
}: DiagnosticsStepProps) {
  const [values, setValues] = useState<DiagnosticsFormValues>(() =>
    initial ? diagnosticsToForm(initial) : createDemoDiagnosticsForm(profile),
  );
  const [errors, setErrors] = useState<FormErrors>({});
  const summaryRef = useRef<HTMLDivElement>(null);

  function update<K extends keyof DiagnosticsFormValues>(
    key: K,
    value: DiagnosticsFormValues[K],
  ): void {
    setValues((previous) => ({ ...previous, [key]: value }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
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

  const fields = { values, errors, update: update as DiagnosticsUpdate };
  return (
    <form className={ui.form} onSubmit={handleSubmit} noValidate>
      <ErrorSummary errors={errors} summaryRef={summaryRef} />
      <InfoNote>
        Industry-specific questions for a residential agency. Unknown numbers are fine — leave
        them blank and they stay explicit unknowns in your brief.
      </InfoNote>
      <DiagnosticsSections fields={fields} />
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
