// The approval rules from docs/adr/0001-approval-boundary.md, against a real D1.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor, AnyRequest, RequestService } from "../src/core/requests.ts";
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

async function submitted(actor: Actor = company.aina): Promise<AnyRequest> {
  const draft = await service.draftLeave(actor, THREE_DAYS);
  return service.submit(actor, draft.id, draft.version);
}

const approve = { outcome: "approve" } as const;

describe("rule 1: an agent can only draft", () => {
  it("saves and discards a draft", async () => {
    const draft = await service.draftLeave(company.ainaAgent, THREE_DAYS);
    expect(draft).toMatchObject({ status: "draft", version: 1, days: 3, noteChannel: "agent" });
    await service.discard(company.ainaAgent, draft.id, draft.version);
    expect(await service.listOwn(company.ainaAgent)).toEqual([]);
  });

  it("can't edit, submit or withdraw", async () => {
    const { ainaAgent } = company;
    const draft = await service.draftLeave(ainaAgent, THREE_DAYS);
    const refused = { code: "browser_only" };
    await expect(service.editLeave(ainaAgent, draft.id, 1, THREE_DAYS)).rejects.toMatchObject(
      refused,
    );
    await expect(service.submit(ainaAgent, draft.id, 1)).rejects.toMatchObject(refused);
    await service.submit(company.aina, draft.id, 1);
    await expect(service.withdraw(ainaAgent, draft.id, 2)).rejects.toMatchObject(refused);
    expect(await service.get(company.aina, draft.id)).toMatchObject({ status: "submitted" });
  });

  it("can't decide or see the queue, even with a manager's token", async () => {
    const request = await submitted();
    const meiAgent: Actor = { ...company.mei, channel: "agent" };
    const refused = { code: "browser_only" };
    await expect(service.decide(meiAgent, request.id, 2, approve)).rejects.toMatchObject(refused);
    await expect(service.listToDecide(meiAgent)).rejects.toMatchObject(refused);
    await expect(service.get(meiAgent, request.id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("can't discard a request that a manager rejected", async () => {
    const request = await submitted();
    await service.decide(company.mei, request.id, 2, { outcome: "reject", reason: "Stocktake" });
    await expect(service.discard(company.ainaAgent, request.id, 3)).rejects.toMatchObject({
      code: "wrong_status",
    });
    await service.discard(company.aina, request.id, 3);
  });

  it("is stopped by the database if the code ever lets it through", async () => {
    const request = await submitted();
    const insert = testDb.db
      .prepare(
        `INSERT INTO audit_events (id, request_id, version, actor_id, channel, action, to_status, snapshot, at)
         VALUES ('forged', ?, 99, ?, 'agent', 'approve', 'approved', '{}', '')`,
      )
      .bind(request.id, company.mei.employeeId);
    await expect(insert.run()).rejects.toThrow(/CHECK constraint failed/);
  });
});

describe("rule 2: nobody decides their own request", () => {
  it("refuses a manager's own request and leaves it out of their queue", async () => {
    const own = await submitted(company.mei);
    await expect(service.decide(company.mei, own.id, 2, approve)).rejects.toMatchObject({
      code: "own_request",
    });
    expect(await service.listToDecide(company.mei)).toEqual([]);
    expect((await service.listToDecide(company.omar)).map((r) => r.id)).toEqual([own.id]);
    expect(await service.decide(company.omar, own.id, 2, approve)).toMatchObject({
      status: "approved",
    });
  });

  it("is also refused by the database", async () => {
    const own = await submitted(company.mei);
    const update = testDb.db
      .prepare("UPDATE requests SET status = 'approved', decided_by = employee_id WHERE id = ?")
      .bind(own.id);
    await expect(update.run()).rejects.toThrow(/CHECK constraint failed/);
  });

  it("refuses someone who isn't a manager", async () => {
    const request = await submitted();
    await expect(service.decide(company.bala, request.id, 2, approve)).rejects.toMatchObject({
      code: "manager_only",
    });
    await expect(service.get(company.bala, request.id)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("refuses a manager from another company", async () => {
    const request = await submitted();
    const other = await addCompany(testDb.db);
    await expect(service.decide(other.mei, request.id, 2, approve)).rejects.toMatchObject({
      code: "not_found",
    });
    const forged: Actor = { ...other.mei, companyId: company.companyId };
    await expect(service.decide(forged, request.id, 2, approve)).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("rule 3: a decision applies to exactly what the manager saw", () => {
  it("refuses a decision on a request that was edited and submitted again", async () => {
    const { aina, mei } = company;
    const seen = await submitted();
    await service.withdraw(aina, seen.id, 2);
    await service.editLeave(aina, seen.id, 3, { ...THREE_DAYS, endDate: "2027-01-15" });
    const now = await service.submit(aina, seen.id, 4);
    expect(now).toMatchObject({ status: "submitted", version: 5, days: 10 });

    await expect(service.decide(mei, seen.id, seen.version, approve)).rejects.toMatchObject({
      code: "stale_version",
    });
    expect(await service.get(aina, seen.id)).toMatchObject({ status: "submitted", version: 5 });
    expect(await service.decide(mei, seen.id, 5, approve)).toMatchObject({ status: "approved" });
  });

  it("refuses a decision that races with a withdrawal", async () => {
    const { aina, mei } = company;
    const request = await submitted();
    const results = await Promise.allSettled([
      service.withdraw(aina, request.id, 2),
      service.decide(mei, request.id, 2, approve),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await service.history(aina, request.id)).toHaveLength(3);
  });

  it("can't edit a request while it waits for a decision", async () => {
    const request = await submitted();
    await expect(service.editLeave(company.aina, request.id, 2, THREE_DAYS)).rejects.toMatchObject({
      code: "wrong_status",
    });
  });
});

describe("rule 4: a request is decided once", () => {
  it("keeps one of two decisions made at the same time", async () => {
    for (let round = 0; round < 10; round += 1) {
      const { aina, mei, omar } = await addCompany(testDb.db);
      const draft = await service.draftLeave(aina, THREE_DAYS);
      await service.submit(aina, draft.id, 1);
      const results = await Promise.allSettled([
        service.decide(mei, draft.id, 2, approve),
        service.decide(omar, draft.id, 2, { outcome: "reject", reason: "Short of people" }),
      ]);
      const refused = results.filter((r) => r.status === "rejected");
      expect(refused).toHaveLength(1);
      expect(refused[0]?.reason).toMatchObject({ code: "stale_version" });

      const history = await service.history(aina, draft.id);
      expect(history.map((e) => e.version)).toEqual([1, 2, 3]);
      const { status } = await service.get(aina, draft.id);
      expect(history.at(-1)?.toStatus).toBe(status);
      const balance = await service.balance(aina, "annual", 2027);
      expect(balance).toMatchObject({ approved: status === "approved" ? 3 : 0, held: 0 });
    }
  });

  it("refuses a second decision later on", async () => {
    const request = await submitted();
    await service.decide(company.mei, request.id, 2, approve);
    await expect(service.decide(company.omar, request.id, 3, approve)).rejects.toMatchObject({
      code: "wrong_status",
    });
  });
});

describe("rule 5: every change is logged", () => {
  it("records who did what, through which channel, and what the request said", async () => {
    const { aina, ainaAgent, mei } = company;
    const draft = await service.draftLeave(ainaAgent, THREE_DAYS);
    await service.editLeave(aina, draft.id, 1, { ...THREE_DAYS, endDate: "2027-01-05" });
    await service.submit(aina, draft.id, 2);
    await service.decide(mei, draft.id, 3, { outcome: "reject", reason: " Stocktake week " });

    const history = await service.history(aina, draft.id);
    expect(
      history.map((e) => [e.action, e.actorName, e.channel, e.fromStatus, e.toStatus, e.reason]),
    ).toEqual([
      ["draft", "Aina", "agent", null, "draft", null],
      ["edit", "Aina", "browser", "draft", "draft", null],
      ["submit", "Aina", "browser", "draft", "submitted", null],
      ["reject", "Mei", "browser", "submitted", "rejected", "Stocktake week"],
    ]);
    expect(history[0]?.snapshot).toEqual({
      kind: "leave",
      ...THREE_DAYS,
      days: 3,
      holidays: [],
    });
    for (const { snapshot } of history.slice(1)) expect(snapshot).toMatchObject({ days: 2 });
    // The note wasn't edited, so it's still labelled as the agent's.
    expect(await service.get(aina, draft.id)).toMatchObject({ noteChannel: "agent" });
    // Once a person rewrites it, it's theirs.
    const rewritten = await service.editLeave(aina, draft.id, 4, { ...THREE_DAYS, note: "Moved" });
    expect(rewritten).toMatchObject({ note: "Moved", noteChannel: "browser" });
  });

  it("shows a manager what was submitted, not the drafts before it", async () => {
    const { aina, mei } = company;
    const draft = await service.draftLeave(aina, { ...THREE_DAYS, note: "Interview elsewhere" });
    await service.editLeave(aina, draft.id, 1, { ...THREE_DAYS, note: "Personal" });
    await service.submit(aina, draft.id, 2);
    await service.withdraw(aina, draft.id, 3);
    await service.submit(aina, draft.id, 4);

    const seen = await service.history(mei, draft.id);
    expect(seen.map((e) => [e.version, e.action, e.snapshot.note])).toEqual([
      [3, "submit", "Personal"],
      [5, "submit", "Personal"],
    ]);
    expect(await service.history(aina, draft.id)).toHaveLength(5);
  });

  it("is closed to a colleague, an agent with a manager's token and another company", async () => {
    const request = await submitted();
    const other = await addCompany(testDb.db);
    const meiAgent: Actor = { ...company.mei, channel: "agent" };
    for (const actor of [company.bala, meiAgent, other.mei]) {
      await expect(service.history(actor, request.id)).rejects.toMatchObject({
        code: "not_found",
      });
    }
  });

  it("can't be changed, deleted or replaced", async () => {
    const { id } = await service.draftLeave(company.aina, THREE_DAYS);
    const { db } = testDb;
    await expect(
      db.prepare("UPDATE audit_events SET reason = 'x' WHERE request_id = ?").bind(id).run(),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      db.prepare("DELETE FROM audit_events WHERE request_id = ?").bind(id).run(),
    ).rejects.toThrow(/cannot be deleted/);
    // INSERT OR REPLACE removes the old row without running the delete trigger.
    const replace = db
      .prepare(
        `INSERT OR REPLACE INTO audit_events
         SELECT id, request_id, version, actor_id, channel, action, from_status, to_status, 'x',
           snapshot, at
         FROM audit_events WHERE request_id = ?`,
      )
      .bind(id);
    await expect(replace.run()).rejects.toThrow(/cannot be replaced/);
    // Nor can a row be swapped by its row number, because the table has none.
    const byRowid = db
      .prepare(
        `INSERT OR REPLACE INTO audit_events (rowid, id, request_id, version, actor_id, channel,
           action, to_status, snapshot, at)
         SELECT rowid, 'swapped', request_id, 99, actor_id, channel, action, to_status, snapshot, at
         FROM audit_events WHERE request_id = ?`,
      )
      .bind(id);
    await expect(byRowid.run()).rejects.toThrow(/rowid/);
    expect(await service.history(company.aina, id)).toMatchObject([{ version: 1, reason: null }]);
  });

  it("can be cleared for a demo sandbox", async () => {
    const sandbox = await addCompany(testDb.db, "2026-12-23T02:00:00Z");
    const { id } = await service.draftLeave(sandbox.aina, THREE_DAYS);
    const result = await testDb.db
      .prepare("DELETE FROM audit_events WHERE request_id = ?")
      .bind(id)
      .run();
    expect(result.meta.changes).toBe(1);
  });
});
