"use client";

/** Small presentation helpers shared by the wizard step components. */
import type { RefObject } from "react";
import type { FormErrors } from "@/lib/amo-wizard/errors";
import ui from "../amo-ui.module.css";

/** Move focus to the error summary after a failed submit. */
export function focusSummary(summaryRef: RefObject<HTMLDivElement | null>): void {
  if (typeof window === "undefined") return;
  window.requestAnimationFrame(() => {
    summaryRef.current?.focus();
  });
}

export function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function levelClass(level: "low" | "medium" | "high"): string {
  switch (level) {
    case "high":
      return ui.levelHigh;
    case "medium":
      return ui.levelMedium;
    case "low":
      return ui.levelLow;
  }
}

export function levelLabel(level: "low" | "medium" | "high"): string {
  switch (level) {
    case "high":
      return "High";
    case "medium":
      return "Medium";
    case "low":
      return "Low";
  }
}

/** Read one field error without dynamic object indexing. */
export function pickError(errors: FormErrors, key: string): string | undefined {
  for (const [entryKey, message] of Object.entries(errors)) {
    if (entryKey === key) return message;
  }
  return undefined;
}

/** Copy an error map without the listed keys (used to clear one card's errors). */
export function omitErrorKeys(errors: FormErrors, keys: ReadonlyArray<string>): FormErrors {
  const omit = new Set(keys);
  return Object.fromEntries(Object.entries(errors).filter(([key]) => !omit.has(key)));
}
