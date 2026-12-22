# An MCP token stands for one employee and can only draft

Status: accepted, 2026-12-22.

The approval boundary (ADR 0001) depends on knowing who is behind an MCP call, and that they came through an agent. Neither can come from the agent itself.

## Decisions

- **Lulus is its own OAuth server for MCP clients**, using `@cloudflare/workers-oauth-provider`. It issues the tokens for `/mcp`, and a token from anywhere else is refused.
- **People sign in with GitHub.** Lulus asks GitHub for no scopes, reads the account's numeric ID, and drops the GitHub token.
- **An employee is linked to a GitHub ID, not a login.** Logins can be renamed and then taken by someone else.
- **An account that isn't linked gets no token.** Sign-in ends with an error the MCP client can show.
- **The employee is looked up on every call.** A token holds only the GitHub ID, so unlinking an account stops its tokens at once instead of when they expire.
- **There is one scope, `leave:draft`.** Whatever a client asks for, that is what it's granted. No scope exists for submitting or deciding.
- **Every client needs consent before GitHub.** GitHub knows only Lulus, so it would sign a person in to any MCP client without asking again. The consent page names the client and where access will be sent, and says that it can't submit or approve.
- **A tool refuses arguments it doesn't know.** An agent that sends `status` or `employeeId` gets an error, not a draft that quietly ignored it.
- **Two rate limits:** per person on `/mcp`, and per IP address on the two requests that write to storage before anyone has signed in. The first counts requests, so a request that carries a batch of tool calls gets only its first one answered.
- **Plain `http` is sent to `https`,** except on the machine itself, where `wrangler dev` runs.

## Consequences

- One GitHub account signs in as one employee. The demo will need another way to let a visitor try both sides.
- Someone has to link accounts. For now that is a script for local development only.
- The tests run the whole Worker in Node, with real local D1 and KV and a fake GitHub, because Cloudflare's Vitest integration doesn't support Vitest 5 yet. `pnpm build` checks that the Worker bundles.
