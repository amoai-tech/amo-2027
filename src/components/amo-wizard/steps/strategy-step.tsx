/* eslint-disable @typescript-eslint/no-unused-vars -- type-only callback parameter names (Codacy false positives) */
"use client";

/**
 * Step 4 — Strategy brief. Shows the generated brief (or the frozen review at
 * the reviewed revision) and asks for one explicit save + review action.
 * Saving freezes the exact snapshot; nothing is created here.
 */
import type { StrategyBrief } from "@/lib/contracts";
import { AlertIcon, ArrowLeftIcon, ArrowRightIcon } from "../amo-ui";
import { InfoNote } from "../form-controls";
import { StrategyPreview } from "./strategy-preview";
import ui from "../amo-ui.module.css";

function StrategyNotReady({ onBack }: { onBack: () => void }) {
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

function StrategyActions({
  frozen,
  busy,
  onBack,
  onContinue,
  onSave,
}: {
  frozen: boolean;
  busy: boolean;
  onBack: () => void;
  onContinue: () => void;
  onSave: () => void;
}) {
  return (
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
            onClick={onSave}
            disabled={busy}
            aria-busy={busy || undefined}
          >
            {busy ? "Preparing review…" : "Save plan & continue to launch"}
            <ArrowRightIcon />
          </button>
        )}
      </div>
    </div>
  );
}

export function StrategyStep({
  brief,
  frozen,
  revision,
  busy,
  onBack,
  onContinue,
  onSubmit,
}: {
  brief?: StrategyBrief;
  frozen: boolean;
  revision: number;
  busy: boolean;
  onBack: () => void;
  onContinue: () => void;
  onSubmit: (_brief: StrategyBrief) => void;
}) {
  if (!brief) return <StrategyNotReady onBack={onBack} />;
  return (
    <div className={ui.form}>
      {frozen ? (
        <InfoNote tone="frozen">
          Review frozen at revision {revision}. This is the exact snapshot that approval will copy
          into the project. Nothing has been created yet.
        </InfoNote>
      ) : (
        <InfoNote>
          Preview generated from your saved answers. Saving freezes this exact brief for approval;
          nothing is created until you approve at Launch.
        </InfoNote>
      )}
      <StrategyPreview brief={brief} />
      <StrategyActions
        frozen={frozen}
        busy={busy}
        onBack={onBack}
        onContinue={onContinue}
        onSave={() => {
          onSubmit(brief);
        }}
      />
    </div>
  );
}
