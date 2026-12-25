import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "../src/core/requests.ts";
import type { ExpenseClaim, LeaveBalance, LeaveRequest, RequestDetail } from "../src/http/api.ts";
import { startSession } from "../src/http/sessions.ts";
import type { Env } from "../src/worker.ts";
import { brokenBinding, connectAs, ORIGIN, testEnv, workerFetch } from "./mcp-client.ts";
import {
  addCompany,
  LUNCH,
  linkGithub,
  NOW,
  openTestDb,
  serviceAt,
  type TestCompany,
  type TestDb,
  THREE_DAYS,
} from "./support.ts";

let test: TestDb;
let company: TestCompany;

beforeAll(async () => {
  test = await openTestDb();
});
afterAll(() => test.dispose());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  company = await addCompany(test.db);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The web app of a signed-in person. */
async function appOf(person: Actor, overrides: Partial<Env> = {}) {
  const cookie = (await startSession(test.db, person.employeeId, NOW)).split(";")[0] as string;
  const fetch = workerFetch(testEnv(test, overrides));
  return async <T>(method: string, path: string, body?: unknown, headers = {}) => {
    const response = await fetch(`${ORIGIN}/api${path}`, {
      method,
      headers: { cookie, origin: ORIGIN, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : undefined) as T };
  };
}

describe("a request in the web app", () => {
  it("goes from an agent's draft to approved", async () => {
    const draft = await serviceAt(test.db).draftLeave(company.ainaAgent, THREE_DAYS);
    const aina = await appOf(company.aina);
    const mei = await appOf(company.mei);

    expect((await aina<LeaveRequest[]>("GET", "/requests")).body).toMatchObject([
      { id: draft.id, noteChannel: "agent" },
    ]);
    const submitted = await aina<LeaveRequest>("POST", `/requests/${draft.id}/submit`, {
      version: draft.version,
    });
    expect(submitted.body.status).toBe("submitted");

    const queue = await mei<LeaveRequest[]>("GET", "/queue");
    expect(queue.body).toMatchObject([{ id: draft.id, employeeName: "Aina" }]);
    const approved = await mei<LeaveRequest>("POST", `/requests/${draft.id}/decision`, {
      version: submitted.body.version,
      outcome: "approve",
    });
    expect(approved.body.status).toBe("approved");

    const { body } = await aina<RequestDetail>("GET", `/requests/${draft.id}`);
    expect(body.history.map((e) => [e.action, e.channel, e.actorName])).toEqual([
      ["draft", "agent", "Aina"],
      ["submit", "browser", "Aina"],
      ["approve", "browser", "Mei"],
    ]);
    const balances = await aina<LeaveBalance[]>("GET", "/balances/2027");
    expect(balances.body[0]).toMatchObject({ leaveType: "annual", approved: 3, available: 9 });
  });

  it("can be written, withdrawn, rejected, edited and discarded", async () => {
    const aina = await appOf(company.aina);
    const mei = await appOf(company.mei);
    const act = async (app: typeof aina, action: string, body: object) =>
      (await app<LeaveRequest>("POST", `/requests/${id}/${action}`, body)).body;

    const created = await aina<LeaveRequest>("POST", "/requests", { leave: THREE_DAYS });
    expect(created).toMatchObject({ status: 201, body: { noteChannel: "browser", days: 3 } });
    const { id } = created.body;
    await act(aina, "submit", { version: 1 });
    expect((await act(aina, "withdraw", { version: 2 })).status).toBe("draft");
    await act(aina, "submit", { version: 3 });
    const reason = "Stocktake that week";
    const rejected = await act(mei, "decision", { version: 4, outcome: "reject", reason });
    expect(rejected.status).toBe("rejected");
    const leave = { ...THREE_DAYS, endDate: "2027-01-05" };
    const edited = await aina<LeaveRequest>("PUT", `/requests/${id}`, { version: 5, leave });
    expect(edited.body).toMatchObject({ status: "draft", days: 2 });
    const discarded = await aina("POST", `/requests/${id}/discard`, { version: 6 });
    expect(discarded.status).toBe(204);
    expect((await aina("GET", "/requests")).body).toEqual([]);
  });

  it("can be an expense claim, edited and submitted", async () => {
    const aina = await appOf(company.aina);
    const created = await aina<ExpenseClaim>("POST", "/requests", { claim: LUNCH });
    expect(created).toMatchObject({ status: 201, body: { kind: "claim", amountSen: 4590 } });
    const { id } = created.body;
    const claim = { ...LUNCH, amount: "15.30" };
    const edited = await aina<ExpenseClaim>("PUT", `/requests/${id}`, { version: 1, claim });
    expect(edited.body).toMatchObject({ version: 2, amountSen: 1530 });
    const submitted = await aina("POST", `/requests/${id}/submit`, { version: 2 });
    expect(submitted.body).toMatchObject({ status: "submitted" });
  });

  it("warns the manager, and only the manager, when a claim may be a duplicate", async () => {
    const aina = await appOf(company.aina);
    const submit = async () => {
      const { id } = (await aina<ExpenseClaim>("POST", "/requests", { claim: LUNCH })).body;
      await aina("POST", `/requests/${id}/submit`, { version: 1 });
      return id;
    };
    const [first, second] = [await submit(), await submit()];
    const mei = await appOf(company.mei);
    expect((await mei<RequestDetail>("GET", `/requests/${second}`)).body).toMatchObject({
      possibleDuplicates: [{ id: first, employeeName: "Aina", amountSen: 4590 }],
    });
    expect((await aina<RequestDetail>("GET", `/requests/${second}`)).body).toMatchObject({
      possibleDuplicates: [],
    });
  });

  it("is refused with a code and a message the app can show", async () => {
    const aina = await appOf(company.aina);
    const { body: draft } = await aina<LeaveRequest>("POST", "/requests", { leave: THREE_DAYS });
    const stale = await aina("POST", `/requests/${draft.id}/submit`, { version: 9 });
    expect(stale).toMatchObject({ status: 409, body: { error: { code: "stale_version" } } });
    const queue = await aina("GET", "/queue");
    expect(queue).toMatchObject({ status: 403, body: { error: { code: "manager_only" } } });
  });
});

describe("who can use the API", () => {
  it("refuses an agent's token, so an agent can't submit or decide", async () => {
    const githubId = await linkGithub(test.db, company.aina);
    const fetch = workerFetch(testEnv(test));
    const { client, accessToken } = await connectAs(fetch, githubId);
    await client.close();
    const draft = await serviceAt(test.db).draftLeave(company.ainaAgent, THREE_DAYS);
    for (const action of ["submit", "withdraw", "decision", "discard"]) {
      const response = await fetch(`${ORIGIN}/api/requests/${draft.id}/${action}`, {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken}`, origin: ORIGIN },
        body: JSON.stringify({ version: 1 }),
      });
      expect(response.status).toBe(401);
    }
    expect((await serviceAt(test.db).get(company.aina, draft.id)).status).toBe("draft");
  });

  it.each([
    ["another site", { origin: "https://evil.example" }],
    ["a page with no origin", { origin: "null" }],
  ])("refuses a change sent by %s", async (_label, headers) => {
    const aina = await appOf(company.aina);
    const response = await aina("POST", "/requests", { leave: THREE_DAYS }, headers);
    expect(response).toMatchObject({ status: 403, body: { error: { code: "forbidden_origin" } } });
    expect((await aina("GET", "/requests")).body).toEqual([]);
  });
});

describe("a call the API can't serve", () => {
  it.each([
    ["no body", undefined],
    ["an unknown field", { leave: { ...THREE_DAYS, days: 1 } }],
    ["an unknown leave type", { leave: { ...THREE_DAYS, leaveType: "unpaid" } }],
    ["an amount that isn't text", { claim: { ...LUNCH, amount: 45.9 } }],
    ["leave and a claim at once", { leave: THREE_DAYS, claim: LUNCH }],
  ])("gets a 400 for %s", async (_label, body) => {
    const aina = await appOf(company.aina);
    const response = await aina("POST", "/requests", body);
    expect(response).toMatchObject({ status: 400, body: { error: { code: "invalid_input" } } });
  });

  it("gets a 429 for too many changes, while reading still works", async () => {
    const limit = vi.fn(async () => ({ success: false }));
    const aina = await appOf(company.aina, { PERSON_LIMITER: { limit } });
    const response = await aina("POST", "/requests", { leave: THREE_DAYS });
    expect(response).toMatchObject({ status: 429, body: { error: { code: "too_many_requests" } } });
    expect(limit).toHaveBeenCalledWith({ key: `browser:${company.aina.employeeId}` });
    expect((await aina("GET", "/requests")).status).toBe(200);
  });

  it("gets a 404 for an unknown path", async () => {
    const aina = await appOf(company.aina);
    expect(await aina("GET", "/nothing")).toMatchObject({ status: 404 });
  });

  it("doesn't get the details of a fault", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const aina = await appOf(company.aina, { DB: brokenBinding(test.db, "batch", "D1_ERROR: x") });
    const response = await aina("POST", "/requests", { leave: THREE_DAYS });
    expect(response).toMatchObject({ status: 500, body: { error: { code: "fault" } } });
    expect(JSON.stringify(response.body)).not.toContain("D1_ERROR");
    expect(logged).toHaveBeenCalled();
  });
});
