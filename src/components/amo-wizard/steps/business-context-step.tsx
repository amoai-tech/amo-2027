"use client";

/**
 * Step 1 — Business context. Manual entry for a real-estate agency: name,
 * industry, website, offerings, segments, service areas and goals. Blank
 * optional fields become explicit unknowns (handled by the form builder).
 */
import { useRef, useState, type FormEvent } from "react";
import { useAgentContext, useFrontendTool } from "@copilotkit/react-core/v2";
import type { BusinessProfile } from "@/lib/contracts";
import {
  DEMO_BUSINESS_CONTEXT,
  businessContextToForm,
  validateBusinessContext,
  type BusinessContextFormValues,
} from "@/lib/amo-wizard/forms";
import type { FormErrors } from "@/lib/amo-wizard/errors";
import {
  applyBusinessContextFormSuggestion,
  businessContextSuggestionLabels,
  fillBusinessContextFormParameters,
} from "@/lib/amo-wizard/ai-tools";
import { ErrorSummary, InfoNote, StepActions, TextAreaField, TextField } from "../form-controls";
import { focusSummary } from "./step-utils";
import ui from "../amo-ui.module.css";

type BusinessUpdate = (key: keyof BusinessContextFormValues) => (value: string) => void;

interface BusinessFieldsProps {
  values: BusinessContextFormValues;
  errors: FormErrors;
  update: BusinessUpdate;
}

function AgencyIdentityFields({ values, errors, update }: BusinessFieldsProps) {
  return (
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
  );
}

function AgencyWebFields({ values, errors, update }: BusinessFieldsProps) {
  return (
    <>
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
    </>
  );
}

function AgencyBasicsSection(props: BusinessFieldsProps) {
  return (
    <section className={ui.section} aria-labelledby="s1-basics">
      <h2 id="s1-basics" className={ui.sectionTitle}>
        Agency basics
      </h2>
      <AgencyIdentityFields {...props} />
      <AgencyWebFields {...props} />
    </section>
  );
}

function OfferingsFields({ values, errors, update }: BusinessFieldsProps) {
  return (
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
  );
}

function OfferingsSection(props: BusinessFieldsProps) {
  return (
    <section className={ui.section} aria-labelledby="s1-offer">
      <h2 id="s1-offer" className={ui.sectionTitle}>
        What you do and who you serve
      </h2>
      <p className={ui.sectionHint}>
        One item per line. Leave a field blank if it is not confirmed yet — we will record it as an
        open question.
      </p>
      <OfferingsFields {...props} />
    </section>
  );
}

function GoalsSection({ values, errors, update }: BusinessFieldsProps) {
  return (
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
  );
}

interface BusinessContextStepProps {
  initial?: BusinessProfile;
  busy: boolean;
  onBack?: () => void;
  onSubmit: (_profile: BusinessProfile) => void;
}

export function BusinessContextStep({
  initial,
  busy,
  onBack,
  onSubmit,
}: BusinessContextStepProps) {
  const [values, setValues] = useState<BusinessContextFormValues>(() =>
    initial ? businessContextToForm(initial) : { ...DEMO_BUSINESS_CONTEXT },
  );
  const [errors, setErrors] = useState<FormErrors>({});
  const [aiAssisted, setAiAssisted] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);

  useAgentContext({
    description:
      "Current Business Context form values for AMO wizard step 1. These are unsaved drafts until the user clicks Save & continue; treat them as unconfirmed.",
    value: {
      companyName: values.companyName,
      industry: values.industry,
      website: values.website,
      description: values.description,
      offerings: values.offerings,
      segments: values.segments,
      geography: values.geography,
      objectives: values.objectives,
      stepSaved: Boolean(initial),
      aiAssisted,
    },
  });

  useFrontendTool({
    name: "fillBusinessContextForm",
    description:
      "Suggest values for the visible AMO Business Context form. Use only facts the user or their saved workspace supports. Omit fields you are not changing; list fields are arrays. The changes are drafts until the user reviews and saves the step.",
    parameters: fillBusinessContextFormParameters,
    handler: async (action) => {
      const parsed = fillBusinessContextFormParameters.safeParse(action);
      if (!parsed.success) {
        return `Could not update the business context form: ${parsed.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; ")}`;
      }
      const labels = businessContextSuggestionLabels(parsed.data);
      if (labels.length === 0) return "No business context fields were changed.";
      setValues((current) => applyBusinessContextFormSuggestion(current, parsed.data));
      setAiAssisted(true);
      setErrors({});
      return `Updated the Business Context form fields: ${labels.join(", ")}. These are unconfirmed suggestions; ask the user to review and click Save & continue.`;
    },
  });

  const update: BusinessUpdate = (key) => (value) => {
    setValues((previous) => ({ ...previous, [key]: value }));
  };

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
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

  const fields: BusinessFieldsProps = { values, errors, update };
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
        Manual or AI-assisted entry — website research is not connected, so every field you fill
        is marked confirmed when you save. Leave an optional field blank to record it as an open
        question instead of guessing.
      </InfoNote>
      <AgencyBasicsSection {...fields} />
      <OfferingsSection {...fields} />
      <GoalsSection {...fields} />
      <StepActions
        busy={busy}
        busyLabel="Saving…"
        submitLabel="Save & continue"
        onBack={onBack}
        note="Step 1 of 4 saved to your account draft."
      />
    </form>
  );
}
