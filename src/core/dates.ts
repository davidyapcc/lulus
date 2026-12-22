// Calendar dates are "YYYY-MM-DD" strings with no time or zone, so they compare and sort as text.
import { RequestError } from "./errors.ts";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;
const SUNDAY = 0;
const SATURDAY = 6;

const malaysiaDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kuala_Lumpur",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Returns the date unchanged, or throws if it isn't a real calendar date. */
export function parseDate(value: string, field: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  // An impossible date such as 2026-02-30 is either invalid or rolls over to another day.
  const isReal = !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  if (!ISO_DATE_RE.test(value) || !isReal) {
    throw new RequestError("invalid_input", `${field} must be a real date as YYYY-MM-DD.`);
  }
  return value;
}

export function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

/** The calendar date in Malaysia at a moment in time. */
export function malaysiaDateOf(instant: Date): string {
  return malaysiaDate.format(instant);
}

/** Counts Monday to Friday from start to end, both included. Public holidays are not known. */
export function workingDays(start: string, end: string): number {
  const last = Date.parse(end);
  let count = 0;
  for (let day = Date.parse(start); day <= last; day += MS_PER_DAY) {
    const weekday = new Date(day).getUTCDay();
    if (weekday !== SATURDAY && weekday !== SUNDAY) count += 1;
  }
  return count;
}
