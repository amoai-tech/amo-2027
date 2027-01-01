"use client";

/**
 * Step 2 — Diagnostics. Collects goals, pain points, tools, volume, budget
 * (major units converted to integer minor units), constraints, readiness and
 * explicit unknowns. The contract-valid payload is produced by
 * `validateDiagnostics`; blank numbers stay unknown.
 */
import { useRef, useState, type FormEvent } from "react";
import { useAgentContext, useFrontendTool } from "@copilotkit/react-core/v2";
import type { BusinessProfile, Diagnostics } from "@/lib/contracts";
import type { FormErrors } from "@/lib/amo-wizard/errors";
import {
  applyDiagnosticsFormSuggestion,
  diagnosticsSuggestionLabels,
  fillDiagnosticsFormParameters,
} from "@/lib/amo-wizard/ai-tools";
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
  const [aiAssisted, setAiAssisted] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);

  useAgentContext({
    description:
      "Current Diagnostics form values for AMO wizard step 2. These are unsaved drafts until the user clicks Save & continue; treat them as unconfirmed. Budget fields are displayed in major units; budgetMinMinor/budgetMaxMinor use integer minor units.",
    value: {
      goals: values.goals,
      painPoints: values.painPoints,
      currentTools: values.currentTools,
      volumeNote: values.volumeNote,
      monthlyEnquiries: values.monthlyEnquiries,
      monthlyTransactions: values.monthlyTransactions,
      budgetCurrency: values.budgetCurrency,
      budgetMin: values.budgetMin,
      budgetMax: values.budgetMax,
      constraints: values.constraints,
      readinessLevel: values.readinessLevel,
      dataMaturity: values.dataMaturity,
      teamCapacity: values.teamCapacity,
      processClarity: values.processClarity,
      budgetConfirmed: values.budgetConfirmed,
      readinessNotes: values.readinessNotes,
      unknowns: values.unknowns,
      stepSaved: Boolean(initial),
      aiAssisted,
    },
  });

  useFrontendTool({
    name: "fillDiagnosticsForm",
    description:
      "Suggest values for the visible AMO Diagnostics form. Use only facts the user or their saved workspace supports. Omit fields you are not changing; list fields are arrays. Budget amounts are integer minor units (for example 800000 for CAD $8,000); the form converts them to major units. The changes are drafts until the user reviews and saves the step.",
    parameters: fillDiagnosticsFormParameters,
    handler: async (action) => {
      const parsed = fillDiagnosticsFormParameters.safeParse(action);
      if (!parsed.success) {
        return `Could not update the diagnostics form: ${parsed.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; ")}`;
      }
      const labels = diagnosticsSuggestionLabels(parsed.data);
      if (labels.length === 0) return "No diagnostics fields were changed.";
      setValues((current) => applyDiagnosticsFormSuggestion(current, parsed.data));
      setAiAssisted(true);
      setErrors({});
      return `Updated the Diagnostics form fields: ${labels.join(", ")}. These are unconfirmed suggestions; ask the user to review and click Save & continue.`;
    },
  });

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
      {aiAssisted ? (
        <InfoNote>
          AI-assisted edit — these fields are still unconfirmed drafts. Review them and click
          Save &amp; continue to confirm.
        </InfoNote>
      ) : null}
      <InfoNote>
        Industry-specific questions for a residential agency. Fill them manually or ask the
        assistant for suggestions; AI values stay drafts until you review and save them. Unknown
        numbers are fine — leave them blank and they stay explicit unknowns in your brief.
      </InfoNote>
      <DiagnosticsSections fields={fields} />
      <StepActions
        busy={busy}
        busyLabel="Saving…"
        submitLabel="Save & continue"
        onBack={onBack}
        note="Step 2 of 4 saved to your account draft."
      />
    </form>
  );
}
