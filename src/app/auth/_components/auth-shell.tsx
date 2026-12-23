import Link from "next/link";
import type { ReactNode } from "react";

export const inputClassName =
  "h-10 w-full rounded-[var(--radius)] border border-[var(--input)] bg-[var(--background)] px-3 text-sm text-[var(--card-foreground)] outline-none transition-colors placeholder:text-[var(--muted-foreground)] focus-visible:border-[var(--ring)] focus-visible:ring-2 focus-visible:ring-[var(--ring)]";

export const labelClassName = "text-sm font-medium";

export const primaryButtonClassName =
  "inline-flex h-10 w-full items-center justify-center rounded-[var(--radius)] bg-[var(--primary)] px-4 text-sm font-medium text-[var(--primary-foreground)] transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]";

export const secondaryButtonClassName =
  "inline-flex h-10 items-center justify-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] px-4 text-sm font-medium text-[var(--card-foreground)] transition-colors hover:bg-[var(--secondary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]";

export const linkClassName =
  "font-medium underline underline-offset-4 hover:text-[var(--card-foreground)]";

/**
 * Shared light-surface shell for the public auth pages. Pins the light
 * typography so the forms stay readable in dark OS color schemes too.
 */
export function AuthShell({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--secondary)] px-4 py-10 text-[var(--card-foreground)]">
      <div className="w-full max-w-md space-y-5">
        <header className="space-y-2 text-center">
          <Link
            href="/"
            className="inline-block text-sm font-semibold tracking-wide text-[var(--muted-foreground)] hover:text-[var(--card-foreground)]"
          >
            AMO 2027
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {description ? (
            <p className="text-sm text-[var(--muted-foreground)]">{description}</p>
          ) : null}
        </header>
        {children}
      </div>
    </main>
  );
}

export function AuthCard({ children }: { children: ReactNode }) {
  return (
    <section className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] p-6 text-[var(--card-foreground)] shadow-sm">
      {children}
    </section>
  );
}

export function FormAlert({
  tone = "error",
  children,
}: {
  tone?: "error" | "success" | "info";
  children: ReactNode;
}) {
  const toneClassName =
    tone === "error"
      ? "border-red-200 bg-red-50 text-red-800"
      : tone === "success"
        ? "border-emerald-200 bg-emerald-50 text-emerald-900"
        : "border-[var(--border)] bg-[var(--secondary)] text-[var(--secondary-foreground)]";

  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`rounded-[var(--radius)] border px-3 py-2 text-sm ${toneClassName}`}
    >
      {children}
    </div>
  );
}
