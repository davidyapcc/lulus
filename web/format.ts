import type { AnyRequest, AuditEvent, ExpenseClaim, LeaveRequest } from "../src/http/api.ts";

const DATE = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  // Calendar dates have no time zone. UTC keeps them from moving to the day before.
  timeZone: "UTC",
});
const MOMENT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kuala_Lumpur",
});

export function formatDates({
  startDate,
  endDate,
}: Pick<LeaveRequest, "startDate" | "endDate">): string {
  const start = formatDate(startDate);
  return startDate === endDate ? start : `${start} to ${formatDate(endDate)}`;
}

export function formatDate(date: string): string {
  return DATE.format(new Date(date));
}

const RINGGIT = new Intl.NumberFormat("en-MY", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatRinggit(sen: number): string {
  return `RM ${RINGGIT.format(sen / 100)}`;
}

/** What a request asks for, in a few words. */
export function titleOf(request: AnyRequest): string {
  return request.kind === "leave"
    ? `${LEAVE_NAMES[request.leaveType]}, ${formatDays(request.days)}`
    : `${CATEGORY_NAMES[request.category]}, ${formatRinggit(request.amountSen)}`;
}

/** A moment in Malaysia's time. */
export function formatMoment(at: string): string {
  return MOMENT.format(new Date(at));
}

export function formatDays(days: number): string {
  return days === 1 ? "1 day" : `${days} days`;
}

export const LEAVE_NAMES: Readonly<Record<LeaveRequest["leaveType"], string>> = {
  annual: "Annual leave",
  sick: "Sick leave",
};

export const CATEGORY_NAMES: Readonly<Record<ExpenseClaim["category"], string>> = {
  travel: "Travel",
  meals: "Meals",
  accommodation: "Accommodation",
  supplies: "Supplies",
  other: "Other expense",
};

export const STATUS_NAMES: Readonly<Record<AnyRequest["status"], string>> = {
  draft: "Draft",
  submitted: "Waiting for a manager",
  approved: "Approved",
  rejected: "Rejected",
  discarded: "Discarded",
};

export const ACTION_NAMES: Readonly<Record<AuditEvent["action"], string>> = {
  draft: "Drafted",
  edit: "Edited",
  submit: "Submitted",
  withdraw: "Withdrawn",
  approve: "Approved",
  reject: "Rejected",
  discard: "Discarded",
};
