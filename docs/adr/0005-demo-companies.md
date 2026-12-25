# A demo is a real company that ends after a day

Status: accepted, 2026-12-23.

Someone who hears about Lulus should be able to try both sides of it, and their own agent, without an account. That must not add a way around the approval boundary (ADR 0001).

## Decisions

- **Each visitor gets a company of their own:** two employees and a manager, all made up, with a draft to submit, and requests to decide that include a possible duplicate. It is an ordinary company with an end time, so every rule runs exactly as it does elsewhere. There is no demo mode in the request service.
- **Playing both sides means switching person, not merging them.** The visitor's session is moved from one employee to another in the same demo. Aina still can't approve her own leave, and the audit log names who did what.
- **Only a session in a demo can switch**, and only to someone in that demo. One database statement checks both.
- **An agent connects without GitHub if the browser that allows it is in a demo.** The consent page says who it will connect as, and Allow is refused if the browser has changed person since. The token holds that employee's ID instead of a GitHub ID, and has the same one scope, `requests:draft`.
- **A demo ends 24 hours after it starts.** Sessions and tokens check the time on every call, so they stop at once. A job deletes the data within the next hour, including its audit log.
- **When a demo has ended, its agent's refresh token is refused** as `invalid_grant`, so the MCP client asks its person to sign in again instead of failing on every call.
- **Two exact limits on demos:** at most 300 run at once, and at most 20 of them from one IP address. One database statement counts and adds, so demos that start at the same moment can't pass a limit. For IPv6 the first half of the address counts, because one person usually has the whole second half. Each demo costs database writes, and Cloudflare's free plan has a daily allowance. At a limit, a new visitor is refused. Nobody's running demo is ended early.
- **Two approximate limits on speed:** starting a demo is limited per IP address, and changes are limited per person. They use Cloudflare's rate limits, which a script can pass by opening a new connection for each request, so they only slow someone down.
- **The GitHub app is optional.** Without it the server offers only demos.

## Consequences

- The audit log is append-only while a company exists, and goes when a demo's company goes.
- What a visitor types, and the IP address they started from, is stored for up to 25 hours. Cloudflare's database backups keep it for 7 more days on the free plan. The page says the company is made up and when it's deleted.
- People who share an IP address, such as a class or an office, share its 20 places.
- One address can't fill all 300 places, but someone with 15 addresses or IPv6 networks can, and one internet connection can come with many IPv6 networks. Then the demo is closed for up to a day.
- A script that keeps editing in about 20 demos can use up the free plan's daily database writes within minutes. Then all of Lulus stops until 00:00 UTC, not only the demo. We accept that for a showcase with made-up people. Real staff would need the paid plan, which has no daily cut-off.
