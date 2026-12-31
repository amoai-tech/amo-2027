"use client";

/**
 * Move focus to the step heading and scroll to the top when the view step
 * changes — not on first paint, so screen readers do not lose page context.
 */
import { useEffect, useRef, type RefObject } from "react";
import type { ViewStep } from "./wizard-model";

export function useWizardHeadingFocus(
  step: ViewStep,
  enabled: boolean,
): RefObject<HTMLHeadingElement | null> {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const readyRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    if (!readyRef.current) {
      readyRef.current = true;
      return;
    }
    headingRef.current?.focus({ preventScroll: true });
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [step, enabled]);

  return headingRef;
}
