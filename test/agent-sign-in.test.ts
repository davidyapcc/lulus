import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  Browser,
  brokenBinding,
  connectAs,
  fakeGithub,
  locationOf,
  ORIGIN,
  startSignIn,
  testEnv,
  type WorkerFetch,
  workerFetch,
} from "./mcp-client.ts";
import { addCompany, linkGithub, openTestDb, type TestDb } from "./support.ts";

let test: TestDb;
let fetch: WorkerFetch;

beforeAll(async () => {
  test = await openTestDb();
  fetch = workerFetch(testEnv(test));
});
afterAll(() => test.dispose());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the consent page", () => {
  it("names the app, where access goes, and what it can and can't do", async () => {
    const { authorizeUrl } = await startSignIn(fetch, "Claude");
    const response = await fetch(authorizeUrl);
    const html = await response.text();
    expect(html).toContain("Let Claude prepare requests for you?");
    expect(html).toContain("its name is not verified");
    expect(html).toContain("<strong>localhost</strong>");
    expect(html).toContain("an app on your computer");
    expect(html).toContain("save or discard drafts for you");
    expect(html).toContain("can't submit or approve anything");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
  });

  it("escapes the name an app chose for itself", async () => {
    const { authorizeUrl } = await startSignIn(fetch, "<script>alert(1)</script>");
    const html = await (await fetch(authorizeUrl)).text();
    expect(html).not.toContain("<script>");
    expect(html).toContain("&#60;script&#62;");
  });

  it("shows the domain of an app that has one", async () => {
    const clientId = "https://client.example/metadata.json";
    const { authorizeUrl } = await startSignIn(fetch);
    vi.stubGlobal("Cloudflare", { compatibilityFlags: { global_fetch_strictly_public: true } });
    vi.stubGlobal("fetch", async () =>
      Response.json({
        client_id: clientId,
        client_name: "Client",
        redirect_uris: ["https://client.example/callback"],
        token_endpoint_auth_method: "none",
      }),
    );
    authorizeUrl.searchParams.set("client_id", clientId);
    authorizeUrl.searchParams.set("redirect_uri", "https://client.example/callback");
    const html = await (await fetch(authorizeUrl)).text();
    expect(html).toContain("Published by <strong>client.example</strong>");
    expect(html).not.toContain("an app on your computer");
  });

  it("refuses an app whose details can't be fetched", async () => {
    const { authorizeUrl } = await startSignIn(fetch);
    vi.stubGlobal("Cloudflare", { compatibilityFlags: { global_fetch_strictly_public: true } });
    vi.stubGlobal("fetch", async () => new Response("gone", { status: 404 }));
    authorizeUrl.searchParams.set("client_id", "https://gone.example/metadata.json");
    const response = await fetch(authorizeUrl);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("could not be verified");
  });

  it("sends Deny back to the app without going to GitHub", async () => {
    const { authorizeUrl } = await startSignIn(fetch);
    const browser = new Browser(fetch);
    const denied = await browser.answer(await browser.open(authorizeUrl), "deny");
    expect(locationOf(denied).host).toBe("localhost:9999");
    expect(locationOf(denied).searchParams.get("error")).toBe("access_denied");
  });

  it("can't be answered from another browser", async () => {
    const { authorizeUrl } = await startSignIn(fetch);
    const page = await new Browser(fetch).open(authorizeUrl);
    const response = await new Browser(fetch).answer(page, "approve");
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
  });

  it("answers 400 to a post that isn't a form", async () => {
    const response = await fetch(`${ORIGIN}/authorize`, { method: "POST", body: "approve" });
    expect(response.status).toBe(400);
  });

  it("shows, rather than redirects, a request from an unknown app", async () => {
    const { authorizeUrl } = await startSignIn(fetch);
    authorizeUrl.searchParams.set("client_id", "nobody");
    const response = await fetch(authorizeUrl);
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
  });

  it("sends a known app its own mistakes", async () => {
    const { authorizeUrl } = await startSignIn(fetch);
    authorizeUrl.searchParams.set("response_type", "token");
    const response = await fetch(authorizeUrl);
    expect(response.status).toBe(302);
    expect(locationOf(response).searchParams.get("error")).toBe("unsupported_response_type");
  });
});

describe("GitHub sign-in", () => {
  it("gives an employee's app a token that works, and asks GitHub only who they are", async () => {
    const { aina } = await addCompany(test.db);
    const githubId = await linkGithub(test.db, aina);
    const { client, accessToken } = await connectAs(fetch, githubId);
    expect(accessToken).not.toBe("");
    await client.close();

    const requests = fakeGithub({ id: githubId });
    const { authorizeUrl } = await startSignIn(fetch);
    const browser = new Browser(fetch);
    const toGithub = locationOf(await browser.answer(await browser.open(authorizeUrl), "approve"));
    expect(toGithub.searchParams.get("scope")).toBeNull();
    expect(toGithub.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/callback`);
    const state = toGithub.searchParams.get("state");
    await browser.open(`${ORIGIN}/callback?code=github-code&state=${state}`);

    const exchange = (await requests[0]?.json()) as { code: string; code_verifier: string };
    expect(exchange.code).toBe("github-code");
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(exchange.code_verifier),
    );
    expect(toGithub.searchParams.get("code_challenge")).toBe(
      Buffer.from(digest).toString("base64url"),
    );
  });

  it("grants only drafting, whatever the app asks for", async () => {
    const { aina } = await addCompany(test.db);
    fakeGithub({ id: await linkGithub(test.db, aina) });
    const { signIn, transport, authorizeUrl } = await startSignIn(fetch);
    authorizeUrl.searchParams.set("scope", "requests:draft requests:approve");
    const back = await new Browser(fetch).signIn(authorizeUrl);
    await transport.finishAuth(back.searchParams);
    expect(signIn.savedTokens?.scope).toBe("requests:draft");
  });

  it("refuses a GitHub account that isn't linked to an employee", async () => {
    fakeGithub({ id: 1 });
    const { authorizeUrl } = await startSignIn(fetch);
    const back = await new Browser(fetch).signIn(authorizeUrl);
    expect(back.searchParams.get("error")).toBe("access_denied");
    expect(back.searchParams.get("error_description")).toContain("not linked to an employee");
    expect(back.searchParams.get("code")).toBeNull();
  });

  it.each([
    ["GitHub refuses the code", { id: 1 }, { error: "bad_verification_code" }],
    ["GitHub doesn't say who it is", { message: "Bad credentials" }, undefined],
  ])("tells the app when %s", async (_label, user, token) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fakeGithub(user, token);
    const { authorizeUrl } = await startSignIn(fetch);
    const back = await new Browser(fetch).signIn(authorizeUrl);
    expect(back.searchParams.get("error")).toBe("server_error");
  });

  it.each(["error=access_denied", "code="])(
    "tells the app when the person comes back with %s",
    async (query) => {
      const { authorizeUrl } = await startSignIn(fetch);
      const browser = new Browser(fetch);
      const toGithub = await browser.answer(await browser.open(authorizeUrl), "approve");
      const state = locationOf(toGithub).searchParams.get("state");
      const back = locationOf(await browser.open(`${ORIGIN}/callback?${query}&state=${state}`));
      expect(back.searchParams.get("error")).toBe("access_denied");
    },
  );
});

describe("the Worker", () => {
  it.each(["/authorize", "/callback", "/login", "/callback/browser"])(
    "says so when GitHub isn't set up, at %s",
    async (path) => {
      const { GITHUB_CLIENT_SECRET, ...env } = testEnv(test);
      const response = await workerFetch(env)(`${ORIGIN}${path}`);
      expect(response.status).toBe(503);
    },
  );

  it("limits anonymous requests that cost something, per IP address", async () => {
    const limit = vi.fn(async () => ({ success: false }));
    const limited = workerFetch(testEnv(test, { SIGN_IN_LIMITER: { limit } }));
    const headers = { "cf-connecting-ip": "203.0.113.7", origin: ORIGIN };
    const register = await limited(`${ORIGIN}/oauth/register`, { method: "POST", headers });
    expect(register.status).toBe(429);
    // The second is another way to write the same path.
    for (const path of ["/api/demo", "/api/%64emo"]) {
      const demo = await limited(`${ORIGIN}${path}`, { method: "POST", headers });
      expect(demo.status).toBe(429);
    }
    expect((await limited(`${ORIGIN}/authorize`)).status).toBe(429);
    expect(limit.mock.calls).toEqual([
      [{ key: "203.0.113.7" }],
      [{ key: "203.0.113.7" }],
      [{ key: "203.0.113.7" }],
      [{ key: "unknown" }],
    ]);
  });

  it("limits the web app's sign-in callback, whose cookie and state a script can make up", async () => {
    const github = fakeGithub({ id: 1 });
    const limit = vi.fn(async () => ({ success: false }));
    const limited = workerFetch(testEnv(test, { SIGN_IN_LIMITER: { limit } }));
    const response = await limited(`${ORIGIN}/callback/browser?state=a&code=x`, {
      headers: { cookie: "__Host-lulus-login=a.b./" },
    });
    expect(response.status).toBe(429);
    expect(github).toHaveLength(0);
  });

  it("sends plain http to https, except on this machine", async () => {
    const response = await fetch("http://lulus.example/mcp?from=http", { method: "POST" });
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("https://lulus.example/mcp?from=http");
    for (const local of ["localhost:8787", "127.0.0.1:8787", "[::1]:8787"]) {
      expect((await fetch(`http://${local}/mcp`, { method: "POST" })).status).toBe(401);
    }
  });

  it("serves the web app at any path that isn't for a program", async () => {
    expect(await (await fetch(`${ORIGIN}/requests/some-id`)).text()).toBe("the web app");
    expect((await fetch(`${ORIGIN}/.well-known/openid-configuration`)).status).toBe(404);
    expect((await fetch(`${ORIGIN}/oauth/unknown`)).status).toBe(404);
  });

  it("answers 405 to a method a sign-in page doesn't have", async () => {
    expect((await fetch(`${ORIGIN}/callback`, { method: "POST" })).status).toBe(405);
    expect((await fetch(`${ORIGIN}/login`, { method: "POST" })).status).toBe(405);
  });

  it("lets a storage fault surface", async () => {
    const { authorizeUrl } = await startSignIn(fetch);
    const OAUTH_KV = brokenBinding(test.kv, "get", "KV is down");
    const broken = workerFetch(testEnv(test, { OAUTH_KV }));
    await expect(broken(authorizeUrl)).rejects.toThrow("KV is down");
  });
});
