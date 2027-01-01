import {
  approvedProjectSnapshotSchema,
  approveWizardInputSchema,
  prepareReviewInputSchema,
  saveWizardStepInputSchema,
  type StrategyWorkspaceState,
  wizardDraftSchema,
} from "@/lib/contracts";
import { createClient } from "@/lib/supabase/client";
import { createSupabaseStrategyWorkspaceStore } from "@/mastra/strategy/supabase-workspace-store";
import { AmoWizardError, type AmoWizardErrorCode } from "./errors";
import { syncAiWorkspaceStep } from "./ai-workspace-sync";
import type { WizardGateway } from "./gateway";

const codes: Record<string, AmoWizardErrorCode> = {
  AMO02: "NOT_FOUND", AMO03: "REVISION_CONFLICT",
  AMO04: "INVALID_STATE", AMO05: "INVALID_INPUT",
  AMO06: "CORRUPT_STATE", AMO07: "STEP_NOT_READY",
  AMO08: "ALREADY_APPROVED", AMO09: "REVIEW_NOT_READY",
  AMO10: "APPROVAL_NOT_READY", AMO11: "CORRUPT_STATE",
};

function checked<T>(result: { data: unknown; error: { code: string } | null },
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }): T {
  if (result.error) {
    const code = codes[result.error.code] ?? "STORAGE_UNAVAILABLE";
    throw new AmoWizardError(code, code === "REVISION_CONFLICT"
      ? "Your plan changed. Reload before continuing."
      : "Unable to complete this request. Please reload and try again.");
  }
  const parsed = schema.safeParse(result.data);
  if (!parsed.success) throw new AmoWizardError("CORRUPT_STATE", "The saved plan could not be validated.");
  return parsed.data;
}

export function createSupabaseWizardGateway(
  client = createClient(),
  ownerId?: string,
): WizardGateway {
  const aiStore = ownerId
    ? createSupabaseStrategyWorkspaceStore(client, ownerId)
    : null;
  const gateway: WizardGateway = {
    async loadDraft() {
      const result = await client.from("wizard_sessions")
        .select("id, schema_version, current_step, status, revision, reviewed_revision, review_snapshot, approved_at, created_at, updated_at, wizard_answers(step, answers, suggestions)")
        .in("status", ["draft", "review", "approved"])
        .order("updated_at", { ascending: false }).order("id", { ascending: false })
        .limit(1).maybeSingle();
      if (result.error) throw new AmoWizardError("STORAGE_UNAVAILABLE", "Unable to load your plan.");
      const row = result.data;
      if (!row) return null;
      return checked({ error: null, data: {
        schemaVersion: row.schema_version, id: row.id, currentStep: row.current_step,
        status: row.status, revision: row.revision,
        answers: Object.fromEntries(row.wizard_answers.map(a => ["step" + a.step, a.answers])),
        suggestions: Object.fromEntries(row.wizard_answers.filter(a => a.suggestions && Object.keys(a.suggestions).length).map(a => ["step" + a.step, a.suggestions])),
        reviewedRevision: row.reviewed_revision, reviewSnapshot: row.review_snapshot,
        approvedAt: row.approved_at, createdAt: row.created_at, updatedAt: row.updated_at,
      } }, wizardDraftSchema);
    },
    async startDraft() {
      return checked(await client.rpc("start_wizard", {}), wizardDraftSchema);
    },
    async saveStep(input) {
      const request = saveWizardStepInputSchema.parse(input);
      return checked(await client.rpc("save_wizard_step", {
        p_session_id: request.sessionId, p_expected_revision: request.expectedRevision,
        p_step: request.step, p_answers: request.answers,
        ...(request.suggestions === undefined ? {} : { p_suggestions: request.suggestions }),
      }), wizardDraftSchema);
    },
    async prepareReview(input) {
      const request = prepareReviewInputSchema.parse(input);
      return checked(await client.rpc("prepare_review", {
        p_session_id: request.sessionId, p_expected_revision: request.expectedRevision,
      }), wizardDraftSchema);
    },
    async approve(input) {
      const request = approveWizardInputSchema.parse(input);
      return checked(await client.rpc("approve_wizard", {
        p_session_id: request.sessionId, p_expected_revision: request.expectedRevision,
        p_expected_reviewed_revision: request.expectedRevision,
      }), approvedProjectSnapshotSchema);
    },
    async resetDraft() {
      // No abandon RPC exists yet. Never delete or overwrite an existing plan.
      return checked(await client.rpc("start_wizard", {}), wizardDraftSchema);
    },
  };
  if (!ownerId || !aiStore) return gateway;
  return {
    ...gateway,
    async loadAiWorkspace(): Promise<StrategyWorkspaceState | null> {
      return (await aiStore.get(ownerId)) ?? null;
    },
    async syncAiWorkspaceStep(input) {
      return syncAiWorkspaceStep(aiStore, ownerId, input);
    },
  };
}
