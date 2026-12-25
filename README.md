# Lulus

**An AI agent drafts your leave and expense claims. Only people can submit and approve them, and the server makes sure of it.**

**[Try the live demo](https://lulus.davidyapcc.workers.dev)**, no account needed. *Lulus* is Malay for "approved".

<a href="https://lulus.davidyapcc.workers.dev"><img src="docs/images/demo.gif" width="720" alt="A 25-second demo. Claude saves a leave draft and says that nobody has been asked to approve it yet. Aina opens the draft and submits it. Mei, the manager, approves it. The history lists all three steps, and marks the first as done through an agent."></a>

<sub>The screens are the real app, running locally. The chat is a re-creation with the agent's own words from [a test run](docs/development.md#the-reply-in-the-clip), shortened.</sub>

## Why

An agent that can call an "approve" tool can be talked into calling it, by a mistake or by text hidden in a receipt. Asking it to confirm first doesn't help, because the agent answers. So here the limit is in the server: an agent's sign-in can save and discard drafts, and nothing else.

## What's in it

| Part | What it does |
| --- | --- |
| **AI agent** | An [MCP](https://modelcontextprotocol.io) server with 5 tools that Claude or another client signs in to with OAuth. In CI, a real model gets 17 requests, and is checked on dates, on honesty about status, and on ignoring hidden instructions |
| **Backend** | One set of rules for agents and people, on Cloudflare Workers and D1. Leave days follow the Employment Act and each state's public holidays. Changes that arrive at the same moment can't both win, and every change is in an append-only log |
| **Web app** | React: write, submit and withdraw requests, a manager's approval queue with a warning when an expense may have been claimed twice, and a private made-up company for each demo visitor |
| **Quality** | TypeScript throughout. CI requires 100% test coverage of the server code, runs browser tests from draft to approval, and every merge deploys |

How it fits together: **[Architecture](docs/architecture.md)**.

## The approval boundary

| Rule | Enforced by |
| --- | --- |
| An agent can only save and discard drafts | No tool or token scope for anything else, the request service, and a database check on the audit log |
| An agent's token is useless in the web app | The web API accepts only a browser session, from its own pages |
| Nobody decides their own request | The request service, plus a database check |
| A decision applies to exactly what the manager saw | A version number checked in the same statement as the write |
| A request is decided once | The same version check, plus one audit event per version |
| Every change is logged with who, how and what it said | The same transaction as the change, in an append-only table |

The reasons are in [ADR 0001](docs/adr/0001-approval-boundary.md).

## MCP tools

| Tool | What it does |
| --- | --- |
| `get_leave_balance` | Annual and sick leave for a year, and today's date in Malaysia |
| `list_my_requests` | The signed-in person's own leave requests and expense claims |
| `draft_leave_request` | Saves a draft and returns a link for the person to review and submit |
| `draft_expense_claim` | The same, for money spent on work |
| `discard_draft` | Drops a draft |

There is no tool for submitting, editing, withdrawing, approving or rejecting.

To connect Claude Code, [start a demo](https://lulus.davidyapcc.workers.dev), then allow the connection in the same browser:

```sh
claude mcp add --transport http lulus https://lulus.davidyapcc.workers.dev/mcp
```

## Run it locally

Needs Node 24 or later and pnpm.

```sh
pnpm install
pnpm check   # lint, types and tests
pnpm db:migrate
pnpm dev     # http://localhost:8787
```

Browser tests, agent evals, GitHub sign-in and deploying: [Development](docs/development.md).

## Limits

This is a demo, not an HR product. Use made-up people only. There are no receipts or payments. [Architecture](docs/architecture.md#known-limits) has the rest.

## License

[MIT](LICENSE)
