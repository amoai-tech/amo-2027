"use client";

/**
 * Derive the dashboard view model during render. A project that loaded but
 * cannot be summarised becomes an inline error state; it never throws during
 * render and never flashes an error card before the content exists.
 */
import type { ApprovedProjectSnapshot } from "@/lib/contracts";
import { buildDashboardView, type DashboardView } from "@/lib/amo-dashboard/view";

export type DashboardViewResult =
  | { kind: "ok"; view: DashboardView }
  | { kind: "error" };

export function deriveDashboardView(project: ApprovedProjectSnapshot): DashboardViewResult {
  try {
    return { kind: "ok", view: buildDashboardView(project) };
  } catch {
    return { kind: "error" };
  }
}
