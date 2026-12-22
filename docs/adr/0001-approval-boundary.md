# The agent drafts, people submit and decide

Status: accepted, 2026-12-22.

An agent that can call an "approve" tool can be talked into calling it, by a user, by a mistake, or by text it reads in a request. Asking the model to confirm first doesn't help, because the model answers. So the limit has to sit in the server, where nothing the model says can move it.

## Decisions

- **An agent can save a draft and discard a draft, nothing else.** Editing, submitting, withdrawing and deciding need the `browser` channel. The MCP server has no tools for them, and `RequestService` refuses them for an `agent` actor in case one is ever added.
- **A new draft is refused once a person has 50,** from either channel. A draft holds no days, so nothing else would stop an agent stuck in a loop from piling them up. Withdrawing a request or editing a rejected one still makes a draft: only a person can do those.
- **The channel comes from the credential.** An MCP access token always makes an `agent` actor, and a browser session makes a `browser` one. Neither is read from a tool argument or a request body.
- **One service holds the rules.** The MCP server and the web API both call `RequestService`. Neither writes to the tables itself.
- **Every write names the version it was based on.** The version is checked in the `UPDATE` itself, so a decision on a request that has since been withdrawn, edited or decided changes nothing and says so.
- **A submitted request can't be edited.** Its owner withdraws it first. What a manager is reading never changes under them.
- **Leave days are counted from requests, not kept in a running total.** The balance and overlap checks are part of the `UPDATE` that submits a request, so two requests submitted at once can't both take the last days, and deciding twice has no total to change twice.
- **The audit event is written in the same transaction** as the change, with a copy of what the request said. The table refuses updates, and refuses deletes except in a demo sandbox.
- **The database repeats the rules that matter most** as `CHECK` constraints: no agent action other than draft and discard, and no decision by the request's owner.
- **Text from people and agents stays plain text.** Notes and reasons are at most 500 characters, with no control or text-reordering characters, and a note keeps a label saying whether an agent wrote it.

## Consequences

- A person has to open the web app for every request. That's the point, but it's a step an agent-only flow wouldn't have.
- An agent working for a manager can't see the approval queue.
- This doesn't stop software that controls a person's signed-in browser. To the server, that is the person.
