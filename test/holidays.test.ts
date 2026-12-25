import { describe, expect, it } from "vitest";
import { weekdayOf } from "../src/core/dates.ts";
import { HOLIDAY_LISTS } from "../src/core/holiday-lists.ts";
import { holidaysIn, leaveDays } from "../src/core/holidays.ts";
import { STATES, type State } from "../src/core/states.ts";

/** The days given back for holidays that fell on a rest day or on each other, as MM-DD. */
function replacements(state: State, year: number): string[] {
  return [...(holidaysIn(state, year) ?? [])]
    .filter(([, name]) => name.startsWith("Replacement for "))
    .map(([date]) => date.slice(5))
    .sort();
}

describe("the holiday lists", () => {
  // Counted by hand on the Cabinet Division's lists: ticks in each state's column.
  it.each([
    [2026, "Kuala Lumpur", 18],
    [2026, "Kelantan", 19],
    [2026, "Sabah", 20],
    [2027, "Kuala Lumpur", 18],
    [2027, "Kelantan", 19],
    [2027, "Sabah", 20],
  ] as const)("have every holiday that %i gives %s", (year, state, ticks) => {
    const listed = HOLIDAY_LISTS[year]?.filter(({ states }) => states.includes(state));
    // Declared after the 2026 list was published.
    const declaredLater = year === 2026 ? 1 : 0;
    expect(listed).toHaveLength(ticks + declaredLater);
  });

  it.each(Object.keys(HOLIDAY_LISTS))("are in order and inside the year in %s", (year) => {
    const dates = HOLIDAY_LISTS[Number(year)]?.map(({ date }) => date) ?? [];
    expect(dates).toEqual([...dates].sort());
    expect(dates.every((date) => date.startsWith(year))).toBe(true);
  });
});

describe("a day given back for a holiday", () => {
  // From two payroll calendars that agree: https://myresit.my/ms/cuti-umum-2027 and
  // https://www.maukerja.my/career-advice/blog/ms/33430/kalendar-2026-dan-cuti-umum-2026
  const usual = ["02-08", "06-08", "08-16"];
  it.each([
    ["Johor", ["02-09", "06-08", "07-12", "08-16"]],
    ["Kuala Lumpur", usual],
    ["Labuan", ["02-08", "06-01", "06-08", "08-16"]],
    ["Melaka", usual],
    ["Negeri Sembilan", ["02-08", "06-08", "08-16", "12-27"]],
    ["Pahang", usual],
    ["Penang", usual],
    ["Perak", usual],
    ["Perlis", ["02-08", "05-19", "06-08", "08-16", "12-27"]],
    ["Putrajaya", usual],
    ["Sabah", ["02-08", "06-01", "06-08", "08-16"]],
    ["Sarawak", usual],
    ["Selangor", usual],
  ] as const)("matches the published days for %s in 2027", (state, days) => {
    expect(replacements(state, 2027)).toEqual(days);
  });

  it.each([
    // Two holidays on one Sunday give two days, says the Labour Department.
    ["Kuala Lumpur", ["02-02", "02-03", "03-23", "06-02", "11-09"]],
    // Friday is Kedah's rest day.
    ["Kedah", ["03-23", "05-03", "12-27"]],
    // Saturday is Kelantan's and Terengganu's.
    ["Kelantan", ["03-08", "03-23"]],
    ["Terengganu", ["01-18", "03-08", "03-23"]],
  ] as const)("follows the rest day in %s in 2026", (state, days) => {
    expect(replacements(state, 2026)).toEqual(days);
  });

  it("is always a working day", () => {
    for (const state of STATES) {
      const weekend = ["Kedah", "Kelantan", "Terengganu"].includes(state) ? [5, 6] : [0, 6];
      for (const day of replacements(state, 2027)) {
        expect(weekend).not.toContain(weekdayOf(`2027-${day}`));
      }
    }
  });
});

describe("the days that leave costs", () => {
  it("counts working days, both ends included", () => {
    expect(leaveDays("Kuala Lumpur", "2027-01-08", "2027-01-11").days).toBe(2);
    expect(leaveDays("Kelantan", "2027-01-08", "2027-01-11").days).toBe(2);
    expect(leaveDays("Kelantan", "2027-01-07", "2027-01-08").days).toBe(1);
  });

  it("leaves out holidays, and names only those on a working day", () => {
    // 21 weekdays, less New Year's Day and Thaipusam.
    expect(leaveDays("Kuala Lumpur", "2027-01-01", "2027-01-31")).toEqual({
      days: 19,
      holidays: [
        { date: "2027-01-01", name: "New Year's Day" },
        { date: "2027-01-22", name: "Thaipusam" },
      ],
    });
    expect(leaveDays("Kuala Lumpur", "2027-12-24", "2027-12-27")).toEqual({
      days: 2,
      holidays: [],
    });
  });
});
