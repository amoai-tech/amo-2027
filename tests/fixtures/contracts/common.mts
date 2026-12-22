/**
 * Shared helpers and deterministic constants for the AMO-74 contract tests.
 * Lives under `tests/fixtures/` so the `tests/*.test.mts` glob does not run it.
 */
import assert from "node:assert/strict";
import type { ZodTypeAny } from "zod";

export function issueText(result: { success: true; data: unknown } | { success: false; error: { issues: Array<{ path: Array<string | number>; message: string }> } }): string {
  if (result.success) return "";
  return result.error.issues
    .map((issue) => `${issue.path.join(".") || "<root>"}:${issue.message}`)
    .join(" | ");
}

export function expectValid(schema: ZodTypeAny, value: unknown, label: string): any {
  const result = schema.safeParse(value);
  if (!result.success) {
    assert.fail(`${label}: expected valid, got ${issueText(result)}`);
  }
  return result.data;
}

export function expectInvalid(schema: ZodTypeAny, value: unknown, label: string, fragment?: string): void {
  const result = schema.safeParse(value);
  assert.equal(result.success, false, `${label}: expected invalid but parsed successfully`);
  if (result.success) return;
  if (fragment !== undefined) {
    const text = issueText(result);
    assert.ok(text.includes(fragment), `${label}: expected issue containing "${fragment}", got: ${text}`);
  }
}

/** Valid v4 UUIDs with deterministic suffixes. */
export const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const FIXED_CREATED = "2026-12-22T14:45:00.000Z";
export const FIXED_EVIDENCE = "2026-12-22T14:50:00.000Z";
export const FIXED_SUGGESTION = "2026-12-22T14:58:00.000Z";
export const FIXED_CAPTURED = "2026-12-22T15:05:00.000Z";
export const FIXED_APPROVED = "2026-12-22T15:10:00.000Z";

export type Loose = Record<string, any>;
