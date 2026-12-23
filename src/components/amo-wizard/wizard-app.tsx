"use client";

/**
 * `/wizard` — orchestrator for the four-stage AMO 2027 real-estate journey
 * plus the Launch handoff.
 *
 * All persistence and the approval commit go through the isolated
 * `WizardGateway` (`src/lib/amo-wizard/gateway.ts`), which validates against
 * the shared contracts. Today that gateway is a localStorage mock; the lead
 * replaces it with the Supabase RPCs without changing this component. The
 * Launch "Approve & create project" button is the only caller of
 * `gateway.approve`, and it never builds a project from local UI state.
 *
 * State and actions live in small hooks (`use-wizard-*.ts`); presentation is
 * split across `wizard-workspace.tsx`, `wizard-state-screens.tsx`,
 * `wizard-approved.tsx` and `steps/*`.
 */
import { useRouter } from "next/navigation";
import { getWizardGateway, type WizardGateway } from "@/lib/amo-wizard/gateway";
import { useWizardActions } from "./use-wizard-actions";
import { useWizardDerived } from "./use-wizard-derived";
import { useWizardFeedback } from "./use-wizard-feedback";
import { useWizardHeadingFocus } from "./use-wizard-heading-focus";
import { useWizardLoad } from "./use-wizard-load";
import { WizardApproved } from "./wizard-approved";
import { WizardLoadError, WizardLoading } from "./wizard-state-screens";
import { WizardWorkspace } from "./wizard-workspace";

interface WizardAppProps {
  gateway?: WizardGateway;
}

function LoadErrorScreen({
  message,
  busy,
  onRetry,
  onReset,
}: {
  message: string;
  busy: boolean;
  onRetry: () => void;
  onReset: () => void;
}) {
  return <WizardLoadError message={message} busy={busy} onRetry={onRetry} onReset={onReset} />;
}

export function WizardApp({ gateway: gatewayProp }: WizardAppProps = {}) {
  const gateway = gatewayProp ?? getWizardGateway();
  const router = useRouter();
  const load = useWizardLoad(gateway);
  const feedback = useWizardFeedback();
  const draft = load.load.status === "ready" ? load.load.draft : undefined;
  const derived = useWizardDerived(draft);
  const actions = useWizardActions({ gateway, router, load, feedback });
  const headingRef = useWizardHeadingFocus(load.viewStep, draft !== undefined);

  if (load.load.status === "loading") return <WizardLoading />;
  if (load.load.status === "error") {
    return (
      <LoadErrorScreen
        message={load.load.message}
        busy={feedback.busy !== null}
        onRetry={() => {
          load.retry();
        }}
        onReset={() => {
          void actions.recoverFromLoadError();
        }}
      />
    );
  }

  const readyDraft = load.load.draft;
  if (readyDraft.status === "approved") {
    return (
      <WizardApproved
        draft={readyDraft}
        busy={feedback.busy}
        actionError={feedback.actionError}
        notice={feedback.notice}
        headingRef={headingRef}
        onStartNewPlan={() => {
          actions.startNewPlan();
        }}
      />
    );
  }

  return (
    <WizardWorkspace
      draft={readyDraft}
      viewStep={load.viewStep}
      derived={derived}
      actions={actions}
      feedback={feedback}
      headingRef={headingRef}
    />
  );
}
