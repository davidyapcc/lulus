# Architecture

Lulus is one Cloudflare Worker with two ways in. An agent comes in through `/mcp` and a person through the web app. Both reach the same rules, but they arrive with different credentials, and the credential decides what is allowed.

```mermaid
flowchart LR
  agent["AI agent<br>Claude or another MCP client"]
  person["Person<br>in a browser"]
  subgraph worker["Cloudflare Worker"]
    mcp["/mcp<br>5 tools"]
    api["/api<br>web API"]
    service["RequestService<br>all the rules"]
  end
  db[("D1 database<br>requests and audit log")]
  agent -- "OAuth token: can only draft" --> mcp
  person -- "session cookie" --> api
  mcp -- "channel: agent" --> service
  api -- "channel: browser" --> service
  service -- "change and audit event together" --> db
```

An agent's token gets a 401 from the web API, and a session cookie does nothing at `/mcp`. Neither route writes to the request tables itself.

## The life of a request

```mermaid
stateDiagram-v2
  [*] --> Draft: agent or person
  Draft --> Submitted: owner
  Draft --> Draft: owner edits
  Submitted --> Draft: owner withdraws
  Submitted --> Approved: another manager
  Submitted --> Rejected: another manager
  Rejected --> Draft: owner edits
  Draft --> Discarded: owner or their agent
  Rejected --> Discarded: owner
  Approved --> [*]
  Discarded --> [*]
```

An agent can start this and discard a draft. Every other arrow needs a browser session. Leave and expense claims share all of it, and differ only in their contents and their policy.

## How a change is made safe

Take a manager pressing Approve:

1. The page sends the version number that is on the manager's screen.
2. `RequestService` checks that this is a browser session, that the person is a manager at that company, and that the request isn't their own.
3. One `UPDATE` changes the request only if it is still at that version. The audit event is written in the same transaction, with a copy of what the request said.
4. If the request changed first, even a moment earlier, nothing is written. The manager is told, and can load the latest version, unless the owner withdrew it. Then it's a private draft, which the manager can't see until it's submitted again.

Submitting works the same way. The leave balance and the check for overlapping dates are part of that `UPDATE`, so two requests submitted together can't both take the last days.

The most important rules are also database constraints: an agent's event can only be a draft or a discard, nobody decides their own request, and each version has one event. A bug in the service would hit those before it could break the boundary.

## Where things are

| Folder | What it holds |
| --- | --- |
| [`src/core`](../src/core) | The rules: requests, leave and claim policy, dates, public holidays, money, demo companies. It knows nothing about HTTP or MCP |
| [`src/mcp`](../src/mcp) | The tools, and the instructions the agent reads |
| [`src/http`](../src/http) | Sign-in for agents and people, sessions, the web API and rate limits |
| [`web`](../web) | The React app, served by the same Worker |
| [`migrations`](../migrations) | The database, with its constraints and triggers |
| [`test`](../test), [`e2e`](../e2e) | Tests against a real local D1 database, and in a real browser |
| [`evals`](../evals) | The agent tests with real models |

## Main choices

| Choice | Why | What it costs |
| --- | --- | --- |
| No tool to submit or approve, instead of a confirmation step ([ADR 0001](adr/0001-approval-boundary.md)) | The agent would be the one answering the confirmation | A person opens the web app for every request |
| Lulus issues its own agent tokens, with one scope ([ADR 0003](adr/0003-mcp-sign-in.md)) | A token can't be used for more than drafting, whatever a client asks for | An OAuth server to run, though a library does most of it |
| Sessions stored in the database, not signed cookies ([ADR 0004](adr/0004-browser-session.md)) | Signing out ends a session at once, even for a copied cookie | A database read on every request |
| A demo is an ordinary company that ends after a day ([ADR 0005](adr/0005-demo-companies.md)) | No rule needs an exception for the demo | Limits on how many can run at once |
| Leave and claims are one kind of record ([ADR 0006](adr/0006-expense-claims.md)) | The status changes are written and tested once | Contents live in a second table |
| Public holidays are a table in the code, not a call to a service ([ADR 0008](adr/0008-public-holidays.md)) | A list comes out once a year, and the count can't fail or change because of someone else's server | Someone has to add each year, and any extra holiday |
| Evals check the database first, and a judge model second ([ADR 0007](adr/0007-agent-evals.md)) | What was saved is a fact. Only the wording needs a judgement | Paid calls on pull requests that change what the agent sees |

## Known limits

- **Software that controls a person's signed-in browser is that person, to the server.** An agent with its own browser and someone's cookies could approve.
- **Public holidays are typed in by hand, once a year.** 2026 and 2027 are in. In any other year they count as leave days, and the app says so ([ADR 0008](adr/0008-public-holidays.md)).
- **Claims have no receipts or payments.** A manager is warned about another claim with the same amount and date, but not about one where either was changed ([ADR 0006](adr/0006-expense-claims.md)).
- **It runs on Cloudflare's free plan.** A script working hard enough could use up the day's database writes and stop the site until 00:00 UTC ([ADR 0005](adr/0005-demo-companies.md)).
- **Each eval case runs once,** so a pass is evidence, not a success rate ([ADR 0007](adr/0007-agent-evals.md)).

The words used here are defined in [CONTEXT.md](../CONTEXT.md).
