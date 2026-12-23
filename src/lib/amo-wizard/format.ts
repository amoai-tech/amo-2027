/**
 * Display formatting shared by the wizard and the dashboard. Pure and
 * deterministic (UTC for timestamps) so snapshots and tests do not depend on
 * the host timezone.
 */
import type { Budget } from "@/lib/contracts";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const CURRENCY_SYMBOLS: Record<string, string> = {
  CAD: "$",
  USD: "$",
  AUD: "$",
  NZD: "$",
  EUR: "€",
  GBP: "£",
};

function formatNumber(value: number, maximumFractionDigits: number): string {
  try {
    return new Intl.NumberFormat("en-CA", {
      minimumFractionDigits: 0,
      maximumFractionDigits,
    }).format(value);
  } catch {
    return String(value);
  }
}

function budgetNumber(minor: number): string {
  const digits = minor % 100 === 0 ? 0 : 2;
  return formatNumber(minor / 100, digits);
}

/**
 * Format integer minor units as a readable range, e.g. `CAD $5,000 – $12,000`.
 * `null` endpoints mean unknown; both `null` renders "Budget not set yet".
 */
export function formatBudget(budget: Budget): string {
  const { currency, minMinor, maxMinor } = budget;
  if (minMinor === null && maxMinor === null) return "Budget not set yet";
  const symbol = CURRENCY_SYMBOLS[currency] ?? "";
  const prefix = symbol ? `${currency} ${symbol}` : `${currency} `;
  const tail = symbol;
  if (minMinor !== null && maxMinor !== null) {
    return `${prefix}${budgetNumber(minMinor)} – ${tail}${budgetNumber(maxMinor)}`;
  }
  if (minMinor !== null) return `From ${prefix}${budgetNumber(minMinor)}`;
  return `Up to ${prefix}${tail}${tail === "" ? "" : ""}${budgetNumber(maxMinor ?? 0)}`;
}

/** Format a contract `YYYY-MM-DD` date as `20 Jan 2027` (timezone-free). */
export function formatIsoDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) return null;
  return `${day} ${MONTHS[monthIndex]} ${match[1]}`;
}

/** Format an ISO timestamp as `23 Dec 2026` (UTC, deterministic). */
export function formatIsoDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}
