"use client";

/**
 * `/wizard` — client controller for the four-stage AMO 2027 real-estate
 * journey plus the Launch handoff.
 *
 * All persistence and the approval commit go through the isolated
 * `WizardGateway` (`src/lib/amo-wizard/gateway.ts`), which validates against
 * the shared contracts. Today that gateway is a localStorage mock; the lead
 * replaces it with the Supabase RPCs without changing this component. The
 * Launch "Approve & create project" button is the only caller of
 * `gateway.approve`, and it never builds a project from local UI state.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { SaveWizardStepInput, StrategyBrief, WizardDraft } from "@/lib/contracts";
import { userMessage, AmoWizardError } from "@/lib/amo-wizard/errors";
import { getWizardGateway, type WizardGateway } from "@/lib/amo-wizard/gateway";
import {
  canOpenStep,
  deriveViewStep,
  isStepSaved,
  type StepAnswerInput,
  type StepNumber,
} from "@/lib/amo-wizard/state";
import {
  buildRecommendationProposals,
  decisionsFromRecommendationSet,
} from "@/lib/amo-wizard/recommendations";
import { buildStrategyBrief } from "@/lib/amo-wizard/strategy";
import { makeProjectName } from "@/lib/amo-wizard/approval";
import { formatIsoDateTime } from "@/lib/amo-wizard/format";
import { getServiceDisplay } from "@/lib/amo-wizard/catalog";
import {
  AlertIcon,
  AmoShell,
  ArrowRightIcon,
  CheckCircleIcon,
  CheckIcon,
  FlagIcon,
  LockIcon,
} from "./amo-ui";
import {
  BusinessContextStep,
  DiagnosticsStep,
  LaunchStep,
  RecommendationsStep,
  StrategyStep,
} from "./wizard-steps";
import ui from "./amo-ui.module.css";

type ViewStep = 1 | 2 | 3 | 4 | 5;
type Busy = "saving" | "reviewing" | "approving" | "resetting" | null;

const STEP_LABELS: Record<ViewStep, string> = {
  1: "Business context",
  2: "Diagnostics",
  3: "Recommendations",
  4: "Strategy brief",
  5: "Launch",
};

const STEP_META: Record<ViewStep, { eyebrow: string; title: string; lead: string }> = {
  1: {
    eyebrow: "Step 1 of 5 · Business context",
    title: "Tell us about your agency",
    lead: "Start with the basics. We use this to tailor diagnostics and recommendations — leave anything you do not know blank and we will record it as an open question.",
  },
  2: {
    eyebrow: "Step 2 of 5 · Diagnostics",
    title: "Where are leads slipping today?",
    lead: "Share goals, pain points, tools, volume and budget. This is what the strategy is built from, so be as specific as you can.",
  },
  3: {
    eyebrow: "Step 3 of 5 · Recommendations",
    title: "Choose the services that fit",
    lead: "Four services for a residential agency, based on your diagnostics. Accept or reject each one explicitly — nothing is created until you approve at Launch.",
  },
  4: {
    eyebrow: "Step 4 of 5 · Strategy brief",
    title: "Review your strategy and roadmap",
    lead: "This is the plan we will freeze for approval. Check the summary, readiness, scope and phased roadmap before you continue.",
  },
  5: {
    eyebrow: "Step 5 of 5 · Launch",
    title: "Approve and launch your project",
    lead: "Here is exactly what will be created. Approving is the only step that creates a project.",
  },
};

const VIEW_STEPS: readonly ViewStep[] = [1, 2, 3, 4, 5];

const RELOAD_CODES = new Set([
  "REVISION_CONFLICT",
  "SESSION_MISMATCH",
  "CORRUPT_STATE",
  "APPROVAL_NOT_READY",
  "ALREADY_APPROVED",
]);

function toSaveRequest(input: StepAnswerInput, draft: WizardDraft): SaveWizardStepInput {
  switch (input.step) {
    case 1:
      return { step: 1, sessionId: draft.id, expectedRevision: draft.revision, answers: input.answers };
    case 2:
      return { step: 2, sessionId: draft.id, expectedRevision: draft.revision, answers: input.answers };
    case 3:
      return { step: 3, sessionId: draft.id, expectedRevision: draft.revision, answers: input.answers };
    case 4:
      return { step: 4, sessionId: draft.id, expectedRevision: draft.revision, answers: input.answers };
  }
}

export function WizardApp({ gateway: gatewayProp }: { gateway?: WizardGateway } = {}) {
  const router = useRouter();
  const gatewayRef = useRef<WizardGateway | null>(null);
  const gateway = (gatewayRef.current ??= gatewayProp ?? getWizardGateway());

  const [draft, setDraft] = useState<WizardDraft | null>(null);
  const [viewStep, setViewStep] = useState<ViewStep>(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadNonce, setLoadNonce] = useState(0);
  const [busy, setBusy] = useState<Busy>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const didMountHeading = useRef(false);

  // Load (or start) the draft on mount and on explicit retry. `startDraft` is
  // idempotent, so React StrictMode's double-effect does not create two drafts.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const loaded = await gateway.startDraft();
        if (cancelled) return;
        setDraft(loaded);
        setViewStep(deriveViewStep(loaded));
        setLoadError(null);
      } catch (error) {
        if (cancelled) return;
        setLoadError(userMessage(error));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [gateway, loadNonce]);

  // Move focus to the new step heading and scroll to the top on navigation
  // (not on first paint, so screen readers do not lose the page context).
  useEffect(() => {
    if (loading || loadError || !draft) return;
    if (!didMountHeading.current) {
      didMountHeading.current = true;
      return;
    }
    headingRef.current?.focus({ preventScroll: true });
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [viewStep, loading, loadError, draft]);

  const handleActionError = useCallback(
    async (error: unknown) => {
      setActionError(userMessage(error));
      const code = error instanceof AmoWizardError ? error.code : null;
      if (!code || !RELOAD_CODES.has(code)) return;
      // The server (or another tab) has the newer state: reload it rather than
      // overwriting. The alert explains what happened.
      try {
        const latest = await gateway.loadDraft();
        if (latest) {
          setDraft(latest);
          setViewStep(deriveViewStep(latest));
        }
      } catch (reloadError) {
        setLoadError(userMessage(reloadError));
      }
    },
    [gateway],
  );

  const submitStep = useCallback(
    async (input: StepAnswerInput) => {
      if (!draft || busy) return;
      setBusy("saving");
      setActionError(null);
      setNotice(null);
      try {
        const next = await gateway.saveStep(toSaveRequest(input, draft));
        setDraft(next);
        setViewStep((input.step + 1) as ViewStep);
        setNotice(`Step ${input.step} saved to your draft in this browser.`);
      } catch (error) {
        await handleActionError(error);
      } finally {
        setBusy(null);
      }
    },
    [draft, busy, gateway, handleActionError],
  );

  const submitStrategy = useCallback(
    async (brief: StrategyBrief) => {
      if (!draft || busy || draft.status === "approved") return;
      setBusy("reviewing");
      setActionError(null);
      setNotice(null);
      try {
        let next = await gateway.saveStep({
          step: 4,
          sessionId: draft.id,
          expectedRevision: draft.revision,
          answers: brief,
        });
        setDraft(next);
        next = await gateway.prepareReview({ sessionId: next.id, expectedRevision: next.revision });
        setDraft(next);
        setViewStep(5);
        setNotice(`Review frozen at revision ${next.revision}. Nothing is created until you approve.`);
      } catch (error) {
        await handleActionError(error);
      } finally {
        setBusy(null);
      }
    },
    [draft, busy, gateway, handleActionError],
  );

  const approve = useCallback(async () => {
    if (!draft || busy) return;
    setBusy("approving");
    setActionError(null);
    setNotice(null);
    try {
      // The ONLY project-creating call. The gateway (future: approve_wizard
      // RPC) validates the frozen revision, commits the project and returns it.
      await gateway.approve({ sessionId: draft.id, expectedRevision: draft.revision });
      const latest = await gateway.loadDraft();
      if (latest) setDraft(latest);
      router.push("/app/dashboard");
    } catch (error) {
      await handleActionError(error);
      setBusy(null);
    }
  }, [draft, busy, gateway, handleActionError, router]);

  const resetWith = useCallback(
    async (message: string, askFirst: boolean) => {
      if (busy) return;
      if (askFirst && typeof window !== "undefined") {
        const confirmed = window.confirm(
          "Reset the demo draft? This clears the saved draft in this browser. A committed demo project stays on the dashboard.",
        );
        if (!confirmed) return;
      }
      setBusy("resetting");
      setActionError(null);
      setNotice(null);
      try {
        const fresh = await gateway.resetDraft();
        setDraft(fresh);
        setViewStep(1);
        setLoadError(null);
        setNotice(message);
      } catch (error) {
        setActionError(userMessage(error));
      } finally {
        setBusy(null);
      }
    },
    [busy, gateway],
  );

  const resetDemo = useCallback(
    () =>
      resetWith(
        "Demo draft reset. The forms are prefilled with the real-estate demo data — edit anything you like.",
        true,
      ),
    [resetWith],
  );

  const startNewPlan = useCallback(
    () =>
      resetWith(
        "Started a new plan draft. Your approved project stays on the dashboard until a new plan is approved.",
        false,
      ),
    [resetWith],
  );

  const recoverFromLoadError = useCallback(async () => {
    if (busy) return;
    setBusy("resetting");
    try {
      const fresh = await gateway.resetDraft();
      setDraft(fresh);
      setViewStep(1);
      setLoadError(null);
      setNotice("Demo data reset. The forms are prefilled with the real-estate demo data.");
    } catch (error) {
      setLoadError(userMessage(error));
    } finally {
      setBusy(null);
    }
  }, [busy, gateway]);

  const goToStep = useCallback(
    (step: ViewStep) => {
      if (!draft || !canOpenStep(draft, step)) return;
      setViewStep(step);
      setActionError(null);
      setNotice(null);
    },
    [draft],
  );

  const step1 = draft?.answers.step1;
  const step2 = draft?.answers.step2;
  const step3 = draft?.answers.step3;

  const proposals = useMemo(
    () => (step1 && step2 ? buildRecommendationProposals(step1, step2) : []),
    [step1, step2],
  );
  const initialDecisions = useMemo(
    () => decisionsFromRecommendationSet(step3, proposals),
    [step3, proposals],
  );
  const generatedBrief = useMemo(() => {
    if (!step1 || !step2 || !step3) return null;
    try {
      return buildStrategyBrief({ profile: step1, diagnostics: step2, recommendations: step3.recommendations });
    } catch {
      return null;
    }
  }, [step1, step2, step3]);

  if (loading) {
    return (
      <AmoShell active="wizard">
        <div className={ui.stateCard} role="status" aria-live="polite">
          <span className={ui.spinner} aria-hidden="true" />
          <h1 className={ui.stateTitle}>Loading your draft…</h1>
          <p className={ui.stateText}>Reading the demo draft saved in this browser.</p>
        </div>
      </AmoShell>
    );
  }

  if (loadError || !draft) {
    return (
      <AmoShell active="wizard">
        <div className={ui.stateCard} role="alert">
          <span className={ui.stateIcon} aria-hidden="true">
            <AlertIcon />
          </span>
          <h1 className={ui.stateTitle}>We could not open your draft</h1>
          <p className={ui.stateText}>{loadError ?? "No draft was found."}</p>
          <div className={ui.actionsRow}>
            <button
              type="button"
              className={ui.primaryButton}
              onClick={() => {
                setLoading(true);
                setLoadError(null);
                setLoadNonce((value) => value + 1);
              }}
            >
              Try again
            </button>
            <button
              type="button"
              className={ui.secondaryButton}
              onClick={recoverFromLoadError}
              disabled={busy !== null}
            >
              Reset demo data
            </button>
          </div>
          <p className={ui.stateFinePrint}>
            Resetting clears the saved demo draft and committed demo project in this browser. No
            server data is touched because none is connected.
          </p>
        </div>
      </AmoShell>
    );
  }

  // Approved state: the plan is locked. Show the confirmation and links out.
  if (draft.status === "approved") {
    const snapshot = draft.reviewSnapshot;
    const projectName = snapshot ? makeProjectName(snapshot) : "Your project";
    const approvedLabel = formatIsoDateTime(draft.approvedAt) ?? "—";
    const taskCount = snapshot
      ? snapshot.strategyBrief.roadmap.phases.reduce((total, phase) => total + phase.tasks.length, 0)
      : 0;
    const serviceNames = snapshot
      ? snapshot.strategyBrief.selectedServiceIds.map((serviceId) => getServiceDisplay(serviceId).name)
      : [];
    return (
      <AmoShell active="wizard">
        <div className={ui.centered}>
          {actionError ? (
            <div className={ui.actionError} role="alert">
              <AlertIcon className={ui.fieldErrorIcon} />
              <span>{actionError}</span>
            </div>
          ) : null}
          {notice ? (
            <p className={ui.notice} role="status">
              {notice}
            </p>
          ) : null}
          <section className={ui.approvedCard} aria-labelledby="approved-title">
            <span className={ui.approvedIcon} aria-hidden="true">
              <CheckCircleIcon />
            </span>
            <p className={ui.eyebrow}>Launch complete · Demo project</p>
            <h1 id="approved-title" className={ui.stepTitle} ref={headingRef} tabIndex={-1}>
              Your plan is approved
            </h1>
            <p className={ui.stepLead}>
              <strong>{projectName}</strong> was created from the frozen review at revision{" "}
              {draft.reviewedRevision} and approved on {approvedLabel}. It is saved in this browser
              only — no server, authentication or payment is connected.
            </p>
            <dl className={ui.createList}>
              <div className={ui.createRow}>
                <dt>Services</dt>
                <dd>{serviceNames.join(", ")}</dd>
              </div>
              <div className={ui.createRow}>
                <dt>Roadmap</dt>
                <dd>
                  {snapshot?.strategyBrief.roadmap.phases.length ?? 0} phases · {taskCount} tasks
                </dd>
              </div>
              <div className={ui.createRow}>
                <dt>Next action</dt>
                <dd>{snapshot?.strategyBrief.nextAction ?? "—"}</dd>
              </div>
            </dl>
            <div className={ui.approvedActions}>
              <Link href="/app/dashboard" className={ui.primaryButton}>
                Open dashboard <ArrowRightIcon />
              </Link>
              <button
                type="button"
                className={ui.secondaryButton}
                onClick={startNewPlan}
                disabled={busy !== null}
                aria-busy={busy === "resetting" || undefined}
              >
                {busy === "resetting" ? "Starting…" : "Start a new plan"}
              </button>
            </div>
            <p className={ui.demoNote}>
              The approved brief is frozen. Starting a new plan creates a fresh draft; your
              approved project remains on the dashboard until a new plan is approved.
            </p>
          </section>
        </div>
      </AmoShell>
    );
  }

  const meta = STEP_META[viewStep];
  const reviewed = draft.status === "review" && draft.reviewSnapshot !== null;
  const displayBrief = reviewed
    ? (draft.reviewSnapshot?.strategyBrief ?? null)
    : generatedBrief;

  return (
    <AmoShell active="wizard">
      <div className={ui.wizardLayout}>
        <aside className={ui.rail} aria-label="Plan progress">
          <p className={ui.railEyebrow}>AMO 2027 · Real-estate AI plan</p>
          <p className={ui.railTitle}>Four stages, then an explicit launch.</p>
          <p className={ui.railText}>
            Answers save to this browser as you go. Nothing is created until you approve at Launch.
          </p>
          <nav aria-label="Wizard steps">
            <ol className={ui.stepper}>
              {VIEW_STEPS.map((step) => {
                const label = STEP_LABELS[step];
                const isCurrent = viewStep === step;
                const open = canOpenStep(draft, step);
                const saved = step <= 4 && isStepSaved(draft, step as StepNumber);
                const isLaunch = step === 5;
                const status = isLaunch
                  ? draft.status === "review"
                    ? isCurrent
                      ? "Approve"
                      : "Ready"
                    : "Locked"
                  : saved
                    ? "Saved"
                    : open
                      ? "In progress"
                      : "Locked";
                const content = (
                  <>
                    <span
                      className={`${ui.stepNumber} ${
                        isCurrent ? ui.stepNumberActive : saved && !isLaunch ? ui.stepNumberDone : ""
                      }`}
                      aria-hidden="true"
                    >
                      {saved && !isCurrent && !isLaunch ? (
                        <CheckIcon />
                      ) : !open ? (
                        <LockIcon />
                      ) : isLaunch ? (
                        <FlagIcon />
                      ) : (
                        step
                      )}
                    </span>
                    <span className={ui.stepLabelWrap}>
                      <span className={ui.stepLabel}>{label}</span>
                      <span className={ui.stepStatus}>{status}</span>
                    </span>
                  </>
                );
                return (
                  <li key={step} className={ui.stepItem}>
                    {open ? (
                      <button
                        type="button"
                        className={`${ui.stepButton} ${isCurrent ? ui.stepButtonActive : ""}`}
                        onClick={() => goToStep(step)}
                        aria-current={isCurrent ? "step" : undefined}
                      >
                        {content}
                      </button>
                    ) : (
                      <span
                        className={`${ui.stepButton} ${ui.stepButtonDisabled}`}
                        aria-disabled="true"
                      >
                        {content}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>
          <div className={ui.railCard}>
            <p className={ui.railCardTitle}>What happens at Launch?</p>
            <p className={ui.railCardText}>
              We show the exact project that will be created from the frozen review. Approving
              calls the approval boundary; nothing is created from the form state alone.
            </p>
          </div>
        </aside>

        <section className={ui.card} aria-labelledby="step-title">
          {actionError ? (
            <div className={ui.actionError} role="alert">
              <AlertIcon className={ui.fieldErrorIcon} />
              <span>{actionError}</span>
            </div>
          ) : null}
          {notice ? (
            <p className={ui.notice} role="status">
              <CheckCircleIcon className={ui.noteIcon} />
              <span>{notice}</span>
            </p>
          ) : null}

          <header className={ui.stepHeader}>
            <p className={ui.eyebrow}>{meta.eyebrow}</p>
            <h1 id="step-title" className={ui.stepTitle} ref={headingRef} tabIndex={-1}>
              {meta.title}
            </h1>
            <p className={ui.stepLead}>{meta.lead}</p>
          </header>

          {viewStep === 1 ? (
            <BusinessContextStep
              initial={draft.answers.step1 ?? null}
              busy={busy === "saving"}
              onBack={undefined}
              onSubmit={(profile) => submitStep({ step: 1, answers: profile })}
            />
          ) : null}

          {viewStep === 2 ? (
            <DiagnosticsStep
              initial={draft.answers.step2 ?? null}
              profile={draft.answers.step1 ?? null}
              busy={busy === "saving"}
              onBack={() => goToStep(1)}
              onSubmit={(diagnostics) => submitStep({ step: 2, answers: diagnostics })}
            />
          ) : null}

          {viewStep === 3 ? (
            <RecommendationsStep
              proposals={proposals}
              initialDecisions={initialDecisions}
              busy={busy === "saving"}
              onBack={() => goToStep(2)}
              onSubmit={(set) => submitStep({ step: 3, answers: set })}
            />
          ) : null}

          {viewStep === 4 ? (
            <StrategyStep
              brief={displayBrief}
              frozen={reviewed}
              revision={draft.reviewedRevision ?? draft.revision}
              busy={busy === "reviewing"}
              onBack={() => goToStep(3)}
              onContinue={() => goToStep(5)}
              onSubmit={submitStrategy}
            />
          ) : null}

          {viewStep === 5 && reviewed ? (
            <LaunchStep
              draft={draft}
              busy={busy === "approving"}
              onBack={() => goToStep(4)}
              onApprove={approve}
            />
          ) : null}

          <footer className={ui.cardFooter}>
            <p className={ui.demoNote}>
              <FlagIcon className={ui.noteIcon} />
              Demo data · draft revision {draft.revision} · stored in this browser only
            </p>
            <button
              type="button"
              className={ui.textButton}
              onClick={resetDemo}
              disabled={busy !== null}
            >
              Reset demo draft
            </button>
          </footer>
        </section>
      </div>
    </AmoShell>
  );
}
