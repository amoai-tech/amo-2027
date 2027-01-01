"use client";

/**
 * Wizard actions. Every mutation goes through the isolated gateway; the Launch
 * approval is the only caller of `gateway.approve`. Each hook stays small so
 * the component layer only composes them. Handlers are wrapped with `void` at
 * call sites so no promise is handed to a void-returning DOM prop.
 */
import { useCallback } from "react";
import type { StrategyBrief } from "@/lib/contracts";
import { useRouter } from "next/navigation";
import { AmoWizardError, userMessage } from "@/lib/amo-wizard/errors";
import type { WizardGateway } from "@/lib/amo-wizard/gateway";
import { canOpenStep, deriveViewStep, type StepAnswerInput } from "@/lib/amo-wizard/state";
import type { WizardFeedback } from "./use-wizard-feedback";
import type { WizardLoadApi } from "./use-wizard-load";
import type { WizardAiApi } from "./use-wizard-ai";
import { RELOAD_CODES, toSaveRequest, type ViewStep } from "./wizard-model";

type Router = ReturnType<typeof useRouter>;
export type ActionErrorHandler = (error: unknown) => Promise<void>;

export interface ActionContext {
  gateway: WizardGateway;
  load: WizardLoadApi;
  feedback: WizardFeedback;
  ai?: Pick<WizardAiApi, "sync">;
}

/** Show the error; for conflict/corruption codes reload the newest saved draft. */
export function useActionErrorHandler({ gateway, load, feedback }: ActionContext): ActionErrorHandler {
  const { setDraft, setViewStep, setLoadError } = load;
  const { setActionError } = feedback;
  return useCallback(
    async (error: unknown): Promise<void> => {
      setActionError(userMessage(error));
      const code = error instanceof AmoWizardError ? error.code : null;
      if (!code || !RELOAD_CODES.has(code)) return;
      try {
        const latest = await gateway.loadDraft();
        if (!latest) return;
        setDraft(latest);
        setViewStep(deriveViewStep(latest));
      } catch (reloadError) {
        setLoadError(userMessage(reloadError));
      }
    },
    [gateway, setActionError, setDraft, setViewStep, setLoadError],
  );
}

export function useSubmitStep({
  gateway,
  load,
  feedback,
  ai,
  handleActionError,
}: ActionContext & { handleActionError: ActionErrorHandler }): (input: StepAnswerInput) => Promise<void> {
  const { load: state, setDraft, setViewStep } = load;
  const { busy, setBusy, clearMessages, setNotice } = feedback;
  return useCallback(
    async (input: StepAnswerInput): Promise<void> => {
      if (state.status !== "ready" || busy !== null) return;
      setBusy("saving");
      clearMessages();
      try {
        const next = await gateway.saveStep(toSaveRequest(input, state.draft));
        setDraft(next);
        setViewStep((input.step + 1) as ViewStep);
        setNotice(`Step ${input.step} saved to your account draft.`);
        await ai?.sync(input);
      } catch (error) {
        await handleActionError(error);
      } finally {
        setBusy(null);
      }
    },
    [gateway, state, busy, setDraft, setViewStep, setBusy, clearMessages, setNotice, ai, handleActionError],
  );
}

export function useSubmitStrategy({
  gateway,
  load,
  feedback,
  ai,
  handleActionError,
}: ActionContext & { handleActionError: ActionErrorHandler }): (brief: StrategyBrief) => Promise<void> {
  const { load: state, setDraft, setViewStep } = load;
  const { busy, setBusy, clearMessages, setNotice } = feedback;
  return useCallback(
    async (brief: StrategyBrief): Promise<void> => {
      if (state.status !== "ready" || busy !== null || state.draft.status === "approved") return;
      setBusy("reviewing");
      clearMessages();
      try {
        let next = await gateway.saveStep({
          step: 4,
          sessionId: state.draft.id,
          expectedRevision: state.draft.revision,
          answers: brief,
        });
        setDraft(next);
        await ai?.sync({ step: 4, answers: brief });
        next = await gateway.prepareReview({ sessionId: next.id, expectedRevision: next.revision });
        setDraft(next);
        setViewStep(5);
        setNotice(`Review frozen at revision ${next.revision}. Nothing is created until you approve.`);
      } catch (error) {
        await handleActionError(error);
      } finally {
        setBusy(null);
      }
    },
    [gateway, state, busy, setDraft, setViewStep, setBusy, clearMessages, setNotice, ai, handleActionError],
  );
}

export function useApprove({
  gateway,
  router,
  load,
  feedback,
  handleActionError,
}: ActionContext & { router: Router; handleActionError: ActionErrorHandler }): () => Promise<void> {
  const { load: state } = load;
  const { busy, setBusy, clearMessages } = feedback;
  return useCallback(
    async (): Promise<void> => {
      if (state.status !== "ready" || busy !== null) return;
      setBusy("approving");
      clearMessages();
      try {
        // The ONLY project-creating call. The gateway (future: approve_wizard
        // RPC) validates the frozen revision, commits the project and returns it.
        await gateway.approve({ sessionId: state.draft.id, expectedRevision: state.draft.revision });
        router.push("/app/dashboard");
      } catch (error) {
        await handleActionError(error);
        setBusy(null);
      }
    },
    [gateway, router, state, busy, setBusy, clearMessages, handleActionError],
  );
}

export interface ResetActions {
  resetDemo: () => void;
  startNewPlan: () => void;
}

/** Reset the draft (with confirmation for the header "Reset demo draft" action). */
export function useResetDraft({ gateway, load, feedback }: ActionContext): ResetActions {
  const { setDraft, setViewStep } = load;
  const { busy, setBusy, setActionError, clearMessages, setNotice } = feedback;

  const resetWith = useCallback(
    async (message: string, askFirst: boolean): Promise<void> => {
      if (busy) return;
      if (askFirst && typeof window !== "undefined") {
        const confirmed = window.confirm(
          "Reload the saved plan? Unsaved form edits may be lost. Your approved project stays on the dashboard.",
        );
        if (!confirmed) return;
      }
      setBusy("resetting");
      clearMessages();
      try {
        const fresh = askFirst
          ? (await gateway.loadDraft()) ?? await gateway.startDraft()
          : await gateway.resetDraft();
        setDraft(fresh);
        setViewStep(deriveViewStep(fresh));
        setNotice(message);
      } catch (error) {
        setActionError(userMessage(error));
      } finally {
        setBusy(null);
      }
    },
    [gateway, busy, setDraft, setViewStep, setBusy, setActionError, clearMessages, setNotice],
  );

  const resetDemo = useCallback(() => {
    void resetWith(
      "Saved plan reloaded.",
      true,
    );
  }, [resetWith]);

  const startNewPlan = useCallback(() => {
    void resetWith(
      "Started a new plan draft. Your approved project stays on the dashboard until a new plan is approved.",
      false,
    );
  }, [resetWith]);

  return { resetDemo, startNewPlan };
}

/** Recover from a corrupt/unreadable draft by clearing it and starting fresh. */
export function useRecoverFromLoadError({ gateway, load, feedback }: ActionContext): () => Promise<void> {
  const { setDraft, setViewStep, setLoadError } = load;
  const { busy, setBusy, setNotice, clearMessages } = feedback;
  return useCallback(async (): Promise<void> => {
    if (busy) return;
    setBusy("resetting");
    clearMessages();
    try {
      const fresh = await gateway.startDraft();
      setDraft(fresh);
      setViewStep(deriveViewStep(fresh));
      setNotice("Saved plan resumed.");
    } catch (error) {
      setLoadError(userMessage(error));
    } finally {
      setBusy(null);
    }
  }, [gateway, busy, setDraft, setViewStep, setLoadError, setBusy, setNotice, clearMessages]);
}

/** Navigate between reachable wizard steps, clearing transient messages. */
export function useGoToStep({ load, feedback }: { load: WizardLoadApi; feedback: WizardFeedback }): (step: ViewStep) => void {
  const { load: state, setViewStep } = load;
  const { setActionError, setNotice } = feedback;
  return useCallback(
    (step: ViewStep): void => {
      if (state.status !== "ready" || !canOpenStep(state.draft, step)) return;
      setViewStep(step);
      setActionError(null);
      setNotice(null);
    },
    [state, setViewStep, setActionError, setNotice],
  );
}

export interface WizardActions {
  submitStep: (input: StepAnswerInput) => Promise<void>;
  submitStrategy: (brief: StrategyBrief) => Promise<void>;
  approve: () => Promise<void>;
  resetDemo: () => void;
  startNewPlan: () => void;
  recoverFromLoadError: () => Promise<void>;
  goToStep: (step: ViewStep) => void;
}

/** Compose all wizard actions from the small hooks above. */
export function useWizardActions({
  gateway,
  router,
  load,
  feedback,
  ai,
}: ActionContext & { router: Router }): WizardActions {
  const handleActionError = useActionErrorHandler({ gateway, load, feedback });
  const submitStep = useSubmitStep({ gateway, load, feedback, ai, handleActionError });
  const submitStrategy = useSubmitStrategy({ gateway, load, feedback, ai, handleActionError });
  const approve = useApprove({ gateway, router, load, feedback, handleActionError });
  const { resetDemo, startNewPlan } = useResetDraft({ gateway, load, feedback });
  const recoverFromLoadError = useRecoverFromLoadError({ gateway, load, feedback });
  const goToStep = useGoToStep({ load, feedback });
  return { submitStep, submitStrategy, approve, resetDemo, startNewPlan, recoverFromLoadError, goToStep };
}
