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

/** Recursively sort object keys so equality does not depend on key insertion order. */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) sorted[key] = canonicalize(source[key]);
    return sorted;
  }
  return value;
}

/**
 * Key-order-independent deep equality for contract values.
 *
 * Unchanged-save detection and snapshot comparison must not depend on object
 * key insertion order: a server/JSON round-trip can reorder keys, and a naive
 * `JSON.stringify` comparison would misread the same answer as a change (bump
 * the revision and drop a frozen review). Arrays stay order-sensitive.
 */
export function jsonEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonicalize(a)) === JSON.stringify(canonicalize(b));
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
