import { insufficientScope, type OAuthResourceAuth } from "@cloudflare/workers-oauth-provider";
import type { D1Database } from "@cloudflare/workers-types";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { employeeForGithub } from "../core/accounts.ts";
import { RequestService } from "../core/requests.ts";
import { createServer } from "../mcp/server.ts";
import { type RateLimiter, tooManyRequests } from "./rate-limit.ts";
import { SCOPE } from "./scope.ts";
import type { TokenProps } from "./sign-in.ts";

export const MCP_PATH = "/mcp";

/** What the OAuth library verified about the token on this request. */
export interface VerifiedToken {
  readonly auth: OAuthResourceAuth;
  readonly props: TokenProps;
}

/** Serves one MCP request as the employee the token belongs to, always on the agent channel. */
export async function serveMcp(
  request: Request,
  { auth, props }: VerifiedToken,
  { db, rateLimiter }: { readonly db: D1Database; readonly rateLimiter: RateLimiter },
): Promise<Response> {
  // The library checks that a token is valid, not what it was approved for.
  if (!auth.scope.includes(SCOPE)) return insufficientScope(auth, [SCOPE]);
  const { success } = await rateLimiter.limit({ key: `github-${props.githubId}` });
  if (!success) return tooManyRequests();
  // Looked up every time, so unlinking an account stops its tokens at once.
  const employee = await employeeForGithub(db, props.githubId);
  if (!employee) {
    return Response.json(
      { error: "This GitHub account is not linked to an employee." },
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
