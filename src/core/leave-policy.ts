// The default leave policy: the Employment Act 1955 minimums (sections 60E and 60F), granted for the
// whole calendar year in advance. See docs/adr/0002-leave-policy.md.

export const LEAVE_TYPES = ["annual", "sick"] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];

const MONTHS_PER_YEAR = 12;

interface ServiceBand {
  readonly underYears: number;
  readonly days: Readonly<Record<LeaveType, number>>;
}

const FIRST_BAND: ServiceBand = { underYears: 2, days: { annual: 8, sick: 14 } };
const SECOND_BAND: ServiceBand = { underYears: 5, days: { annual: 12, sick: 18 } };
const TOP_BAND: ServiceBand = {
  underYears: Number.POSITIVE_INFINITY,
  days: { annual: 16, sick: 22 },
};

/** Whole months worked from the first day of employment to the end of a calendar year. */
function monthsWorkedByYearEnd(employmentStart: string, year: number): number {
  const [startYear, startMonth, startDay] = employmentStart.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const months = (year + 1 - startYear) * MONTHS_PER_YEAR - (startMonth - 1);
  return startDay > 1 ? months - 1 : months;
}

/** Days of leave an employee has for a calendar year, before any is taken. */
export function entitledDays(type: LeaveType, employmentStart: string, year: number): number {
  if (year < Number(employmentStart.slice(0, 4))) return 0;
  const months = monthsWorkedByYearEnd(employmentStart, year);
  const years = months / MONTHS_PER_YEAR;
  const band = [FIRST_BAND, SECOND_BAND].find((b) => years < b.underYears) ?? TOP_BAND;
  if (type === "annual" && years < 1) {
    // Section 60E: in proportion to completed months. Half a day or more counts as a whole day.
    return Math.round((band.days.annual * months) / MONTHS_PER_YEAR);
  }
  return band.days[type];
}
