import type { AuditEvent, LeaveRequest } from "../src/http/api.ts";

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
  const start = DATE.format(new Date(startDate));
  return startDate === endDate ? start : `${start} to ${DATE.format(new Date(endDate))}`;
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

export const STATUS_NAMES: Readonly<Record<LeaveRequest["status"], string>> = {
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
