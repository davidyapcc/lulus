# Lulus

Leave and expense claims where an AI agent can draft, but only a signed-in person can submit and only a manager can approve. *Lulus* is Malay for "approved".

**Status: in development.** Leave works end to end on your own machine: an agent drafts, its owner submits, a manager decides. Expense claims are not built yet, and nothing is deployed.

## The approval boundary

| Rule | Enforced by |
| --- | --- |
| An agent can only save and discard drafts | No tool or token scope for anything else, the request service, and a database check on the audit log |
| An agent's token is useless in the web app | The web API accepts only a browser session, from its own pages |
| Nobody decides their own request | The request service, plus a database check |
| A decision applies to exactly what the manager saw | A version number checked in the same statement as the write |
| A request is decided once | The same version check, plus one audit event per version |
| Every change is logged with who, how and what it said | The same transaction as the change, in an append-only table |

Why it works this way: [ADR 0001](docs/adr/0001-approval-boundary.md). How an agent signs in as an employee: [ADR 0003](docs/adr/0003-mcp-sign-in.md). How a person does: [ADR 0004](docs/adr/0004-browser-session.md). How leave days are worked out, and what isn't covered: [ADR 0002](docs/adr/0002-leave-policy.md). Terms: [CONTEXT.md](CONTEXT.md).

> A demo, not an HR product. Use made-up people only.

## MCP tools

| Tool | What it does |
| --- | --- |
| `get_leave_balance` | Annual and sick leave for a year, and today's date in Malaysia |
| `list_my_requests` | The signed-in person's own requests |
| `draft_leave_request` | Saves a draft and returns a link for the person to review and submit |
| `discard_draft` | Drops a draft |

There is no tool for submitting, editing, withdrawing, approving or rejecting.

## Develop

Needs Node 24 or later and pnpm.

```sh
pnpm install
pnpm check          # lint, types and tests
pnpm test:coverage
pnpm exec playwright install chromium   # once
pnpm test:e2e       # draft to approved, in a real browser
```

Tests run against a real local Cloudflare D1 database, with the files in `migrations/` applied.

To try it on your machine, create a [GitHub OAuth App](https://github.com/settings/developers) with the callback URL `http://localhost:8787/callback`, copy `.dev.vars.example` to `.dev.vars` and fill it in. Then:

```sh
pnpm db:migrate
pnpm db:seed <your GitHub login>   # you are now Aina, an employee
pnpm dev                           # the web app is at http://localhost:8787
claude mcp add --transport http lulus http://localhost:8787/mcp
```

Ask Claude to draft some leave, open the link it gives you and submit it. Then run `pnpm db:seed <your GitHub login> mei` and sign in again to approve it as the manager.

Use Chrome or Firefox for this. Safari may not keep the sign-in cookie on `http://localhost`.

## License

[MIT](LICENSE)
