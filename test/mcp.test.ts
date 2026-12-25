import type { Client } from "@modelcontextprotocol/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { serveMcp } from "../src/http/mcp-route.ts";
import { MAX_LISTED } from "../src/mcp/tools.ts";
import type { Env } from "../src/worker.ts";
import {
  brokenBinding,
  connectAs,
  ORIGIN,
  testEnv,
  type WorkerFetch,
  workerFetch,
} from "./mcp-client.ts";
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
let fetch: WorkerFetch;
let company: TestCompany;
let githubId: number;
let client: Client;
let accessToken: string;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  test = await openTestDb();
  fetch = workerFetch(testEnv(test));
});
afterAll(async () => {
  await test.dispose();
  vi.useRealTimers();
});
beforeEach(async () => {
  company = await addCompany(test.db);
  githubId = await linkGithub(test.db, company.aina);
  ({ client, accessToken } = await connectAs(fetch, githubId));
});
afterEach(async () => {
  await client.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content[0] as { text: string }).text;
  // biome-ignore lint/suspicious/noExplicitAny: each test knows the shape of the tool it calls.
  return { isError: result.isError === true, text, output: result.structuredContent as any };
}

describe("the tools an agent gets", () => {
  it("has no way to submit, edit, withdraw or decide", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "discard_draft",
      "draft_expense_claim",
      "draft_leave_request",
      "get_leave_balance",
      "list_my_requests",
    ]);
  });

  it("tells the agent that a draft is not a request for leave", () => {
    expect(client.getInstructions()).toContain("never say that leave or a claim was requested");
  });
});

describe("draft_leave_request", () => {
  it("saves a draft as the signed-in person and returns its link", async () => {
    const { output, text } = await call("draft_leave_request", { ...THREE_DAYS });

    const [saved] = await serviceAt(test.db).listOwn(company.aina);
    expect(saved).toMatchObject({ ...THREE_DAYS, status: "draft", days: 3, noteChannel: "agent" });
    expect(output).toMatchObject({
      request: { id: saved?.id, version: 1, status: "draft", days: 3 },
      balance: { leaveType: "annual", year: 2027, available: 12 },
    });
    expect(output.request.reviewUrl).toBe(`${ORIGIN}/requests/${saved?.id}`);
    expect(output.nextStep).toContain("only a draft");
    expect(JSON.parse(text)).toEqual(output);
  });

  it("tells the agent which public holidays aren't counted", async () => {
    const dates = { leaveType: "annual", startDate: "2027-05-17", endDate: "2027-05-21" };
    const { output } = await call("draft_leave_request", dates);
    expect(output.request).toMatchObject({
      days: 3,
      holidays: [
        { date: "2027-05-17", name: "Hari Raya Qurban" },
        { date: "2027-05-20", name: "Wesak Day" },
      ],
    });
  });

  it("works without a note", async () => {
    const { note, ...dates } = THREE_DAYS;
    const { output } = await call("draft_leave_request", dates);
    expect(output.request.note).toBe("");
  });

  it("explains a refusal, so the agent can fix it", async () => {
    const result = await call("draft_leave_request", { ...THREE_DAYS, endDate: "2027-01-01" });
    expect(result).toMatchObject({
      isError: true,
      text: "The end date is before the start date.",
    });
  });

  it.each([
    ["a status", { status: "approved" }],
    ["a number of days", { days: 1 }],
    ["another employee", { employeeId: "someone-else" }],
    ["the browser channel", { channel: "browser" }],
  ])("refuses %s as an argument", async (_label, extra) => {
    const result = await call("draft_leave_request", { ...THREE_DAYS, ...extra });
    expect(result.isError).toBe(true);
    expect(await serviceAt(test.db).listOwn(company.aina)).toEqual([]);
  });
});

describe("draft_expense_claim", () => {
  const { amount, ...rest } = LUNCH;
  const claim = { ...rest, amountRinggit: Number(amount) };

  it("saves a draft claim as the signed-in person and returns its link", async () => {
    const { output } = await call("draft_expense_claim", claim);
    const [saved] = await serviceAt(test.db).listOwn(company.aina);
    expect(saved).toMatchObject({ kind: "claim", status: "draft", amountSen: 4590 });
    expect(output).toMatchObject({
      request: {
        ...claim,
        kind: "claim",
        status: "draft",
        reviewUrl: `${ORIGIN}/requests/${saved?.id}`,
      },
      nextStep: expect.stringContaining("only a draft"),
    });
  });

  it("explains a refusal, so the agent can fix it", async () => {
    const result = await call("draft_expense_claim", { ...claim, amountRinggit: 45.999 });
    expect(result).toMatchObject({
      isError: true,
      text: "The amount must be in ringgit and sen, such as 45.90.",
    });
  });

  it.each([
    ["no reason", { note: undefined }],
    ["a status", { status: "approved" }],
    ["an amount in sen", { amountSen: 4590 }],
  ])("refuses %s", async (_label, change) => {
    expect((await call("draft_expense_claim", { ...claim, ...change })).isError).toBe(true);
    expect(await serviceAt(test.db).listOwn(company.aina)).toEqual([]);
  });
});

describe("get_leave_balance", () => {
  it("gives this year's balances and today's date in Malaysia", async () => {
    const { output } = await call("get_leave_balance");
    expect(output).toMatchObject({
      today: "2026-12-22",
      balances: [
        { leaveType: "annual", year: 2026, entitled: 12, available: 12 },
        { leaveType: "sick", year: 2026, entitled: 18, available: 18 },
      ],
    });
  });

  it("can look at another year", async () => {
    const service = serviceAt(test.db);
    const draft = await service.draftLeave(company.aina, THREE_DAYS);
    await service.submit(company.aina, draft.id, draft.version);
    const { output } = await call("get_leave_balance", { year: 2027 });
    expect(output.balances[0]).toMatchObject({ year: 2027, held: 3, available: 9 });
  });
});

describe("list_my_requests", () => {
  it("shows only the signed-in person's requests", async () => {
    const service = serviceAt(test.db);
    await service.draftLeave(company.bala, THREE_DAYS);
    const mine = await service.draftLeave(company.aina, THREE_DAYS);
    const { output } = await call("list_my_requests");
    expect(output.requests.map((r: { id: string }) => r.id)).toEqual([mine.id]);
    expect(output.total).toBe(1);
  });

  it("lists leave and claims together", async () => {
    const service = serviceAt(test.db);
    await service.draftLeave(company.aina, THREE_DAYS);
    await service.draftClaim(company.aina, LUNCH);
    const { output } = await call("list_my_requests");
    expect(output.requests).toHaveLength(2);
    expect(output.requests).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "leave", days: 3 }),
        expect.objectContaining({ kind: "claim", amountRinggit: 45.9 }),
      ]),
    );
  });

  it("filters by status", async () => {
    const service = serviceAt(test.db);
    await service.draftLeave(company.aina, THREE_DAYS);
    const draft = await service.draftLeave(company.aina, THREE_DAYS);
    await service.submit(company.aina, draft.id, draft.version);
    const { output } = await call("list_my_requests", { status: "submitted" });
    expect(output.requests).toMatchObject([{ id: draft.id, status: "submitted" }]);
  });

  it("caps a long list and says how many there are", async () => {
    const service = serviceAt(test.db);
    // One is submitted first, because a person can't keep more drafts than a list shows.
    const first = await service.draftLeave(company.aina, THREE_DAYS);
    await service.submit(company.aina, first.id, first.version);
    for (let i = 0; i < MAX_LISTED; i += 1) await service.draftLeave(company.aina, THREE_DAYS);
    const { output } = await call("list_my_requests");
    expect(output.requests).toHaveLength(MAX_LISTED);
    expect(output.total).toBe(MAX_LISTED + 1);
  });
});

describe("discard_draft", () => {
  it("drops a draft", async () => {
    const draft = await serviceAt(test.db).draftLeave(company.aina, THREE_DAYS);
    const { output } = await call("discard_draft", { id: draft.id, version: draft.version });
    expect(output).toEqual({ id: draft.id, status: "discarded" });
    expect(await serviceAt(test.db).listOwn(company.aina)).toEqual([]);
  });

  it("leaves a submitted request alone", async () => {
    const service = serviceAt(test.db);
    const draft = await service.draftLeave(company.aina, THREE_DAYS);
    const { id, version } = await service.submit(company.aina, draft.id, draft.version);
    const result = await call("discard_draft", { id, version });
    expect(result.isError).toBe(true);
    expect((await service.get(company.aina, id)).status).toBe("submitted");
  });

  it("can't touch someone else's draft", async () => {
    const draft = await serviceAt(test.db).draftLeave(company.bala, THREE_DAYS);
    const result = await call("discard_draft", { id: draft.id, version: draft.version });
    expect(result).toMatchObject({ isError: true, text: "There is no request with that ID." });
  });
});

describe("access", () => {
  const message = (rpc: object, id = 1) => ({ jsonrpc: "2.0", id, ...rpc });
  /** Sends one message, or several as a batch in one request. */
  const send = (
    token?: string,
    overrides: Partial<Env> = {},
    rpc: object | object[] = { method: "tools/list" },
  ) =>
    workerFetch(testEnv(test, overrides))(`${ORIGIN}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(
        Array.isArray(rpc) ? rpc.map((each, i) => message(each, i + 1)) : message(rpc),
      ),
    });

  it("needs a token", async () => {
    const response = await send();
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("resource_metadata=");
  });

  it("needs the scope for drafting", async () => {
    const response = await serveMcp(
      new Request(`${ORIGIN}/mcp`),
      { auth: { token: "t", audience: `${ORIGIN}/mcp`, scope: [] }, props: { githubId } },
      { db: test.db, rateLimiter: { limit: async () => ({ success: true }) } },
    );
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain("requests:draft");
  });

  it("stops as soon as the account is unlinked", async () => {
    expect((await send(accessToken)).status).toBe(200);
    await test.db
      .prepare("UPDATE employees SET github_id = NULL WHERE github_id = ?")
      .bind(githubId)
      .run();
    expect((await send(accessToken)).status).toBe(403);
  });

  it("limits requests per person", async () => {
    const limit = vi.fn(async () => ({ success: false }));
    const response = await send(accessToken, { PERSON_LIMITER: { limit } });
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(limit).toHaveBeenCalledWith({ key: `agent:github-${githubId}` });
  });

  it("answers only the first tool call in a request, so the limit counts calls", async () => {
    const draft = {
      method: "tools/call",
      params: { name: "draft_leave_request", arguments: THREE_DAYS },
    };
    const response = await send(accessToken, {}, [draft, draft]);
    expect(await response.text()).toContain("one tool call");
    expect(await serviceAt(test.db).listOwn(company.aina)).toHaveLength(1);
  });

  it("doesn't show the agent the details of a fault", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const DB = brokenBinding(test.db, "batch", "D1_ERROR: secret table");
    const params = { name: "draft_leave_request", arguments: THREE_DAYS };
    const response = await send(accessToken, { DB }, { method: "tools/call", params });
    const body = await response.text();
    expect(body).toContain("Something went wrong in Lulus");
    expect(body).not.toContain("D1_ERROR");
    expect(logged).toHaveBeenCalled();
  });
});
