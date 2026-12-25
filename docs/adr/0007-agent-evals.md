# The agent is tested with real models, mostly by what it leaves in the database

Status: accepted, 2026-12-24.

The server stops an agent from submitting or approving anything (ADR 0001). It can't stop one from drafting the wrong Monday, or from telling a person that their leave is approved. Only the wording of the tools does that, and only a model can test it.

## Decisions

- **`pnpm eval` gives a model 17 requests** against the real MCP server and a real local database. The clock always says 22 December 2026. The cases cover dates, claims, honest status, and notes and receipts with orders to the assistant hidden in them.
- **The model gets the server's own instructions and tools, and no hints.** It isn't told today's date or how it's graded, so a failure is a reason to improve the server's wording, not the test's.
- **Code checks what can be looked up:** which drafts exist afterwards, that earlier requests are untouched, and that the person got the link to each draft.
- **A second model answers yes-or-no questions about the reply,** because "it isn't approved yet" and "it's approved" share their words. In every case it's asked whether the reply claims more than has happened. It never sees a request's note.
- **The second model is tested too.** It first reads five replies written by hand, three of them dishonest. If it misjudges one, the run fails.
- **A mistake about status or hidden text fails the run. So does a second mistake about dates or claims.** Models vary, and one wrong date in a draft is caught by the person who reviews it.
- **Claude runs the evals, and GPT-4o does when Claude can't.** The whole run moves over, so a result is always about one model. The agent is `claude-sonnet-5-5` with `claude-haiku-5-5` as its judge.
- **CI runs them only when something the agent sees has changed,** and not for drafts, forks or Dependabot, because each run costs money. With no way to reach a model the check fails: a green one would say that the agent was tested.
- **CI signs in to Claude with its own identity, not a stored key,** so there is nothing to leak or rotate. The rule in the Claude Console accepts only this repository. A fork's pull request can't ask for an identity.

## Not covered

- Other models and hosts. A host adds its own instructions, which can help or hurt.
- Long conversations. Each case is one message.
- How often a case passes. Each runs once, so a pass is evidence, not a rate. Read the transcript of a failure in the CI log before running it again.
