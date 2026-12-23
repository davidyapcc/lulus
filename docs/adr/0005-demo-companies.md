# A demo is a real company that ends after a day

Status: accepted, 2026-12-23.

Someone who hears about Lulus should be able to try both sides of it, and their own agent, without an account. That must not add a way around the approval boundary (ADR 0001).

## Decisions

- **Each visitor gets a company of their own:** two employees and a manager, all made up, with a draft to submit and a request to decide. It is an ordinary company with an end time, so every rule runs exactly as it does elsewhere. There is no demo mode in the request service.
- **Playing both sides means switching person, not merging them.** The visitor's session is moved from one employee to another in the same demo. Aina still can't approve her own leave, and the audit log names who did what.
- **Only a session in a demo can switch**, and only to someone in that demo. One database statement checks both.
- **An agent connects without GitHub if the browser that allows it is in a demo.** The consent page says who it will connect as. The token holds that employee's ID instead of a GitHub ID, and has the same one scope, `leave:draft`.
- **A demo ends 24 hours after it starts.** Sessions and tokens check the time on every call, so they stop at once. A job deletes the data within the next hour, including its audit log.
- **When a demo has ended, its agent's refresh token is refused** as `invalid_grant`, so the MCP client asks its person to sign in again instead of failing on every call.
- **Three limits:** starting a demo is limited per IP address, changes are limited per person, and at most 300 demos run at once. Each demo costs database writes, and Cloudflare's free plan has a daily allowance. When it's full, a new visitor is refused. Nobody's running demo is ended early.
- **The GitHub app is optional.** Without it the server offers only demos.

## Consequences

- The audit log is append-only while a company exists, and goes when a demo's company goes.
- What a visitor types is stored for up to 25 hours. The page says the company is made up and when it's deleted.
- One person with many IP addresses could fill all 300 places. Then the demo is closed for up to a day, and nothing else is affected.
