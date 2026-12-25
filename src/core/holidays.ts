// Which days of leave are working days. See docs/adr/0008-public-holidays.md.
import { dayAfter, yearOf } from "./dates.ts";
import { HOLIDAY_LISTS } from "./holiday-lists.ts";
import { isRestDay, isWeekend, type State } from "./states.ts";

export interface Holiday {
  readonly date: string;
  readonly name: string;
}

export interface LeaveDays {
  /** Working days, which is what the leave costs. */
  readonly days: number;
  /**
   * The public holidays that would otherwise be working days. Null when Lulus has no list for that
   * year, so any there are were counted as working days.
   */
  readonly holidays: readonly Holiday[] | null;
}

/**
 * A state's holidays in one year, by date, or undefined when there is no list for that year.
 * A holiday on the rest day, or on the same day as another, is given back on the next working day
 * that isn't a holiday itself (Employment Act 1955, s60D(1)).
 */
export function holidaysIn(state: State, year: number): ReadonlyMap<string, string> | undefined {
  const listed = HOLIDAY_LISTS[year]?.filter(({ states }) => states.includes(state));
  if (!listed) return undefined;
  const names = new Map<string, string>();
  const givenBack: Holiday[] = [];
  for (const { date, name } of listed) {
    if (names.has(date) || isRestDay(state, date)) givenBack.push({ date, name });
    if (!names.has(date)) names.set(date, name);
  }
  for (const { date, name } of givenBack) {
    let day = dayAfter(date);
    while (isWeekend(state, day) || names.has(day)) day = dayAfter(day);
    names.set(day, `Replacement for ${name}`);
  }
  return names;
}

/** Counts the working days from start to end, both included. The dates must be in one year. */
export function leaveDays(state: State, start: string, end: string): LeaveDays {
  const names = holidaysIn(state, yearOf(start));
  const holidays: Holiday[] = [];
  let days = 0;
  for (let date = start; date <= end; date = dayAfter(date)) {
    if (isWeekend(state, date)) continue;
    const name = names?.get(date);
    if (name) holidays.push({ date, name });
    else days += 1;
  }
  return { days, holidays: names ? holidays : null };
}
