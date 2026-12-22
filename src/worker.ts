import OAuthProvider, { type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { D1Database, ExecutionContext, KVNamespace } from "@cloudflare/workers-types";
import { employeeForGithub } from "./core/accounts.ts";
import { MCP_PATH, serveMcp, type VerifiedToken } from "./http/mcp-route.ts";
import { type RateLimiter, tooManyRequests } from "./http/rate-limit.ts";
import { SCOPE } from "./http/scope.ts";
import { AUTHORIZE_PATH, signInPages } from "./http/sign-in.ts";

/** Bindings from wrangler.jsonc, and the Worker's secrets. */
export interface Env {
  readonly DB: D1Database;
  /** OAuth clients, grants and tokens. The library stores tokens hashed. */
  readonly OAUTH_KV: KVNamespace;
  /** Per signed-in person. */
  readonly MCP_LIMITER: RateLimiter;
  /** Per IP address. */
  readonly SIGN_IN_LIMITER: RateLimiter;
  readonly GITHUB_CLIENT_ID?: string;
  readonly GITHUB_CLIENT_SECRET?: string;
}

const REGISTER_PATH = "/oauth/register";

/** Requests that store something before anyone has signed in. */
const ANONYMOUS_WRITES: ReadonlySet<string> = new Set([
  `GET ${AUTHORIZE_PATH}`,
  `POST ${REGISTER_PATH}`,
]);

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
        serveMcp(request, ctx as VerifiedToken, { db: env.DB, rateLimiter: env.MCP_LIMITER }),
    },
    defaultHandler: {
      async fetch(request: Request, env: Env) {
        // The library adds its helpers to the bindings it passes on.
        const { OAUTH_PROVIDER: oauth } = env as Env & { OAUTH_PROVIDER: OAuthHelpers };
        const page = await signInPages(request, {
          oauth,
          githubClientId: env.GITHUB_CLIENT_ID,
          githubClientSecret: env.GITHUB_CLIENT_SECRET,
          isEmployee: async (githubId) => (await employeeForGithub(env.DB, githubId)) !== null,
        });
        return page ?? Response.json({ error: "Not found." }, { status: 404 });
      },
    },
    authorizeEndpoint: AUTHORIZE_PATH,
    tokenEndpoint: "/oauth/token",
    clientRegistrationEndpoint: REGISTER_PATH,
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

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { origin, pathname } = new URL(request.url);
    if (ANONYMOUS_WRITES.has(`${request.method} ${pathname}`)) {
      const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
      const { success } = await env.SIGN_IN_LIMITER.limit({ key: ip });
      if (!success) return tooManyRequests();
    }
    return providerFor(origin).fetch(request, env, ctx);
  },
};
