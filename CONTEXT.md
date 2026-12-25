# Lulus

Lets people prepare leave and expense requests with an AI agent, and keeps submitting and deciding in human hands.

**Request**:
One ask for leave or one expense claim, from draft to decision.
_Avoid_: application, ticket, form

**Claim**:
A request to be paid back for one work expense, in ringgit.
_Avoid_: reimbursement, expense report (which would hold several)

**Possible duplicate**:
Another claim in the company for the same amount on the same day that is waiting for a decision or approved. The manager is warned and decides whether it's the same expense.
_Avoid_: duplicate (nobody has checked yet), fraud

**Draft**:
A request only its owner can see, along with what it said before it was submitted. It holds no leave days.

**Submit**:
Send a draft to the managers. Leave holds its days from then on.
_Avoid_: apply, send, file

**Decide**:
Approve or reject a submitted request. Always done by a manager other than the owner.
_Avoid_: review (looking at a request without deciding it), process

**Withdraw**:
Take a submitted request back to draft before it's decided.
_Avoid_: cancel, recall

**Discard**:
Drop a draft or a rejected request for good. Its history is kept.
_Avoid_: delete

**Channel**:
How a change arrived: `agent` (an MCP access token) or `browser` (a person signed in to the web app).
_Avoid_: source, client, origin

**Actor**:
The employee a change is made as, together with the channel. Built from verified credentials only.
_Avoid_: user

**Version**:
A number that goes up by one with every change to a request. Every write names the version it was based on.
_Avoid_: revision

**Working day**:
A day that isn't a weekend or a public holiday in the state where the person works. Leave is counted in these.
_Avoid_: business day, weekday (a public holiday can be one)

**Replacement**:
The working day given back for a public holiday that falls on a rest day or on another holiday. It is a public holiday too.
_Avoid_: substitute, day in lieu, observed holiday

**Held days**:
Working days in submitted leave, set aside until a manager decides.
_Avoid_: pending balance, reserved

**Session**:
One person signed in to the web app in one browser. It is what makes an actor's channel `browser`.
_Avoid_: login, token (an agent has a token)

**Demo**:
A made-up company private to one visitor, who can act as anyone in it. It ends after a day and is then deleted.
_Avoid_: sandbox, trial, guest account
