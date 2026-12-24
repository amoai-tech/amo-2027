/**
 * AMO 2027 — small deterministic helpers shared by strategy planning.
 * Pure functions: no model, network or clock access.
 */
import { createHash } from "node:crypto";

/** Trim and bound text to a maximum length without leaving a trailing space. */
export function clip(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : trimmed.slice(0, max).trimEnd();
}

export function lowerFirst(text: string): string {
  return text.length === 0 ? text : text.charAt(0).toLowerCase() + text.slice(1);
}

/** Join names as "A", "A and B" or "A, B, and C". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "the selected services";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

/** De-duplicate while preserving first-seen order. */
export function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/** Stable, RFC-9562-v4-shaped UUID derived from content (no randomness). */
export function stableUuid(seed: string): string {
  const hash = createHash("sha256").update(seed).digest("hex");
  const variant = ((Number.parseInt(hash.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, "0");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-${variant}${hash.slice(18, 20)}-${hash.slice(20, 32)}`;
}
