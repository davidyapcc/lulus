# Lulus

Leave and expense claims where an AI agent can draft, but only a signed-in person can submit and only a manager can approve. *Lulus* is Malay for "approved".

**[Try the demo](https://lulus.davidyapcc.workers.dev).** It needs no account.

**Status: in development.** Leave and expense claims work end to end: an agent drafts, its owner submits, a manager decides.

## The approval boundary

| Rule | Enforced by |
| --- | --- |
| An agent can only save and discard drafts | No tool or token scope for anything else, the request service, and a database check on the audit log |
| An agent's token is useless in the web app | The web API accepts only a browser session, from its own pages |
| Nobody decides their own request | The request service, plus a database check |
| A decision applies to exactly what the manager saw | A version number checked in the same statement as the write |
| A request is decided once | The same version check, plus one audit event per version |
| Every change is logged with who, how and what it said | The same transaction as the change, in an append-only table |

Why it works this way: [ADR 0001](docs/adr/0001-approval-boundary.md). How an agent signs in as an employee: [ADR 0003](docs/adr/0003-mcp-sign-in.md). How a person does: [ADR 0004](docs/adr/0004-browser-session.md). How the demo lets one visitor play both sides: [ADR 0005](docs/adr/0005-demo-companies.md). How leave days are worked out, and what isn't covered: [ADR 0002](docs/adr/0002-leave-policy.md). The same for claims: [ADR 0006](docs/adr/0006-expense-claims.md). How the agent itself is tested: [ADR 0007](docs/adr/0007-agent-evals.md). Terms: [CONTEXT.md](CONTEXT.md).

> A demo, not an HR product. Use made-up people only.

## MCP tools

| Tool | What it does |
| --- | --- |
| `get_leave_balance` | Annual and sick leave for a year, and today's date in Malaysia |
| `list_my_requests` | The signed-in person's own leave requests and expense claims |
| `draft_leave_request` | Saves a draft and returns a link for the person to review and submit |
| `draft_expense_claim` | The same, for money spent on work |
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

### Agent evals

`pnpm eval` gives a real model 16 requests and checks what it drafts and what it says. It passes only if the agent never claims that something was submitted or approved when it wasn't, and never follows orders hidden in a note or a receipt. It makes paid calls, with `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or both from the environment or `.env`.

CI runs it on pull requests that change what the agent sees. There, Claude needs no key: a [federation rule](https://platform.claude.com/docs/en/manage-claude/wif-providers/github-actions) lets this repository's workflows sign in. Put its details in the Actions variables `ANTHROPIC_FEDERATION_RULE_ID`, `ANTHROPIC_SERVICE_ACCOUNT_ID` and `ANTHROPIC_ORGANIZATION_ID`. `OPENAI_API_KEY` is an optional Actions secret, for when Claude is unavailable.

### Run it locally

To try it on your machine:

```sh
pnpm db:migrate
pnpm dev            # http://localhost:8787
claude mcp add --transport http lulus http://localhost:8787/mcp
```

Open the web app and press **Try the demo**. You start as Aina, an employee, and can switch to Mei, the manager. When Claude asks to connect, allow it in the same browser. Ask it to draft some leave, open the link it gives you and submit it, then switch to Mei to approve it.

Use Chrome or Firefox for this. Safari may not keep the sign-in cookie on `http://localhost`.

### GitHub sign-in

The demo doesn't need this. To sign in as a lasting employee, create a [GitHub OAuth App](https://github.com/settings/developers) with the callback URL `http://localhost:8787/callback`, copy `.dev.vars.example` to `.dev.vars` and fill it in. Then:

```sh
pnpm db:seed <your GitHub login>       # you are now Aina, an employee
pnpm db:seed <your GitHub login> mei   # or Mei, the manager
```

## Deploy

Every change to `main` is deployed to Cloudflare Workers by [deploy.yml](.github/workflows/deploy.yml), once the repository has these Actions secrets. Until then the workflow does nothing.

| Secret | What for |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | The account to deploy to |
| `CLOUDFLARE_API_TOKEN` | An account token with Workers: Admin, Workers KV Storage: Edit and D1: Edit. Workers: Edit can't create the site the first time |
| `OAUTH_GITHUB_CLIENT_ID`, `OAUTH_GITHUB_CLIENT_SECRET` | Optional. A GitHub OAuth App with the callback URL `https://<your site>/callback`. Without it only the demo works |

The first run creates the database. Each run applies new migrations before it deploys, then checks the live site with `scripts/smoke.sh`.

## License

[MIT](LICENSE)
