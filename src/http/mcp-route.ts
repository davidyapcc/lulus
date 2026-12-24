import { insufficientScope, type OAuthResourceAuth } from "@cloudflare/workers-oauth-provider";
import type { D1Database, RateLimit } from "@cloudflare/workers-types";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { findEmployee, type Identity } from "../core/accounts.ts";
import { RequestService } from "../core/requests.ts";
import { createServer } from "../mcp/server.ts";
import { tooManyRequests } from "./rate-limit.ts";
import { SCOPE } from "./scope.ts";

export const MCP_PATH = "/mcp";

/** What the OAuth library verified about the token on this request. */
export interface VerifiedToken {
  readonly auth: OAuthResourceAuth;
  readonly props: Identity;
}

/** Serves one MCP request as the employee the token belongs to, always on the agent channel. */
export async function serveMcp(
  request: Request,
  { auth, props }: VerifiedToken,
  { db, rateLimiter }: { readonly db: D1Database; readonly rateLimiter: RateLimit },
): Promise<Response> {
  // The library checks that a token is valid, not what it was approved for.
  if (!auth.scope.includes(SCOPE)) return insufficientScope(auth, [SCOPE]);
  const { success } = await rateLimiter.limit({ key: `agent:${auth.userId}` });
  if (!success) return tooManyRequests();
  // Looked up every time, so unlinking an account or ending a demo stops its tokens at once.
  const employee = await findEmployee(db, props, new Date());
  if (!employee) {
    return Response.json(
      { error: "This account is not linked to an employee, or its demo has ended. Sign in again." },
      { status: 403 },
    );
  }
  const now = () => new Date();
  const server = () =>
    createServer({
      service: new RequestService(db, now),
      actor: { ...employee, channel: "agent" },
      origin: new URL(request.url).origin,
      now,
    });
  return createMcpHandler(server).fetch(request);
}
