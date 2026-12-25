import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type Decision,
  type LeaveInput,
  MAX_DRAFTS,
  RequestService,
} from "../src/core/requests.ts";
import {
  addCompany,
  openTestDb,
  serviceAt,
  type TestCompany,
  type TestDb,
  THREE_DAYS,
} from "./support.ts";

let testDb: TestDb;
let service: RequestService;
let company: TestCompany;

beforeAll(async () => {
  testDb = await openTestDb();
  service = serviceAt(testDb.db);
});
afterAll(() => testDb.dispose());
beforeEach(async () => {
  company = await addCompany(testDb.db);
});

async function submit(input: LeaveInput) {
  const draft = await service.draftLeave(company.aina, input);
  return service.submit(company.aina, draft.id, draft.version);
}

const tenDays: LeaveInput = { ...THREE_DAYS, startDate: "2027-04-05", endDate: "2027-04-16" };

describe("balance", () => {
  it("holds submitted days, keeps approved ones and releases withdrawn ones", async () => {
    const { aina, mei } = company;
    const balance = () => service.balance(aina, "annual", 2027);
    const request = await submit(THREE_DAYS);
    expect(await balance()).toEqual({
      leaveType: "annual",
      year: 2027,
      entitled: 12,
      approved: 0,
      held: 3,
      available: 9,
    });
    const draft = await service.withdraw(aina, request.id, 2);
    expect(await balance()).toMatchObject({ held: 0, available: 12 });
    await service.submit(aina, request.id, draft.version);
    await service.decide(mei, request.id, 4, { outcome: "approve" });
    expect(await balance()).toMatchObject({ approved: 3, held: 0, available: 9 });
  });

  it("keeps leave types and years apart", async () => {
    await submit(THREE_DAYS);
    expect(await service.balance(company.aina, "sick", 2027)).toMatchObject({ available: 18 });
    expect(await service.balance(company.aina, "annual", 2026)).toMatchObject({ available: 12 });
  });

  it("refuses more days than are available, but still saves the draft", async () => {
    await submit(tenDays);
    const draft = await service.draftLeave(company.aina, THREE_DAYS);
    await expect(service.submit(company.aina, draft.id, 1)).rejects.toMatchObject({
      code: "insufficient_balance",
      message: "This needs 3 days of annual leave, and 2 are available for 2027.",
    });
    expect(await service.get(company.aina, draft.id)).toMatchObject({
      status: "draft",
      version: 1,
    });
    expect(await service.history(company.aina, draft.id)).toHaveLength(1);
  });

  it("can't be overspent by two requests submitted at the same time", async () => {
    const { aina } = company;
    const first = await service.draftLeave(aina, tenDays);
    const second = await service.draftLeave(aina, THREE_DAYS);
    const results = await Promise.allSettled([
      service.submit(aina, first.id, 1),
      service.submit(aina, second.id, 1),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const { available } = await service.balance(aina, "annual", 2027);
    expect(available).toBeGreaterThanOrEqual(0);
  });
});

describe("dates", () => {
  it("refuses leave that overlaps a submitted request", async () => {
    await submit(THREE_DAYS);
    const draft = await service.draftLeave(company.aina, {
      ...THREE_DAYS,
      leaveType: "sick",
      startDate: "2027-01-06",
      endDate: "2027-01-07",
    });
    await expect(service.submit(company.aina, draft.id, 1)).rejects.toMatchObject({
      code: "overlapping_leave",
    });
  });

  it("refuses leave that overlaps an approved request", async () => {
    const approved = await submit(THREE_DAYS);
    await service.decide(company.mei, approved.id, 2, { outcome: "approve" });
    const draft = await service.draftLeave(company.aina, { ...THREE_DAYS, leaveType: "sick" });
    await expect(service.submit(company.aina, draft.id, 1)).rejects.toMatchObject({
      code: "overlapping_leave",
    });
  });

  it.each([
    ["an unknown leave type", { leaveType: "unpaid" }, /leave type/],
    ["an end before the start", { endDate: "2027-01-03" }, /before the start/],
    ["two calendar years", { startDate: "2026-12-30" }, /new year/],
    ["annual leave in the past", { startDate: "2026-12-21", endDate: "2026-12-21" }, /in the past/],
    ["a weekend", { startDate: "2027-01-02", endDate: "2027-01-03" }, /weekend/],
    ["an impossible date", { startDate: "2027-02-30" }, /real date/],
    ["another date format", { startDate: "4 Jan 2027" }, /YYYY-MM-DD/],
    [
      "a day before the job started",
      { leaveType: "sick", startDate: "2024-02-29", endDate: "2024-03-01" },
      /before the job/,
    ],
  ] as const)("refuses %s", async (_name, change, message) => {
    const input = { ...THREE_DAYS, ...change } as LeaveInput;
    await expect(service.draftLeave(company.aina, input)).rejects.toMatchObject({
      code: "invalid_input",
      message: expect.stringMatching(message),
    });
  });

  it("leaves out public holidays, by where the person works", async () => {
    // Chinese New Year, on a Saturday and a Sunday. Kuala Lumpur gets Monday for the Sunday, and
    // Kelantan, where people work on Sunday, gets Monday for the Saturday.
    const newYear: LeaveInput = { ...THREE_DAYS, startDate: "2027-02-05", endDate: "2027-02-09" };
    expect(await service.draftLeave(company.aina, newYear)).toMatchObject({
      days: 2,
      holidays: [{ date: "2027-02-08", name: "Replacement for Chinese New Year, second day" }],
    });
    expect(await service.draftLeave(company.bala, newYear)).toMatchObject({
      days: 1,
      holidays: [
        { date: "2027-02-07", name: "Chinese New Year, second day" },
        { date: "2027-02-08", name: "Replacement for Chinese New Year" },
      ],
    });
  });

  it("refuses leave that has only public holidays, and names them", async () => {
    const newYearsDay = { ...THREE_DAYS, startDate: "2027-01-01", endDate: "2027-01-03" };
    await expect(service.draftLeave(company.aina, newYearsDay)).rejects.toMatchObject({
      code: "invalid_input",
      message: expect.stringContaining("New Year's Day (2027-01-01)"),
    });
  });

  it("refuses to submit a draft when the working days in it have changed", async () => {
    const { aina } = company;
    const newYear: LeaveInput = { ...THREE_DAYS, startDate: "2027-02-05", endDate: "2027-02-09" };
    const draft = await service.draftLeave(aina, newYear);
    await testDb.db
      .prepare("UPDATE employees SET state = 'Kedah' WHERE id = ?")
      .bind(aina.employeeId)
      .run();
    await expect(service.submit(aina, draft.id, 1)).rejects.toMatchObject({
      code: "invalid_input",
      message: expect.stringMatching(/says 2 working days, but its dates now have 1,/),
    });
    const edited = await service.editLeave(aina, draft.id, 1, newYear);
    expect(await service.submit(aina, draft.id, edited.version)).toMatchObject({ days: 1 });
  });

  it("saves the holidays again when a draft is submitted with the same working days", async () => {
    const { aina } = company;
    const newYear: LeaveInput = { ...THREE_DAYS, startDate: "2027-02-05", endDate: "2027-02-09" };
    const draft = await service.draftLeave(company.ainaAgent, newYear);
    // A draft from before Lulus looked up holidays has none saved.
    await testDb.db
      .prepare("UPDATE leave_details SET holidays = NULL WHERE request_id = ?")
      .bind(draft.id)
      .run();
    const holidays = [{ date: "2027-02-08", name: "Replacement for Chinese New Year, second day" }];
    expect(await service.submit(aina, draft.id, 1)).toMatchObject({
      status: "submitted",
      days: 2,
      holidays,
      // The note wasn't edited, so it's still labelled as the agent's.
      noteChannel: "agent",
    });
    const history = await service.history(aina, draft.id);
    expect(history.at(-1)).toMatchObject({ action: "submit", snapshot: { holidays } });
  });

  it("says when it has no list of holidays for the year", async () => {
    const newYearsDay = { ...THREE_DAYS, startDate: "2029-01-01", endDate: "2029-01-01" };
    expect(await service.draftLeave(company.aina, newYearsDay)).toMatchObject({
      days: 1,
      holidays: null,
    });
  });

  it("allows sick leave in the past", async () => {
    const sick: LeaveInput = { leaveType: "sick", startDate: "2026-12-17", endDate: "2026-12-21" };
    expect(await service.draftLeave(company.aina, sick)).toMatchObject({ days: 3, note: "" });
  });

  it("refuses to submit a draft whose dates have passed", async () => {
    const draft = await service.draftLeave(company.aina, THREE_DAYS);
    const later = serviceAt(testDb.db, new Date("2027-01-05T00:00:00Z"));
    await expect(later.submit(company.aina, draft.id, 1)).rejects.toMatchObject({
      code: "invalid_input",
    });
  });
});

describe("requests", () => {
  it("lists a person's own requests and nobody else's", async () => {
    const draft = await service.draftLeave(company.ainaAgent, THREE_DAYS);
    await service.draftLeave(company.bala, THREE_DAYS);
    expect((await service.listOwn(company.aina)).map((r) => r.id)).toEqual([draft.id]);
  });

  it("hides a draft from managers", async () => {
    const draft = await service.draftLeave(company.aina, THREE_DAYS);
    await expect(service.get(company.mei, draft.id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("doesn't let a manager change someone else's request", async () => {
    const request = await submit(THREE_DAYS);
    await expect(service.withdraw(company.mei, request.id, 2)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("turns a rejected request back into a draft when it's edited", async () => {
    const { aina, mei } = company;
    const request = await submit(THREE_DAYS);
    await service.decide(mei, request.id, 2, { outcome: "reject", reason: "Stocktake" });
    const edited = await service.editLeave(aina, request.id, 3, { ...THREE_DAYS, note: "Moved" });
    expect(edited).toMatchObject({ status: "draft", version: 4, note: "Moved" });
    expect(await service.submit(aina, request.id, 4)).toMatchObject({ status: "submitted" });
  });

  it("needs a reason to reject", async () => {
    const request = await submit(THREE_DAYS);
    await expect(
      service.decide(company.mei, request.id, 2, { outcome: "reject", reason: "  " }),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("refuses an outcome that is neither approve nor reject", async () => {
    const request = await submit(THREE_DAYS);
    const typo = { outcome: "approved", reason: "Looks good" } as unknown as Decision;
    await expect(service.decide(company.mei, request.id, 2, typo)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(await service.get(company.aina, request.id)).toMatchObject({
      status: "submitted",
      version: 2,
    });
  });

  it("refuses a new draft once a person has too many, until one is discarded", async () => {
    const { aina } = company;
    const first = await service.draftLeave(aina, THREE_DAYS);
    for (let i = 1; i < MAX_DRAFTS; i += 1) await service.draftLeave(aina, THREE_DAYS);
    await expect(service.draftLeave(aina, THREE_DAYS)).rejects.toMatchObject({
      code: "too_many_drafts",
    });
    await service.discard(aina, first.id, first.version);
    expect(await service.draftLeave(aina, THREE_DAYS)).toMatchObject({ status: "draft" });
  });

  it("uses the real clock by default", async () => {
    const before = Date.now();
    const sick: LeaveInput = { leaveType: "sick", startDate: "2026-12-17", endDate: "2026-12-17" };
    const draft = await new RequestService(testDb.db).draftLeave(company.aina, sick);
    expect(Date.parse(draft.createdAt)).toBeGreaterThanOrEqual(before);
  });
});
