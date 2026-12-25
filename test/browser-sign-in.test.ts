import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../src/http/api.ts";
import { SESSION_HOURS } from "../src/http/sessions.ts";
import {
  Browser,
  fakeGithub,
  locationOf,
  ORIGIN,
  testEnv,
  type WorkerFetch,
  workerFetch,
} from "./mcp-client.ts";
import {
  addCompany,
  linkGithub,
  NOW,
  openTestDb,
  type TestCompany,
  type TestDb,
} from "./support.ts";

let test: TestDb;
let fetch: WorkerFetch;
let company: TestCompany;
let githubId: number;
let browser: Browser;

beforeAll(async () => {
  test = await openTestDb();
  fetch = workerFetch(testEnv(test));
});
afterAll(() => test.dispose());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  company = await addCompany(test.db);
  githubId = await linkGithub(test.db, company.aina);
  browser = new Browser(fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Goes to GitHub and comes back. `answer` is what GitHub adds to the return address. */
async function signIn(returnTo = "", answer = "code=github-code"): Promise<Response> {
  const github = locationOf(await browser.open(`${ORIGIN}/login${returnTo}`));
  const state = github.searchParams.get("state");
  return browser.open(`${ORIGIN}/callback/browser?${answer}&state=${state}`);
}
const me = () => browser.open(`${ORIGIN}/api/me`);

describe("signing in to the web app", () => {
  it("starts a session as the linked employee", async () => {
    expect((await me()).status).toBe(401);
    fakeGithub({ id: githubId });
    const response = await signIn();
    expect(response.headers.get("location")).toBe("/");
    expect((await (await me()).json()) as Me).toEqual({
      employeeId: company.aina.employeeId,
      name: "Aina",
      role: "employee",
      companyName: "Kedai Contoh",
      state: "Kuala Lumpur",
      today: "2026-12-22",
      demo: null,
    });
  });

  it("keeps the session cookie away from scripts, and stores only its hash", async () => {
    fakeGithub({ id: githubId });
    const cookie = (await signIn()).headers.getSetCookie().find((c) => c.includes("session="));
    expect(cookie).toMatch(/^__Host-.*; Secure; HttpOnly; SameSite=Lax/);
    const token = /=([^;]+)/.exec(cookie ?? "")?.[1];
    const { results } = await test.db.prepare("SELECT * FROM sessions").all();
    expect(token).toHaveLength(43);
    expect(JSON.stringify(results)).not.toContain(token);
  });

  it("returns to the page the person came for", async () => {
    fakeGithub({ id: githubId });
    const response = await signIn("?returnTo=/requests/0a1b-2c3d");
    expect(response.headers.get("location")).toBe("/requests/0a1b-2c3d");
  });

  it.each(["https://evil.example", "//evil.example", "/\\evil.example", "/%09/evil.example"])(
    "never returns to another site: %s",
    async (returnTo) => {
      fakeGithub({ id: githubId });
      const response = await signIn(`?returnTo=${returnTo}`);
      expect(response.headers.get("location")).toBe("/");
    },
  );

  it("can only be finished by the browser that started it", async () => {
    const github = fakeGithub({ id: githubId });
    const state = locationOf(await browser.open(`${ORIGIN}/login`)).searchParams.get("state");
    const url = `${ORIGIN}/callback/browser?code=c&state=${state}`;
    expect((await new Browser(fetch).open(url)).status).toBe(400);
    expect((await browser.open(`${ORIGIN}/callback/browser?code=c&state=other`)).status).toBe(400);
    expect(github).toHaveLength(0);
  });

  it("refuses a GitHub account that isn't linked to an employee", async () => {
    fakeGithub({ id: 1 });
    const response = await signIn();
    expect(response.status).toBe(403);
    expect(await response.text()).toContain("not linked to an employee");
    expect((await me()).status).toBe(401);
  });

  it("says so when the person or GitHub gives up", async () => {
    expect((await signIn("", "error=access_denied")).status).toBe(400);
    vi.spyOn(console, "error").mockImplementation(() => {});
    fakeGithub({}, { error: "bad_verification_code" });
    expect((await signIn()).status).toBe(502);
  });
});

describe("a session", () => {
  beforeEach(async () => {
    fakeGithub({ id: githubId });
    await signIn();
  });

  it("ends when the person signs out, even for a copied cookie", async () => {
    const copy = new Browser(fetch, browser);
    const signOut = { method: "POST", headers: { origin: ORIGIN } };
    expect((await browser.open(`${ORIGIN}/api/sign-out`, signOut)).status).toBe(204);
    expect((await me()).status).toBe(401);
    expect((await copy.open(`${ORIGIN}/api/me`)).status).toBe(401);
  });

  it("ends after a working day, and is cleared away at the next sign-in", async () => {
    vi.setSystemTime(NOW.getTime() + SESSION_HOURS * 3_600_000 - 1);
    expect((await me()).status).toBe(200);
    vi.setSystemTime(NOW.getTime() + SESSION_HOURS * 3_600_000);
    expect((await me()).status).toBe(401);
    await signIn();
    const count = await test.db
      .prepare("SELECT count(*) AS n FROM sessions WHERE employee_id = ?")
      .bind(company.aina.employeeId)
      .first("n");
    expect(count).toBe(1);
  });

  it("ends when the account is unlinked", async () => {
    await linkGithub(test.db, company.aina);
    expect((await me()).status).toBe(401);
  });
});
