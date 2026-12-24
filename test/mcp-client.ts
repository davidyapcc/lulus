// Drives the whole Worker the way an MCP client and a person's browser do. Only GitHub is fake.
import type { ExecutionContext } from "@cloudflare/workers-types";
import {
  Client,
  type OAuthClientProvider,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { vi } from "vitest";
import worker, { type Env } from "../src/worker.ts";
import type { TestDb } from "./support.ts";

export const ORIGIN = "https://lulus.example";
const CLIENT_CALLBACK = "http://localhost:9999/callback";

export type WorkerFetch = (url: string | URL, init?: RequestInit) => Promise<Response>;

export function testEnv({ db, kv }: TestDb, overrides: Partial<Env> = {}): Env {
  const allowAll = { limit: async () => ({ success: true }) };
  return {
    DB: db,
    OAUTH_KV: kv,
    ASSETS: { fetch: async () => new Response("the web app") },
    PERSON_LIMITER: allowAll,
    SIGN_IN_LIMITER: allowAll,
    GITHUB_CLIENT_ID: "github-app",
    GITHUB_CLIENT_SECRET: "github-secret",
    ...overrides,
  };
}

/** A binding with one method that always fails. */
export function brokenBinding<T extends object>(binding: T, method: keyof T, message: string): T {
  return new Proxy(binding, {
    get: (target, key) =>
      key === method ? () => Promise.reject(new Error(message)) : Reflect.get(target, key),
  });
}

export function workerFetch(env: Env): WorkerFetch {
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} };
  return (url, init) =>
    worker.fetch(new Request(url, init), env, ctx as unknown as ExecutionContext);
}

/** Replaces GitHub's API. Returns the requests it was sent. */
export function fakeGithub(user: unknown, token: unknown = { access_token: "gho_test" }) {
  const requests: Request[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request);
    return Response.json(request.url === "https://api.github.com/user" ? user : token);
  });
  return requests;
}

/** A person's browser: keeps cookies, and doesn't follow redirects, so a test can look at each. */
export class Browser {
  readonly #fetch: WorkerFetch;
  readonly #cookies: Map<string, string>;

  /** Pass another browser to start with a copy of its cookies. */
  constructor(fetch: WorkerFetch, copyOf?: Browser) {
    this.#fetch = fetch;
    this.#cookies = new Map(copyOf ? copyOf.#cookies : []);
  }

  async open(url: string | URL, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("cookie", [...this.#cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    const response = await this.#fetch(url, { ...init, headers });
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie) as unknown as [
        string,
        string,
        string,
      ];
      this.#cookies.set(name, value);
    }
    return response;
  }

  /** Presses Allow or Deny on a consent page. */
  async answer(consentPage: Response, decision: "approve" | "deny"): Promise<Response> {
    const hidden = (await consentPage.text()).matchAll(/type="hidden" name="(.+?)" value="(.*?)"/g);
    const body = new URLSearchParams({ decision });
    for (const [, name = "", value = ""] of hidden) body.append(name, value);
    return this.open(`${ORIGIN}/authorize`, { method: "POST", body });
  }

  /** Goes through consent and GitHub, and returns the redirect back to the MCP client. */
  async signIn(authorizeUrl: URL): Promise<URL> {
    const toGithub = await this.answer(await this.open(authorizeUrl), "approve");
    const state = locationOf(toGithub).searchParams.get("state") ?? "";
    return locationOf(await this.open(`${ORIGIN}/callback?code=github-code&state=${state}`));
  }
}

export function locationOf(response: Response): URL {
  return new URL(response.headers.get("location") ?? "");
}

/** What an MCP client remembers about its sign-in. */
export class ClientSignIn implements OAuthClientProvider {
  readonly redirectUrl = CLIENT_CALLBACK;
  readonly clientMetadata;
  authorizeUrl: URL | undefined;
  savedTokens: StoredOAuthTokens | undefined;
  #client: StoredOAuthClientInformation | undefined;
  #verifier = "";

  constructor(clientName = "Test client") {
    this.clientMetadata = {
      client_name: clientName,
      redirect_uris: [CLIENT_CALLBACK],
      token_endpoint_auth_method: "none",
    };
  }
  clientInformation() {
    return this.#client;
  }
  saveClientInformation(client: StoredOAuthClientInformation) {
    this.#client = client;
  }
  tokens() {
    return this.savedTokens;
  }
  saveTokens(tokens: StoredOAuthTokens) {
    this.savedTokens = tokens;
  }
  redirectToAuthorization(url: URL) {
    this.authorizeUrl = url;
  }
  saveCodeVerifier(verifier: string) {
    this.#verifier = verifier;
  }
  codeVerifier() {
    return this.#verifier;
  }
}

function transportFor(fetch: WorkerFetch, authProvider: ClientSignIn) {
  return new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), { fetch, authProvider });
}

/** Connects without a token, which makes the client register and ask the person to sign in. */
export async function startSignIn(fetch: WorkerFetch, clientName?: string) {
  const signIn = new ClientSignIn(clientName);
  const transport = transportFor(fetch, signIn);
  const refusal = await new Client({ name: "test", version: "1" }).connect(transport).then(
    () => undefined,
    (error: Error) => error,
  );
  if (!signIn.authorizeUrl)
    throw new Error("The client was not asked to sign in", { cause: refusal });
  return { signIn, transport, authorizeUrl: signIn.authorizeUrl };
}

/** An MCP client connected as whoever owns this GitHub account. */
export function connectAs(fetch: WorkerFetch, githubId: number) {
  fakeGithub({ id: githubId });
  return connect(fetch, (url) => new Browser(fetch).signIn(url));
}

/** An MCP client allowed by someone whose browser is already in a demo. */
export function connectWith(fetch: WorkerFetch, browser: Browser) {
  return connect(fetch, async (url) =>
    locationOf(await browser.answer(await browser.open(url), "approve")),
  );
}

async function connect(fetch: WorkerFetch, allow: (authorizeUrl: URL) => Promise<URL>) {
  const { signIn, transport, authorizeUrl } = await startSignIn(fetch);
  const back = await allow(authorizeUrl);
  await transport.finishAuth(back.searchParams);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(transportFor(fetch, signIn));
  return { client, signIn, accessToken: signIn.savedTokens?.access_token ?? "" };
}
