import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDemo,
  DEMO_HOURS,
  deleteEndedDemos,
  MAX_DEMOS,
  MAX_DEMOS_PER_ADDRESS,
} from "../src/core/demo.ts";
import type { AnyRequest, LeaveRequest, Me, RequestDetail } from "../src/http/api.ts";
import { addressOf } from "../src/http/rate-limit.ts";
import worker, { type Env } from "../src/worker.ts";
import {
  Browser,
  connectWith,
  fakeGithub,
  ORIGIN,
  startSignIn,
  testEnv,
  type WorkerFetch,
  workerFetch,
} from "./mcp-client.ts";
import { addCompany, NOW, openTestDb, serviceAt, type TestDb, THREE_DAYS } from "./support.ts";

const AFTER_DEMO = new Date(NOW.getTime() + DEMO_HOURS * 3_600_000);

let test: TestDb;
let env: Env;
let fetch: WorkerFetch;
let visitor: Browser;

beforeAll(async () => {
  test = await openTestDb();
  env = testEnv(test);
  fetch = workerFetch(env);
});
afterAll(() => test.dispose());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  visitor = new Browser(fetch);
  expect((await start()).status).toBe(204);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const post = (path: string, body: object = {}, browser = visitor) =>
  browser.open(`${ORIGIN}/api${path}`, {
    method: "POST",
    headers: { origin: ORIGIN },
    body: JSON.stringify(body),
  });
/** Everyone comes from an address of their own, unless a test says otherwise. */
const start = (address: string = crypto.randomUUID(), browser = visitor) =>
  browser.open(`${ORIGIN}/api/demo`, {
    method: "POST",
    headers: { origin: ORIGIN, "cf-connecting-ip": address },
  });
/** How many of these demos start when they're all asked for at the same moment. */
const startedOf = async (addresses: readonly string[]) => {
  const responses = await Promise.all(addresses.map((each) => start(each, new Browser(fetch))));
  const refused = responses.filter(({ status }) => status !== 204);
  expect(refused.every(({ status }) => status === 503)).toBe(true);
  return responses.length - refused.length;
};
/** Takes places without starting real demos, which is slow. */
const fillPlaces = (count: number, startedFrom: string | null = null) =>
  test.db
    .prepare(
      `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1)
       INSERT INTO companies (id, name, created_at, expires_at, started_from)
       SELECT 'full-' || i || coalesce(?2, ''), 'x', ?3, ?3, ?2 FROM n`,
    )
    .bind(count, startedFrom, AFTER_DEMO.toISOString())
    .run();
const get = async <T>(path: string, browser = visitor) =>
  (await (await browser.open(`${ORIGIN}/api${path}`)).json()) as T;
const personIn = async (name: string) =>
  (await get<Me>("/me")).demo?.people.find((each) => each.name === name)?.employeeId as string;
const become = async (name: string) => post("/demo/person", { employeeId: await personIn(name) });

describe("a demo", () => {
  it("starts with something for each side to do", async () => {
    const me = await get<Me>("/me");
    expect(me).toMatchObject({ name: "Aina", demo: { endsAt: AFTER_DEMO.toISOString() } });
    const [draft] = await get<LeaveRequest[]>("/requests");
    expect(draft).toMatchObject({ status: "draft", noteChannel: "agent" });
    expect((await become("Mei")).status).toBe(204);
    const queue = await get<AnyRequest[]>("/queue");
    expect(queue.map((r) => `${r.employeeName}: ${r.kind}`).sort()).toEqual([
      "Bala: claim",
      "Bala: leave",
    ]);
    const claim = queue.find((r) => r.kind === "claim") as AnyRequest;
    expect(await get<RequestDetail>(`/requests/${claim.id}`)).toMatchObject({
      possibleDuplicates: [{ employeeName: "Bala", status: "approved" }],
    });
  });

  it("lets one visitor submit as the employee and approve as the manager", async () => {
    const [draft] = (await get<LeaveRequest[]>("/requests")) as [LeaveRequest];
    await post(`/requests/${draft.id}/submit`, { version: 1 });
    const approve = { version: 2, outcome: "approve" };
    expect((await post(`/requests/${draft.id}/decision`, approve)).status).toBe(403);
    await become("Mei");
    expect((await post(`/requests/${draft.id}/decision`, approve)).status).toBe(200);
  });

  it("is private to its visitor", async () => {
    const other = new Browser(fetch);
    await start(undefined, other);
    const [draft] = (await get<LeaveRequest[]>("/requests")) as [LeaveRequest];
    expect((await other.open(`${ORIGIN}/api/requests/${draft.id}`)).status).toBe(404);
    const employeeId = await personIn("Mei");
    expect((await post("/demo/person", { employeeId }, other)).status).toBe(404);
    expect((await get<Me>("/me", other)).name).toBe("Aina");
  });

  it.each([
    ["a weekend", "2026-08-23", "2026-09-21"],
    ["a day whose fifth week has a public holiday", "2026-08-10", "2026-09-21"],
    ["a day whose fifth week crosses into a new year", "2024-11-25", "2025-01-06"],
  ])("can start on %s", async (_label, day, firstDay) => {
    const { employeeId } = await createDemo(test.db, new Date(`${day}T04:00:00Z`), "x");
    const start = await test.db
      .prepare(
        `SELECT d.start_date FROM leave_details d JOIN requests r ON r.id = d.request_id
         WHERE r.employee_id = ?`,
      )
      .bind(employeeId)
      .first("start_date");
    expect(start).toBe(firstDay);
  });

  it("is refused when too many are running, even if they all start at once", async () => {
    const free = 2;
    const running = await test.db
      .prepare("SELECT count(*) AS n FROM companies WHERE expires_at > ?")
      .bind(NOW.toISOString())
      .first<number>("n");
    await fillPlaces(MAX_DEMOS - free - Number(running));
    const started = await startedOf(["a", "b", "c", "d", "e", "f"]);
    await test.db.prepare("DELETE FROM companies WHERE id LIKE 'full-%'").run();
    expect(started).toBe(free);
  });

  it("is refused when one address has started too many, until those have ended", async () => {
    const office = "203.0.113.7";
    const free = 2;
    await fillPlaces(MAX_DEMOS_PER_ADDRESS - free, office);
    expect(await startedOf([office, office, office, office])).toBe(free);
    expect(await startedOf([office, "203.0.113.8"])).toBe(1);
    vi.setSystemTime(AFTER_DEMO);
    expect(await startedOf([office])).toBe(1);
  });

  it("counts every IPv6 address of one network as the same", async () => {
    const from = new Request(ORIGIN, { headers: { "cf-connecting-ip": "2001:db8::1" } });
    await fillPlaces(MAX_DEMOS_PER_ADDRESS - 1, addressOf(from));
    expect(await startedOf(["2001:db8::2", "2001:db8:0:0:a:b:c:d"])).toBe(1);
    expect(await startedOf(["2001:db8:0:1::1"])).toBe(1);
  });
});

describe("a company that isn't a demo", () => {
  it("doesn't let anyone act as someone else", async () => {
    const { aina, mei } = await addCompany(test.db);
    await test.db.prepare("UPDATE sessions SET employee_id = ?").bind(aina.employeeId).run();
    expect(await get<Me>("/me")).toMatchObject({ name: "Aina", demo: null });
    expect((await post("/demo/person", { employeeId: mei.employeeId })).status).toBe(404);
    expect((await get<Me>("/me")).name).toBe("Aina");
  });
});

describe("a visitor's agent", () => {
  it("connects from the demo's browser without GitHub, and can only draft", async () => {
    const github = fakeGithub({});
    const { client } = await connectWith(fetch, visitor);
    await client.callTool({ name: "draft_leave_request", arguments: { ...THREE_DAYS } });
    expect(await get<LeaveRequest[]>("/requests")).toHaveLength(2);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(5);
    await client.close();
    expect(github).toHaveLength(0);
  });

  it("is told who it will connect as", async () => {
    const { authorizeUrl } = await startSignIn(fetch);
    const html = await (await visitor.open(authorizeUrl)).text();
    expect(html).toContain("connect as <strong>Aina</strong>");
    const stranger = await (await new Browser(fetch).open(authorizeUrl)).text();
    expect(stranger).toContain("sign in with GitHub next");
  });

  it("works on a server with no GitHub app, where only GitHub sign-in is missing", async () => {
    const { GITHUB_CLIENT_ID, ...rest } = env;
    const noGithub = workerFetch(rest);
    const browser = new Browser(noGithub, visitor);
    const { client } = await connectWith(noGithub, browser);
    await client.close();

    // The GitHub app can also go away while someone is reading the page.
    const { authorizeUrl } = await startSignIn(fetch);
    const stranger = new Browser(fetch);
    const page = await stranger.open(authorizeUrl);
    expect((await new Browser(noGithub, stranger).answer(page, "approve")).status).toBe(503);
  });

  it.each([
    ["switched person", () => become("Mei")],
    ["left the demo", () => vi.setSystemTime(AFTER_DEMO)],
  ])("isn't connected if the browser has %s since the page named one", async (_label, change) => {
    const { authorizeUrl } = await startSignIn(fetch);
    const page = await visitor.open(authorizeUrl);
    await change();
    const response = await visitor.answer(page, "approve");
    expect(response.status).toBe(409);
    expect(response.headers.get("location")).toBeNull();
  });

  it("isn't connected to a demo that started after the page asked for GitHub", async () => {
    const stranger = new Browser(fetch);
    const { authorizeUrl } = await startSignIn(fetch);
    const page = await stranger.open(authorizeUrl);
    await start(undefined, stranger);
    expect((await stranger.answer(page, "approve")).status).toBe(409);
  });

  it("has to sign in again once the demo has ended", async () => {
    const { client, signIn } = await connectWith(fetch, visitor);
    await client.close();
    const refresh = async () => {
      const response = await fetch(`${ORIGIN}/oauth/token`, {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: signIn.savedTokens?.refresh_token ?? "",
          client_id: signIn.clientInformation()?.client_id ?? "",
        }),
      });
      const body = (await response.json()) as { error?: string; refresh_token?: string };
      if (body.refresh_token && signIn.savedTokens) {
        signIn.savedTokens = { ...signIn.savedTokens, refresh_token: body.refresh_token };
      }
      return body;
    };
    expect((await refresh()).error).toBeUndefined();
    vi.setSystemTime(AFTER_DEMO);
    expect((await refresh()).error).toBe("invalid_grant");
  });
});

describe("the hourly clean-up", () => {
  const countIn = (table: string) =>
    test.db.prepare(`SELECT count(*) AS n FROM ${table}`).first<number>("n");

  it("deletes everything in a demo that has ended, and nothing else", async () => {
    vi.setSystemTime(AFTER_DEMO);
    await deleteEndedDemos(test.db, AFTER_DEMO);
    const tables = [
      "companies",
      "employees",
      "requests",
      "leave_details",
      "claim_details",
      "audit_events",
    ];
    const before = await Promise.all(tables.map(countIn));

    const { aina } = await addCompany(test.db);
    await serviceAt(test.db, NOW).draftLeave(aina, THREE_DAYS);
    await createDemo(test.db, NOW, "x");
    await createDemo(test.db, new Date(NOW.getTime() + 1), "x");
    await worker.scheduled({}, env);

    const added = (await Promise.all(tables.map(countIn))).map(
      (n, i) => Number(n) - Number(before[i]),
    );
    // The real company with its draft, and the demo with a millisecond left.
    expect(added).toEqual([2, 7, 5, 3, 2, 9]);
    expect((await visitor.open(`${ORIGIN}/api/me`)).status).toBe(401);
  });

  it("doesn't read more as other companies' history grows", async () => {
    await deleteEndedDemos(test.db, AFTER_DEMO);
    const rowsRead = async () => {
      await createDemo(test.db, NOW, "x");
      let read = 0;
      const metered = {
        prepare: (sql: string) => test.db.prepare(sql),
        batch: async (statements: D1PreparedStatement[]) => {
          const results = await test.db.batch(statements);
          read = results.reduce((sum, { meta }) => sum + meta.rows_read, 0);
          return results;
        },
      };
      await deleteEndedDemos(metered as D1Database, AFTER_DEMO);
      return read;
    };
    const before = await rowsRead();
    expect(before).toBeGreaterThan(0);

    const drafts = 20;
    const { aina } = await addCompany(test.db);
    const service = serviceAt(test.db, NOW);
    for (let i = 0; i < drafts; i++) await service.draftLeave(aina, THREE_DAYS);
    // Not exactly equal: a lookup that finds nothing can still read the row next to it.
    expect((await rowsRead()) - before).toBeLessThan(drafts);
  });
});
