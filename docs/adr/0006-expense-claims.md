# An expense claim is a second kind of request

Status: accepted, 2026-12-24.

Claims show that the approval boundary (ADR 0001) isn't tied to leave. They need the same queue, history and rules, with different contents and a different policy.

## Decisions

- **Both kinds share one table and one set of transitions.** `requests` holds the status, version and note, and the audit log covers both. Only the contents differ, in `leave_details` or `claim_details`. Submitting, withdrawing, deciding and discarding are the same code for either.
- **A request never changes kind.** Discard it and make the other one.
- **One claim is one expense:** a category, the day the money was spent, an amount and what it was for. There is no receipt, so the last of these is required.
- **Amounts are stored as whole sen.** They arrive as ringgit and are read digit by digit, so nothing is rounded. An amount with a fraction of a sen is refused, not rounded.
- **An agent gives the amount as a number of ringgit**, in an argument named `amountRinggit`, so that 4590 can't be meant as sen. It is told to ask the person, not to convert, when they paid in another currency.
- **A claim is for at most RM 10,000 and for money spent in the last 90 days**, by Malaysia's date. Both are checked again on submission. The figures are made up for the demo company. They aren't a legal rule.
- **A manager is warned about a possible duplicate** (added 2026-12-25): another claim in the company for the same amount on the same day that is waiting or approved. It's a warning and not a refusal, because two equal amounts on one day can both be real. A colleague's claim counts, because two people can claim one bill. Category and note don't, because someone who claims twice may well describe it differently.
- **Only a manager who can decide the claim gets that warning.** It would tell anyone else, or their agent, what a colleague claimed. Drafts are never part of it.
- **The scope is now `requests:draft`,** because one named after leave shouldn't let an agent draft claims. An agent connected before this has to ask its person again.

## Not covered

- Receipts, and paying an approved claim.
- Spotting the same expense claimed with another date or amount.
- More time after a late rejection. A claim made in time but rejected after day 90 can't be corrected and submitted again.
- Other currencies, tax, mileage rates, and limits per category or per manager.
