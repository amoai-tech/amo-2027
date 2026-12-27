"use client";

/**
 * Dashboard empty / error states and the last-resort render error boundary.
 * A render bug in a server row must not blank the page.
 */
import { Component, type ErrorInfo, type ReactNode } from "react";
import Link from "next/link";
import { AlertIcon, ArrowRightIcon, FlagIcon } from "../amo-wizard/amo-ui";
import ui from "../amo-wizard/amo-ui.module.css";

export function DashboardEmpty() {
  return (
    <div className={ui.stateCard}>
      <span className={ui.stateIcon} aria-hidden="true">
        <FlagIcon />
      </span>
      <p className={ui.eyebrow}>Dashboard</p>
      <h1 className={ui.stateTitle}>No approved project yet</h1>
      <p className={ui.stateText}>
        Approve a plan in the wizard and it will appear here with its brief, roadmap, selected
        services and task progress. Nothing is shown until a project is committed.
      </p>
      <div className={ui.actionsRow}>
        <Link href="/wizard" className={ui.primaryButton}>
          Continue in wizard <ArrowRightIcon />
        </Link>
      </div>
      <p className={ui.stateFinePrint}>
        Already have a saved draft? The wizard picks up where you left off. Your saved plan is linked to your account.
      </p>
    </div>
  );
}

interface DashboardErrorProps {
  message: string;
  code: string | null;
  onRetry: () => void;
}

export function DashboardError({ message, onRetry }: DashboardErrorProps) {
  return (
    <div className={ui.stateCard} role="alert">
      <span className={ui.stateIcon} aria-hidden="true">
        <AlertIcon />
      </span>
      <p className={ui.eyebrow}>Dashboard</p>
      <h1 className={ui.stateTitle}>We could not load your project</h1>
      <p className={ui.stateText}>{message}</p>
      <div className={ui.actionsRow}>
        <button type="button" className={ui.primaryButton} onClick={onRetry}>
          Try again
        </button>
        <Link href="/wizard" className={ui.secondaryButton}>
          Open wizard
        </Link>
      </div>
      <p className={ui.stateFinePrint}>
        Retrying does not delete your saved plan or project.
      </p>
    </div>
  );
}

export function DashboardDeriveError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className={ui.stateCard} role="alert">
      <span className={ui.stateIcon} aria-hidden="true">
        <AlertIcon />
      </span>
      <p className={ui.eyebrow}>Dashboard</p>
      <h1 className={ui.stateTitle}>We could not display this project</h1>
      <p className={ui.stateText}>
        The saved project loaded but its summary could not be prepared. Try again, or open the
        wizard to start a new plan.
      </p>
      <div className={ui.actionsRow}>
        <button type="button" className={ui.primaryButton} onClick={onRetry}>
          Try again
        </button>
        <Link href="/wizard" className={ui.secondaryButton}>
          Open wizard
        </Link>
      </div>
    </div>
  );
}

export class DashboardErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Keep diagnostics in the console for local debugging; never surface internals in the UI.
    console.error("Dashboard render failed", error, info);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className={ui.stateCard} role="alert">
        <span className={ui.stateIcon} aria-hidden="true">
          <AlertIcon />
        </span>
        <p className={ui.eyebrow}>Dashboard</p>
        <h1 className={ui.stateTitle}>We could not display this project</h1>
        <p className={ui.stateText}>
          The saved project loaded but could not be rendered. Try again, or open the wizard to
          start a new plan.
        </p>
        <div className={ui.actionsRow}>
          <button
            type="button"
            className={ui.primaryButton}
            onClick={() => {
              this.setState({ failed: false });
            }}
          >
            Try again
          </button>
          <Link href="/wizard" className={ui.secondaryButton}>
            Open wizard
          </Link>
        </div>
        <p className={ui.stateFinePrint}>
          Demo data is stored in this browser only. No server data was changed.
        </p>
      </div>
    );
  }
}
