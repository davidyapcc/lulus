import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type ClaimInput,
  type ExpenseClaim,
  MAX_DRAFTS,
  type RequestService,
} from "../src/core/requests.ts";
import {
  addCompany,
  LUNCH,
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

describe("an expense claim", () => {
  it("goes through the same queue, decisions and history as leave", async () => {
    const { aina, ainaAgent, mei } = company;
    const leave = await service.draftLeave(aina, THREE_DAYS);
    await service.submit(aina, leave.id, 1);
    const claim = await service.draftClaim(ainaAgent, LUNCH);
    expect(claim).toMatchObject({
      kind: "claim",
      status: "draft",
      category: "meals",
      spentOn: "2026-12-21",
      amountSen: 4590,
      noteChannel: "agent",
    });
    expect(claim).not.toHaveProperty("days");
    await service.submit(aina, claim.id, 1);

    const queue = await service.listToDecide(mei);
    expect(queue.map((r) => r.kind).sort()).toEqual(["claim", "leave"]);
    await service.decide(mei, claim.id, 2, { outcome: "approve" });

    const history = await service.history(aina, claim.id);
    expect(history.map((e) => [e.action, e.channel])).toEqual([
      ["draft", "agent"],
      ["submit", "browser"],
      ["approve", "browser"],
    ]);
    expect(history[2]?.snapshot).toEqual({
      kind: "claim",
      category: "meals",
      spentOn: "2026-12-21",
      amountSen: 4590,
      note: LUNCH.note,
    });
  });

  it("follows the same approval rules", async () => {
    const { aina, ainaAgent, mei, omar } = company;
    const claim = await service.draftClaim(aina, LUNCH);
    const agentRefused = { code: "browser_only" };
    await expect(service.submit(ainaAgent, claim.id, 1)).rejects.toMatchObject(agentRefused);
    await expect(service.editClaim(ainaAgent, claim.id, 1, LUNCH)).rejects.toMatchObject(
      agentRefused,
    );
    await expect(service.get(mei, claim.id)).rejects.toMatchObject({ code: "not_found" });

    await service.submit(aina, claim.id, 1);
    const decisions = await Promise.allSettled([
      service.decide(mei, claim.id, 2, { outcome: "approve" }),
      service.decide(omar, claim.id, 2, { outcome: "reject", reason: "No receipt" }),
    ]);
    expect(decisions.filter((d) => d.status === "fulfilled")).toHaveLength(1);

    const own = await service.draftClaim(mei, LUNCH);
    await service.submit(mei, own.id, 1);
    await expect(service.decide(mei, own.id, 2, { outcome: "approve" })).rejects.toMatchObject({
      code: "own_request",
    });
  });

  it("can be edited after a rejection, and the log keeps both amounts", async () => {
    const { aina, mei } = company;
    const { id } = await service.draftClaim(aina, LUNCH);
    await service.submit(aina, id, 1);
    await service.decide(mei, id, 2, { outcome: "reject", reason: "Only your share" });
    const edited = await service.editClaim(aina, id, 3, { ...LUNCH, amount: "15.3" });
    expect(edited).toMatchObject({ status: "draft", version: 4, amountSen: 1530 });
    const history = await service.history(aina, id);
    expect(history.at(0)?.snapshot).toMatchObject({ amountSen: 4590 });
    expect(history.at(-1)?.snapshot).toMatchObject({ amountSen: 1530 });
  });

  it("keeps the amount of the edit that was saved when two arrive at once", async () => {
    const { aina } = company;
    const { id } = await service.draftClaim(aina, LUNCH);
    const edits = await Promise.allSettled(
      ["10", "20"].map((amount) => service.editClaim(aina, id, 1, { ...LUNCH, amount })),
    );
    expect(edits.filter((e) => e.status === "fulfilled")).toHaveLength(1);
    const { amountSen } = (await service.get(aina, id)) as ExpenseClaim;
    const history = await service.history(aina, id);
    expect(history).toHaveLength(2);
    expect(history[1]?.snapshot).toMatchObject({ amountSen });
  });

  it("can't be turned into leave, or leave into a claim", async () => {
    const { aina } = company;
    const claim = await service.draftClaim(aina, LUNCH);
    const leave = await service.draftLeave(aina, THREE_DAYS);
    const refused = { code: "invalid_input" };
    await expect(service.editLeave(aina, claim.id, 1, THREE_DAYS)).rejects.toMatchObject(refused);
    await expect(service.editClaim(aina, leave.id, 1, LUNCH)).rejects.toMatchObject(refused);
  });

  it("doesn't touch leave days, or stop leave on the same day", async () => {
    const { aina } = company;
    const claim = await service.draftClaim(aina, LUNCH);
    await service.submit(aina, claim.id, 1);
    const sick = { leaveType: "sick", startDate: LUNCH.spentOn, endDate: LUNCH.spentOn } as const;
    const leave = await service.draftLeave(aina, sick);
    await service.submit(aina, leave.id, 1);
    expect(await service.balance(aina, "annual", 2026)).toMatchObject({ available: 12 });
    expect(await service.balance(aina, "sick", 2026)).toMatchObject({ held: 1 });
  });

  it("counts towards the same limit on drafts", async () => {
    const { aina } = company;
    await service.draftLeave(aina, THREE_DAYS);
    for (let i = 1; i < MAX_DRAFTS; i += 1) await service.draftClaim(aina, LUNCH);
    await expect(service.draftClaim(aina, LUNCH)).rejects.toMatchObject({
      code: "too_many_drafts",
    });
  });

  it("is checked again when it's submitted, because a draft can sit for months", async () => {
    const { id } = await service.draftClaim(company.aina, LUNCH);
    const later = serviceAt(testDb.db, new Date("2027-03-22T02:00:00Z"));
    await expect(later.submit(company.aina, id, 1)).rejects.toMatchObject({
      code: "invalid_input",
      message: expect.stringContaining("within 90 days"),
    });
  });

  it.each([
    ["0.01", 1],
    ["7", 700],
    ["45.9", 4590],
    // 1.15 * 100 is 114.99999999999999 as a floating-point number.
    ["1.15", 115],
    ["10000", 1_000_000],
  ])("reads RM %s exactly", async (amount, amountSen) => {
    const claim = await service.draftClaim(company.aina, { ...LUNCH, amount });
    expect(claim.amountSen).toBe(amountSen);
    expect(await service.submit(company.aina, claim.id, 1)).toMatchObject({ amountSen });
  });

  it.each([
    ["nothing", { amount: "0.00" }, /more than zero/],
    ["a negative amount", { amount: "-5" }, /such as 45.90/],
    ["a fraction of a sen", { amount: "4.599" }, /such as 45.90/],
    ["an amount that isn't a number", { amount: "1e3" }, /such as 45.90/],
    ["an amount over the limit", { amount: "10000.01" }, /at most RM 10000.00/],
    ["a date in the future", { spentOn: "2026-12-23" }, /future/],
    ["a date too long ago", { spentOn: "2026-09-22" }, /within 90 days/],
    ["an impossible date", { spentOn: "2026-11-31" }, /real date/],
    ["an unknown category", { category: "bribes" }, /category must be/],
    ["no reason", { note: " " }, /what the money was for/],
  ] as const)("refuses %s", async (_name, change, message) => {
    const input = { ...LUNCH, ...change } as ClaimInput;
    await expect(service.draftClaim(company.aina, input)).rejects.toMatchObject({
      code: "invalid_input",
      message: expect.stringMatching(message),
    });
  });

  it("can go back exactly 90 days, but not to before the job started", async () => {
    const oldest = { ...LUNCH, spentOn: "2026-09-23" };
    expect(await service.draftClaim(company.aina, oldest)).toMatchObject({ status: "draft" });
    const newStart = "2026-12-01";
    await testDb.db
      .prepare("UPDATE employees SET employment_start = ? WHERE id = ?")
      .bind(newStart, company.bala.employeeId)
      .run();
    await expect(
      service.draftClaim(company.bala, { ...LUNCH, spentOn: "2026-11-30" }),
    ).rejects.toMatchObject({ message: expect.stringContaining("before the job") });
  });
});
