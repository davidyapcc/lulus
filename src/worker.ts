import OAuthProvider, { OAuthError, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type {
  D1Database,
  ExecutionContext,
  KVNamespace,
  RateLimit,
} from "@cloudflare/workers-types";
import { findEmployee, type Identity } from "./core/accounts.ts";
import { deleteEndedDemos } from "./core/demo.ts";
import { AUTHORIZE_PATH, agentSignIn, CALLBACK_PATH } from "./http/agent-sign-in.ts";
import { API_PREFIX, api, DEMO_PATH } from "./http/api.ts";
import { BROWSER_CALLBACK_PATH, browserSignIn, LOGIN_PATH } from "./http/browser-sign-in.ts";
import type { GithubApp } from "./http/github.ts";
import { MCP_PATH, serveMcp, type VerifiedToken } from "./http/mcp-route.ts";
import { errorPage } from "./http/pages.ts";
import { tooManyRequests } from "./http/rate-limit.ts";
import { SCOPE } from "./http/scope.ts";
import { readSession } from "./http/sessions.ts";

/** Bindings from wrangler.jsonc, and the Worker's secrets. */
export interface Env {
  readonly DB: D1Database;
  /** The web app's built files. Any path that isn't a file gets its index.html. */
  readonly ASSETS: { fetch(request: Request): Promise<Response> };
  /** OAuth clients, grants and tokens. The library stores tokens hashed. */
  readonly OAUTH_KV: KVNamespace;
  /** Per signed-in person, counting their agent and their browser separately. */
  readonly PERSON_LIMITER: RateLimit;
  /** Per IP address. */
  readonly SIGN_IN_LIMITER: RateLimit;
  readonly GITHUB_CLIENT_ID?: string;
  readonly GITHUB_CLIENT_SECRET?: string;
}

const REGISTER_PATH = "/oauth/register";

/** Hosts where the OAuth library accepts plain http, so that `wrangler dev` works. */
const LOOPBACK_HOST_RE = /^(localhost|127(\.\d+){3}|\[::1\])$/;

/**
 * Requests that cost something before anyone has signed in: they store something, or call
 * GitHub with a cookie and state that a script can make up.
 */
const ANONYMOUS_COSTS: ReadonlySet<string> = new Set([
  `GET ${AUTHORIZE_PATH}`,
  `POST ${REGISTER_PATH}`,
  `GET ${BROWSER_CALLBACK_PATH}`,
  `POST ${DEMO_PATH}`,
]);

/** The pages where people and agents sign in. */
const SIGN_IN_PATHS: ReadonlySet<string> = new Set([
  AUTHORIZE_PATH,
  CALLBACK_PATH,
  LOGIN_PATH,
  BROWSER_CALLBACK_PATH,
]);

/** Paths for programs. An unknown one must be a 404: a web page there would confuse an MCP client. */
const MACHINE_PATH_RE = /^\/(oauth|\.well-known)\//;

/** One per origin, because tokens are issued for the address the Worker was reached at. */
const providers = new Map<string, OAuthProvider<Env>>();

function providerFor(origin: string): OAuthProvider<Env> {
  let provider = providers.get(origin);
  if (!provider) {
    provider = createProvider(origin);
    providers.set(origin, provider);
  }
  return provider;
}

function createProvider(origin: string): OAuthProvider<Env> {
  return new OAuthProvider<Env>({
    apiRoute: MCP_PATH,
    apiHandler: {
      fetch: (request: Request, env: Env, ctx: unknown) =>
        serveMcp(request, ctx as VerifiedToken, { db: env.DB, rateLimiter: env.PERSON_LIMITER }),
    },
    defaultHandler: {
      async fetch(request: Request, env: Env) {
        const { pathname } = new URL(request.url);
        if (SIGN_IN_PATHS.has(pathname)) return signIn(request, env);
        if (MACHINE_PATH_RE.test(pathname)) {
          return Response.json({ error: "Not found." }, { status: 404 });
        }
        return env.ASSETS.fetch(request);
      },
    },
    authorizeEndpoint: AUTHORIZE_PATH,
    tokenEndpoint: "/oauth/token",
    clientRegistrationEndpoint: REGISTER_PATH,
    // A client whose person is gone signs in again, instead of refreshing a token that can't work.
    async tokenExchangeCallback({ grantType, props, env }) {
      if (grantType !== "refresh_token") return;
      if (!(await findEmployee(env.DB, props as Identity, new Date()))) {
        throw new OAuthError("invalid_grant", { description: "This person is no longer here." });
      }
    },
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: [SCOPE],
    requiredScopes: [SCOPE],
    resourceMetadata: {
      resource: `${origin}${MCP_PATH}`,
      authorization_servers: [origin],
      resource_name: "Lulus",
    },
  });
}

async function signIn(request: Request, env: Env): Promise<Response> {
  const { DB: db, GITHUB_CLIENT_ID: clientId, GITHUB_CLIENT_SECRET: clientSecret } = env;
  const github: GithubApp | undefined =
    clientId && clientSecret ? { clientId, clientSecret } : undefined;
  // The library adds its helpers to the bindings it passes on.
  const { OAUTH_PROVIDER: oauth } = env as Env & { OAUTH_PROVIDER: OAuthHelpers };
  const now = new Date();
  const session = await readSession(db, request, now);
  const demo = session?.demoEndsAt ? session : undefined;
  const isEmployee = async (identity: Identity) => (await findEmployee(db, identity, now)) !== null;
  return (
    (await browserSignIn(request, { db, github })) ??
    (await agentSignIn(request, { oauth, github, demo, isEmployee })) ??
    errorPage("That isn't something this page does.", 405)
  );
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { protocol, host, hostname, origin, pathname, search } = new URL(request.url);
    // Anywhere else the OAuth library refuses plain http, and throws.
    if (protocol === "http:" && !LOOPBACK_HOST_RE.test(hostname)) {
      return Response.redirect(`https://${host}${pathname}${search}`, 308);
    }
    if (ANONYMOUS_COSTS.has(`${request.method} ${pathname}`)) {
      const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
      const { success } = await env.SIGN_IN_LIMITER.limit({ key: ip });
      if (!success) return tooManyRequests();
    }
    if (pathname.startsWith(API_PREFIX)) return api.fetch(request, env);
    return providerFor(origin).fetch(request, env, ctx);
  },
  /** Runs every hour (wrangler.jsonc). */
  async scheduled(_event: unknown, env: Env): Promise<void> {
    await deleteEndedDemos(env.DB, new Date());
  },
};
