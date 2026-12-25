// Where in Malaysia someone works. It decides their weekend and their public holidays.
import { weekdayOf } from "./dates.ts";

export const STATES = [
  "Johor",
  "Kedah",
  "Kelantan",
  "Kuala Lumpur",
  "Labuan",
  "Melaka",
  "Negeri Sembilan",
  "Pahang",
  "Penang",
  "Perak",
  "Perlis",
  "Putrajaya",
  "Sabah",
  "Sarawak",
  "Selangor",
  "Terengganu",
] as const;
export type State = (typeof STATES)[number];

const SUNDAY = 0;
const FRIDAY = 5;
const SATURDAY = 6;

interface Weekend {
  readonly days: readonly number[];
  /** The weekend day that counts as the rest day. A holiday on it is given back on a working day. */
  readonly restDay: number;
}

const WEEKENDS: Partial<Record<State, Weekend>> = {
  Kedah: { days: [FRIDAY, SATURDAY], restDay: FRIDAY },
  Kelantan: { days: [FRIDAY, SATURDAY], restDay: SATURDAY },
  Terengganu: { days: [FRIDAY, SATURDAY], restDay: SATURDAY },
};
const USUAL_WEEKEND: Weekend = { days: [SATURDAY, SUNDAY], restDay: SUNDAY };

const weekendOf = (state: State): Weekend => WEEKENDS[state] ?? USUAL_WEEKEND;

export function isWeekend(state: State, date: string): boolean {
  return weekendOf(state).days.includes(weekdayOf(date));
}

export function isRestDay(state: State, date: string): boolean {
  return weekendOf(state).restDay === weekdayOf(date);
}
