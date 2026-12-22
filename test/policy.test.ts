import { describe, expect, it } from "vitest";
import { malaysiaDateOf, workingDays } from "../src/core/dates.ts";
import { entitledDays } from "../src/core/leave-policy.ts";
import { MAX_NOTE_LENGTH, parseNote } from "../src/core/note.ts";

describe("leave entitlement (Employment Act 1955, s60E and s60F)", () => {
  it.each([
    // start of job, annual days, sick days for 2026
    ["2027-01-01", 0, 0],
    ["2026-01-01", 8, 14],
    ["2026-01-02", 7, 14],
    ["2026-06-15", 4, 14],
    ["2026-12-01", 1, 14],
    ["2026-12-02", 0, 14],
    ["2025-01-02", 8, 14],
    ["2025-01-01", 12, 18],
    ["2022-01-02", 12, 18],
    ["2022-01-01", 16, 22],
    ["2010-07-01", 16, 22],
  ])("for a job that started on %s", (start, annual, sick) => {
    expect(entitledDays("annual", start, 2026)).toBe(annual);
    expect(entitledDays("sick", start, 2026)).toBe(sick);
  });
});

describe("dates", () => {
  it("counts Monday to Friday, both ends included", () => {
    expect(workingDays("2027-01-01", "2027-01-31")).toBe(21);
    expect(workingDays("2027-01-08", "2027-01-11")).toBe(2);
  });

  it("uses Malaysia's date, not UTC's", () => {
    expect(malaysiaDateOf(new Date("2026-12-31T15:59:59Z"))).toBe("2026-12-31");
    expect(malaysiaDateOf(new Date("2026-12-31T16:00:00Z"))).toBe("2027-01-01");
  });
});

describe("notes", () => {
  it("keeps plain text, line breaks and emoji as they are", () => {
    const note = "Cuti raya 👨‍👩‍👧\r\n<b>balik kampung</b>";
    expect(parseNote(` ${note} `, "The note")).toBe("Cuti raya 👨‍👩‍👧\n<b>balik kampung</b>");
  });

  it.each([
    ["too long", "x".repeat(MAX_NOTE_LENGTH + 1)],
    ["a control character", "ok\u0007"],
    ["text that reorders on screen", "ok \u202Edevorppa"],
  ])("refuses a note with %s", (_name, note) => {
    expect(() => parseNote(note, "The note")).toThrow(/^The note/);
  });
});
