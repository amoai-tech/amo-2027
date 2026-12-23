/** Small deterministic helpers shared by the AMO 2027 wizard libs. */

/**
 * Clip text to a maximum length (contracts bound many strings). Prefers a
 * word boundary and appends an ellipsis when it had to cut.
 */
export function clip(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  if (max <= 1) return trimmed.slice(0, Math.max(0, max));
  const hard = trimmed.slice(0, max - 1);
  const lastSpace = hard.lastIndexOf(" ");
  const cut = lastSpace > max * 0.6 ? hard.slice(0, lastSpace) : hard;
  return `${cut.trimEnd()}…`;
}

/**
 * Deterministic RFC 4122 v4-shaped UUID for mock roadmap entities. Matches the
 * `00000000-0000-4000-8000-<counter>` convention used by the contract fixtures
 * so generated data is reproducible across reloads and tests.
 */
export function fixedUuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

/** Stable deep equality for contract-parsed values (deterministic key order). */
export function jsonEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** De-duplicate strings while preserving first-seen order. */
export function uniqueStrings(values: ReadonlyArray<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}
