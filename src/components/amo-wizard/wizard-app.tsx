"use client";

/**
 * `/wizard` — orchestrator for the four-stage AMO 2027 real-estate journey
 * plus the Launch handoff.
 *
 * All persistence and the approval commit go through the isolated
 * `WizardGateway` (`src/lib/amo-wizard/gateway.ts`), which validates against
 * the shared contracts. The default gateway calls the Supabase RPCs; the mock
 * gateway remains for offline tests. The Launch "Approve & create project"
 * button is the only caller of `gateway.approve`, and it never builds a
 * project from local UI state.
 *
 * State and actions live in small hooks (`use-wizard-*.ts`); presentation is
 * split across `wizard-workspace.tsx`, `wizard-state-screens.tsx`,
 * `wizard-approved.tsx` and `steps/*`.
 */
import type { RefObject } from "react";
import { useRouter } from "next/navigation";
import type { WizardDraft } from "@/lib/contracts";
import { getWizardGateway, type WizardGateway } from "@/lib/amo-wizard/gateway";
import { useWizardActions } from "./use-wizard-actions";
import { useWizardAiWorkspace } from "./use-wizard-ai";
import { useWizardDerived } from "./use-wizard-derived";
import { useWizardFeedback, type WizardFeedback } from "./use-wizard-feedback";
import { useWizardHeadingFocus } from "./use-wizard-heading-focus";
import { useWizardLoad } from "./use-wizard-load";
import type { WizardActions } from "./use-wizard-actions";
import { WizardApproved } from "./wizard-approved";
import { WizardCopilotSurface } from "./wizard-copilot";
import { WizardLoadError, WizardLoading } from "./wizard-state-screens";

interface WizardAppProps {
  /** Verified signed-in user id; scopes the mock draft/project storage. */
  userId: string;
  gateway?: WizardGateway;
  accountEmail?: string | null;
}

function ApprovedScreen({
  draft,
  feedback,
  actions,
  headingRef,
  accountEmail,
}: {
  draft: WizardDraft;
  feedback: WizardFeedback;
  actions: WizardActions;
  headingRef: RefObject<HTMLHeadingElement | null>;
  accountEmail?: string | null;
}) {
  return (
    <WizardApproved
      draft={draft}
      busy={feedback.busy}
      actionError={feedback.actionError}
      notice={feedback.notice}
      headingRef={headingRef}
      onStartNewPlan={() => {
        actions.startNewPlan();
      }}
      accountEmail={accountEmail}
    />
  );
}

function LoadErrorScreen({
  message,
  busy,
  onRetry,
  onReset,
  accountEmail,
}: {
  message: string;
  busy: boolean;
  onRetry: () => void;
  onReset: () => void;
  accountEmail?: string | null;
}) {
  return (
    <WizardLoadError
      message={message}
      busy={busy}
      onRetry={onRetry}
      onReset={onReset}
      accountEmail={accountEmail}
    />
  );
}

export function WizardApp(props: WizardAppProps) {
  return <WizardAccount key={props.userId} {...props} />;
}

function WizardAccount({ userId, gateway: gatewayProp, accountEmail }: WizardAppProps) {
  const gateway = gatewayProp ?? getWizardGateway(userId);
  const router = useRouter();
  const load = useWizardLoad(gateway);
  const feedback = useWizardFeedback();
  const draft = load.load.status === "ready" ? load.load.draft : undefined;
  const ai = useWizardAiWorkspace(gateway);
  const derived = useWizardDerived(draft, ai.workspace);
  const actions = useWizardActions({ gateway, router, load, feedback, ai });
  const headingRef = useWizardHeadingFocus(load.viewStep, draft !== undefined);

  if (load.load.status === "loading") return <WizardLoading accountEmail={accountEmail} />;
  if (load.load.status === "error") {
    return (
      <LoadErrorScreen
        message={load.load.message}
        busy={feedback.busy !== null}
        onRetry={() => {
          feedback.clearMessages();
          load.retry();
        }}
        onReset={() => {
          void actions.recoverFromLoadError();
        }}
        accountEmail={accountEmail}
      />
    );
  }

  const readyDraft = load.load.draft;
  if (readyDraft.status === "approved") {
    return (
      <ApprovedScreen
        draft={readyDraft}
        feedback={feedback}
        actions={actions}
        headingRef={headingRef}
        accountEmail={accountEmail}
      />
    );
  }

  return (
    <WizardCopilotSurface
      draft={readyDraft}
      viewStep={load.viewStep}
      formGeneration={load.formGeneration}
      derived={derived}
      actions={actions}
      feedback={feedback}
      headingRef={headingRef}
      accountEmail={accountEmail}
      ai={ai}
    />
  );
}
