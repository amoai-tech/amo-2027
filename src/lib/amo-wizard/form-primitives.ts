/**
 * AMO 2027 wizard — shared parsing helpers for the step 1/2 forms (textareas
 * to lists, whole-number counts and major-unit budget amounts).
 */
import { MAX_BUDGET_MINOR } from "@/lib/contracts";

/** Split a textarea into trimmed, non-empty, de-duplicated lines. */
export function parseLines(text: string): string[] {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const item = raw.trim();
    if (item === "" || seen.has(item)) continue;
    seen.add(item);
    items.push(item);
  }
  return items;
}

export function formatLines(items: ReadonlyArray<string>): string {
  return items.join("\n");
}

export function parseNonNegativeIntText(text: string): { value?: number; error?: string } {
  const trimmed = text.trim();
  if (trimmed === "") return {};
  if (!/^\d+$/.test(trimmed)) return { error: "Enter a whole number, or leave blank if unknown." };
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value > 1_000_000) {
    return { error: "Enter a whole number up to 1,000,000." };
  }
  return { value };
}

/** Parse a whole/major-unit amount with up to two decimals into minor units. */
export function parseBudgetMajorText(text: string): { value?: number | null; error?: string } {
  const trimmed = text.replace(/,/g, "").trim();
  if (trimmed === "") return { value: null };
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    return { error: "Enter an amount in whole dollars (up to 2 decimals), or leave blank if unknown." };
  }
  const minor = Math.round(Number(trimmed) * 100);
  if (!Number.isSafeInteger(minor) || minor > MAX_BUDGET_MINOR) {
    return { error: "That budget is larger than the supported range." };
  }
  return { value: minor };
}

