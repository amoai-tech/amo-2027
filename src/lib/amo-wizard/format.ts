/**
 * Display formatting shared by the wizard and the dashboard. Pure and
 * deterministic (UTC for timestamps) so snapshots and tests do not depend on
 * the host timezone.
 */
import type { Budget } from "@/lib/contracts";

const MONTH_NAMES = new Map<number, string>([
  [0, "Jan"],
  [1, "Feb"],
  [2, "Mar"],
  [3, "Apr"],
  [4, "May"],
  [5, "Jun"],
  [6, "Jul"],
  [7, "Aug"],
  [8, "Sep"],
  [9, "Oct"],
  [10, "Nov"],
  [11, "Dec"],
]);

const CURRENCY_SYMBOLS = new Map<string, string>([
  ["CAD", "$"],
  ["USD", "$"],
  ["AUD", "$"],
  ["NZD", "$"],
  ["EUR", "€"],
  ["GBP", "£"],
]);

function formatNumber(value: number, fractionDigits: number): string {
  try {
    return new Intl.NumberFormat("en-CA", {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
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
 * The currency code/symbol is emitted exactly once per range: `Up to CAD
 * $12,000` (max only), `From CAD $5,000` (min only), and `CAD $5,000 –
 * $12,000` (both ends).
 */
export function formatBudget(budget: Budget): string {
  const { currency, minMinor, maxMinor } = budget;
  if (minMinor === null && maxMinor === null) return "Budget not set yet";
  const symbol = CURRENCY_SYMBOLS.get(currency) ?? "";
  const prefix = symbol === "" ? `${currency} ` : `${currency} ${symbol}`;
  if (minMinor !== null && maxMinor !== null) {
    return `${prefix}${budgetNumber(minMinor)} – ${symbol}${budgetNumber(maxMinor)}`;
  }
  if (minMinor !== null) return `From ${prefix}${budgetNumber(minMinor)}`;
  return `Up to ${prefix}${budgetNumber(maxMinor ?? 0)}`;
}

/** Format a contract `YYYY-MM-DD` date as `20 Jan 2027` (timezone-free). */
export function formatIsoDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const month = MONTH_NAMES.get(monthIndex);
  if (month === undefined || day < 1 || day > 31) return null;
  return `${day} ${month} ${match[1]}`;
}

/** Format an ISO timestamp as `23 Dec 2026` (UTC, deterministic). */
export function formatIsoDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const month = MONTH_NAMES.get(date.getUTCMonth());
  if (month === undefined) return null;
  return `${date.getUTCDate()} ${month} ${date.getUTCFullYear()}`;
}
