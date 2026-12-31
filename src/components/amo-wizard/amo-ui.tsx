/**
 * AMO 2027 — shared chrome for the wizard and dashboard: brand, top bar,
 * shell, demo-data badge and inline SVG icons. No external fonts, images or
 * assets are used; everything is drawn with CSS and inline SVG.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import ui from "./amo-ui.module.css";

type IconProps = { className?: string };

function svgProps(className?: string) {
  return {
    className,
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    focusable: "false" as const,
  };
}

export function CheckIcon({ className }: IconProps) {
  return (
    <svg {...svgProps(className)}>
      <path d="m5 12.5 4.5 4.5L19 6.5" />
    </svg>
  );
}

export function ArrowRightIcon({ className }: IconProps) {
  return (
    <svg {...svgProps(className)}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

export function ArrowLeftIcon({ className }: IconProps) {
  return (
    <svg {...svgProps(className)}>
      <path d="M19 12H5M11 6l-6 6 6 6" />
    </svg>
  );
}

export function SparkIcon({ className }: IconProps) {
  return (
    <svg {...svgProps(className)}>
      <path d="M12 3.5 13.9 9l5.6 1.9-5.6 1.9L12 18.4l-1.9-5.6L4.5 10.9 10.1 9 12 3.5Z" />
      <path d="M19 16.5v3M17.5 18h3" />
    </svg>
  );
}

export function CheckCircleIcon({ className }: IconProps) {
  return (
    <svg {...svgProps(className)}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12.4 2.8 2.8L16 9.7" />
    </svg>
  );
}

export function CircleIcon({ className }: IconProps) {
  return (
    <svg {...svgProps(className)}>
      <circle cx="12" cy="12" r="8.5" />
    </svg>
  );
}

export function ClockIcon({ className }: IconProps) {
  return (
    <svg {...svgProps(className)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.2v5l3.2 2" />
    </svg>
  );
}

export function XCircleIcon({ className }: IconProps) {
  return (
    <svg {...svgProps(className)}>
      <circle cx="12" cy="12" r="9" />
      <path d="m9 9 6 6M15 9l-6 6" />
    </svg>
  );
}

export function AlertIcon({ className }: IconProps) {
  return (
    <svg {...svgProps(className)}>
      <path d="M12 4 2.9 19.4h18.2L12 4Z" />
      <path d="M12 9.6v4.6" />
      <circle cx="12" cy="16.9" r="0.7" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function InfoIcon({ className }: IconProps) {
  return (
    <svg {...svgProps(className)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.4" />
      <circle cx="12" cy="7.8" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function FlagIcon({ className }: IconProps) {
  return (
    <svg {...svgProps(className)}>
      <path d="M6 21V4M6 4c4-2.4 7 2.4 12 0v9c-5 2.4-8-2.4-12 0" />
    </svg>
  );
}

export function LockIcon({ className }: IconProps) {
  return (
    <svg {...svgProps(className)}>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2.4" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </svg>
  );
}

export function BrandMark({ className }: IconProps) {
  return (
    <svg className={className} width="32" height="32" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="9" fill="currentColor" />
      <path d="M7.6 22.2 16 8.6l8.4 13.6h-4.3L16 15.2l-4.1 7H7.6Z" fill="#ffffff" />
    </svg>
  );
}

export function DemoBadge() {
  return (
    <span
      className={ui.demoBadge}
      title="Your plan is stored in Supabase under your signed-in account."
    >
      <span className={ui.demoDot} aria-hidden="true" />
      Account storage
    </span>
  );
}

export function BrandLink() {
  return (
    <Link href="/wizard" className={ui.brand} aria-label="AMO 2027 — plan wizard">
      <BrandMark className={ui.brandMark} />
      <span className={ui.brandName}>AMO</span>
      <span className={ui.brandYear}>2027</span>
    </Link>
  );
}

/**
 * Page shell shared by `/wizard` and `/app/dashboard`: skip link, top bar with
 * primary navigation and a visible "Account storage" indicator, main landmark and
 * footer. `active` marks the current section with `aria-current="page"`.
 */
function FooterAccount({ email }: { email: string | null | undefined }) {
  return (
    <div className={ui.footerAccount}>
      <span>Signed in as {email ?? "your account"}</span>
      <form method="post" action="/auth/actions/sign-out" className={ui.footerSignOut}>
        <button type="submit" className={ui.textButton}>
          Sign out
        </button>
      </form>
    </div>
  );
}

interface AmoShellProps {
  active: "wizard" | "dashboard";
  children: ReactNode;
  /** Verified account email from the protected page; shows the sign-out control. */
  accountEmail?: string | null;
}

export function AmoShell({ active, children, accountEmail }: AmoShellProps) {
  return (
    <div className={ui.shell}>
      <a className={ui.skipLink} href="#amo-main">
        Skip to content
      </a>
      <header className={ui.topbar}>
        <div className={ui.topbarInner}>
          <BrandLink />
          <nav className={ui.topNav} aria-label="Primary">
            <Link
              href="/wizard"
              className={`${ui.navLink} ${active === "wizard" ? ui.navLinkActive : ""}`}
              aria-current={active === "wizard" ? "page" : undefined}
            >
              Plan wizard
            </Link>
            <Link
              href="/app/dashboard"
              className={`${ui.navLink} ${active === "dashboard" ? ui.navLinkActive : ""}`}
              aria-current={active === "dashboard" ? "page" : undefined}
            >
              Dashboard
            </Link>
          </nav>
          <DemoBadge />
        </div>
      </header>
      <main id="amo-main" className={ui.main} tabIndex={-1}>
        {active === "wizard" ? <p>Your business details, diagnostics and plan answers are saved to Supabase under your signed-in account as you continue. Approval also saves your project.</p> : null}
        {children}
      </main>
      <footer className={ui.footer}>
        <div className={ui.footerInner}>
          <p>AMO 2027 · Real-estate AI plan</p>
          <p>
            Plan data is stored in Supabase under your account. No payment is connected.
          </p>
          {accountEmail !== undefined ? <FooterAccount email={accountEmail} /> : null}
        </div>
      </footer>
    </div>
  );
}
