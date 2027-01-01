"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import {
  CopilotChatConfigurationProvider,
  CopilotPopup,
  useAgent,
  useAgentContext,
  useFrontendTool,
} from "@copilotkit/react-core/v2";
import { STRATEGY_AGENT_ID } from "@/lib/ai/strategy-agent";
import { acceptedServiceIds } from "@/lib/amo-wizard/ai-workspace-sync";
import type { WizardWorkspaceProps } from "./wizard-workspace";
import { WizardWorkspace } from "./wizard-workspace";
import type { WizardAiApi } from "./use-wizard-ai";
import { stepLabel } from "./wizard-model";

type WizardCopilotProps = Omit<
  WizardWorkspaceProps,
  "onOpenAssistant" | "aiAvailable" | "aiLoading" | "aiError"
> & { ai: WizardAiApi };

const WIZARD_ASSISTANT_INSTRUCTIONS = `You are embedded in the AMO 2027 Wizard at /wizard.

The visible form is the human confirmation surface:
- To fill or improve the current Business Context or Diagnostics step, call fillBusinessContextForm or fillDiagnosticsForm. Those values are drafts until the user clicks "Save & continue". Explain assumptions and ask the user to review.
- Do not call updateBusinessProfile or saveDiagnostics from this wizard. The wizard synchronizes saved step answers into your durable workspace automatically. You may call getBusinessProfile to read the saved facts.
- Only the current step's form tool is registered. If the user asks to edit a different step, ask them to open that step first.
- Use recommendServices only when the saved workspace has the profile and diagnostics; the wizard shows fresh recommendations from the workspace. Do not choose, accept or reject services for the user.
- The saved step-3 accepted service ids in the current wizard state are the customer's explicit selection. When the user asks for the strategy brief, call generateStrategyBrief with exactly those ids. Never invent or add a selection.
- After you update recommendations or a brief, the wizard refreshes when your run finishes. You may also call refreshWizardAiSuggestions.
- Never approve, create a project, or claim that the plan is approved. The user alone clicks the Launch button.`;

function WizardAssistant(props: WizardCopilotProps) {
  const { ai, ...workspaceProps } = props;
  const { draft, viewStep } = props;
  const [assistantOpen, setAssistantOpen] = useState(false);
  const { agent, isReady } = useAgent({ agentId: STRATEGY_AGENT_ID });
  const refreshAi = ai.refresh;

  useEffect(() => {
    if (!isReady) return;
    const subscription = agent.subscribe({
      onRunFinalized: () => {
        void refreshAi();
      },
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [agent, isReady, refreshAi]);

  useFrontendTool(
    {
      name: "refreshWizardAiSuggestions",
      description:
        "Refresh the wizard's AI recommendation and strategy suggestions from the durable workspace. Call after updating recommendations or a strategy brief.",
      parameters: z.object({}),
      handler: async () => {
        await refreshAi();
        return "The wizard's AI suggestions are refreshed.";
      },
    },
    [refreshAi],
  );

  const step3 = draft.answers.step3;
  const accepted = step3 ? acceptedServiceIds(step3) : [];
  const rejected = step3
    ? step3.recommendations
        .filter((recommendation) => recommendation.decision === "rejected")
        .map((recommendation) => recommendation.serviceId)
    : [];
  const savedSteps: Array<1 | 2 | 3 | 4> = [];
  if (draft.answers.step1) savedSteps.push(1);
  if (draft.answers.step2) savedSteps.push(2);
  if (draft.answers.step3) savedSteps.push(3);
  if (draft.answers.step4) savedSteps.push(4);
  const aiWorkspace = ai.workspace
    ? {
        revision: ai.workspace.revision,
        profileSaved: ai.workspace.profile !== null,
        diagnosticsSaved: ai.workspace.diagnostics !== null,
        recommendationIds: ai.workspace.recommendations.map((item) => item.serviceId),
        selectedServiceIds: ai.workspace.selectedServiceIds,
        hasStrategyBrief: ai.workspace.strategyBrief !== null,
      }
    : null;
  const displayedBrief =
    draft.status === "review" && draft.reviewSnapshot
      ? draft.reviewSnapshot.strategyBrief
      : props.derived.generatedBrief;
  const currentStrategyBrief = displayedBrief
    ? {
        source: props.derived.briefSource ?? null,
        selectedServiceIds: displayedBrief.selectedServiceIds,
        executiveSummary: displayedBrief.executiveSummary,
        nextAction: displayedBrief.nextAction,
        readiness: {
          level: displayedBrief.readiness.level,
          rationale: displayedBrief.readiness.rationale,
        },
        phases: displayedBrief.roadmap.phases.map((phase) => ({
          title: phase.title,
          tasks: phase.tasks.map((task) => task.title),
        })),
      }
    : null;

  useAgentContext({
    description: "AMO wizard assistant instructions",
    value: WIZARD_ASSISTANT_INSTRUCTIONS,
  });
  useAgentContext({
    description: "Current AMO wizard state",
    value: {
      currentStep: { number: viewStep, label: stepLabel(viewStep) },
      draftRevision: draft.revision,
      savedSteps,
      acceptedServiceIds: accepted,
      rejectedServiceIds: rejected,
      aiWorkspace,
      currentProposalSource: props.derived.proposalSource,
      currentStrategyBrief,
      aiSuggestionsLoading: ai.loading,
      aiSuggestionsError: ai.error,
    },
  });

  return (
    <>
      <WizardWorkspace
        {...workspaceProps}
        onOpenAssistant={() => {
          setAssistantOpen(true);
        }}
        aiAvailable={ai.available}
        aiLoading={ai.loading}
        aiError={ai.error}
      />
      <CopilotPopup
        open={assistantOpen}
        onOpenChange={setAssistantOpen}
        labels={{
          modalHeaderTitle: "AMO strategy assistant",
          welcomeMessageText:
            "Ask me to fill or improve this step, explain recommendations, or draft a strategy. I never approve your plan — you review, save and launch it.",
        }}
      />
    </>
  );
}

/**
 * Mount the AMO strategy agent on the wizard. The provider owns one conversation
 * across steps; the popup can be opened from the rail's assistant card.
 */
export function WizardCopilotSurface(props: WizardCopilotProps) {
  return (
    <CopilotChatConfigurationProvider agentId={STRATEGY_AGENT_ID}>
      <WizardAssistant {...props} />
    </CopilotChatConfigurationProvider>
  );
}
