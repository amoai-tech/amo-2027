import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/lib/supabase/database.types";
import {
  strategyWorkspaceStateSchema,
  type StrategyWorkspaceState,
} from "@/lib/contracts";
import { StrategyWorkspaceConflictError } from "./errors";
import type { StrategyWorkspaceStore } from "./state";

/**
 * Supabase-backed StrategyWorkspaceStore.
 *
 * The RPC derives the owner from the verified JWT; the `userId` captured here
 * is the route's verified session id. The store asserts every call uses that
 * same id, so a bug cannot accidentally address another owner's verified
 * session. No caller can pass an arbitrary owner id to the database.
 *
 * The table holds the collaboration draft only. Confirmed wizard answers and
 * approval remain in wizard_sessions/wizard_answers through their existing
 * RPCs.
 */

const workspaceRowSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    state: z.unknown(),
  })
  .passthrough();

const getWorkspaceSchema = z
  .object({
    workspace: workspaceRowSchema.nullable(),
  })
  .passthrough();

const saveWorkspaceSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      workspace: workspaceRowSchema,
    })
    .passthrough(),
  z
    .object({
      ok: z.literal(false),
      reason: z.enum(["conflict", "invalid_state", "invalid_revision"]),
      revision: z.number().int().nonnegative().optional(),
    })
    .passthrough(),
]);

function unavailable(): Error {
  return new Error("The strategy workspace could not be loaded or saved.");
}

export function createSupabaseStrategyWorkspaceStore(
  client: SupabaseClient<Database>,
  userId: string,
): StrategyWorkspaceStore {
  function assertUser(candidate: string): void {
    if (candidate !== userId) {
      throw new Error("The strategy workspace owner does not match the verified session.");
    }
  }

  function parseRow(row: z.infer<typeof workspaceRowSchema>): StrategyWorkspaceState {
    const parsed = strategyWorkspaceStateSchema.parse(row.state);
    if (parsed.revision !== row.revision) {
      throw new Error("The strategy workspace revision is inconsistent.");
    }
    return parsed;
  }

  return {
    async get(candidateUserId) {
      assertUser(candidateUserId);
      const { data, error } = await client.rpc("get_strategy_workspace");
      if (error) throw unavailable();
      const envelope = getWorkspaceSchema.safeParse(data);
      if (!envelope.success) throw unavailable();
      if (envelope.data.workspace === null) return undefined;
      return parseRow(envelope.data.workspace);
    },

    async set(candidateUserId, state, expectedRevision) {
      assertUser(candidateUserId);
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        throw new Error("The strategy workspace revision is invalid.");
      }
      const next = strategyWorkspaceStateSchema.parse({
        ...state,
        revision: expectedRevision + 1,
      });
      const { data, error } = await client.rpc("save_strategy_workspace", {
        p_state: next,
        p_expected_revision: expectedRevision,
      });
      if (error) throw unavailable();
      const result = saveWorkspaceSchema.safeParse(data);
      if (!result.success) throw unavailable();
      if (!result.data.ok) {
        if (result.data.reason === "conflict") {
          throw new StrategyWorkspaceConflictError();
        }
        throw new Error("The strategy workspace could not be saved.");
      }
      if (result.data.workspace.revision !== expectedRevision + 1) {
        throw new Error("The strategy workspace revision did not advance as expected.");
      }
      parseRow(result.data.workspace);
    },
  };
}
