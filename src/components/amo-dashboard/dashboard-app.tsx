"use client";

/**
 * `/app/dashboard` — approved-project dashboard for the real-estate journey.
 *
 * Reads the committed project through the `DashboardDataSource` boundary
 * (`src/lib/amo-dashboard/data.ts`) and derives all display data with
 * `buildDashboardView` during render (`useMemo` + try/catch), so the content
 * never flashes an error card before appearing. Today the source is the mock
 * localStorage project written by the approval boundary; swapping it for the
 * authorized server query requires no UI changes. Loading, empty and error
 * states plus a render error boundary keep the page resilient.
 */
import { useCallback, useMemo, useState } from "react";
import type { ApprovedProjectSnapshot } from "@/lib/contracts";
import { resetDemoData, type DashboardDataSource } from "@/lib/amo-dashboard/data";
import { AmoShell } from "../amo-wizard/amo-ui";
import { deriveDashboardView } from "./dashboard-model";
import { DashboardSkeleton } from "./dashboard-skeleton";
import {
  DashboardDeriveError,
  DashboardEmpty,
  DashboardError,
  DashboardErrorBoundary,
} from "./dashboard-states";
import { useDashboardProject } from "./use-dashboard-project";
import { DashboardContent } from "./dashboard-view";
import ui from "../amo-wizard/amo-ui.module.css";

function DashboardReady({
  project,
  onRetry,
}: {
  project: ApprovedProjectSnapshot;
  onRetry: () => void;
}) {
  const derived = useMemo(() => deriveDashboardView(project), [project]);
  if (derived.kind === "error") return <DashboardDeriveError onRetry={onRetry} />;
  return (
    <DashboardErrorBoundary>
      <DashboardContent view={derived.view} />
    </DashboardErrorBoundary>
  );
}

interface DashboardAppProps {
  /** Verified signed-in user id; scopes the mock project/draft storage. */
  userId: string;
  source?: DashboardDataSource;
  accountEmail?: string | null;
}

export function DashboardApp({ userId, source, accountEmail }: DashboardAppProps) {
  const { state, retry } = useDashboardProject(userId, source);
  const [resetError, setResetError] = useState<string | null>(null);

  const resetAndRetry = useCallback(() => {
    setResetError(null);
    try {
      resetDemoData(userId);
      retry();
    } catch (error) {
      setResetError(
        error instanceof Error && error.message.trim() !== ""
          ? error.message
          : "The demo data could not be reset.",
      );
    }
  }, [retry, userId]);

  return (
    <AmoShell active="dashboard" accountEmail={accountEmail}>
      <div className={ui.dashboardWrap}>
        {state.status === "loading" ? <DashboardSkeleton /> : null}
        {state.status === "empty" ? <DashboardEmpty /> : null}
        {state.status === "error" ? (
          <DashboardError
            message={state.message}
            code={state.code}
            resetError={resetError}
            onRetry={() => {
              setResetError(null);
              retry();
            }}
            onReset={resetAndRetry}
          />
        ) : null}
        {state.status === "ready" ? (
          <DashboardReady project={state.project} onRetry={retry} />
        ) : null}
      </div>
    </AmoShell>
  );
}
