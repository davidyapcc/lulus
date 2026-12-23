# Submitting and deciding need a browser session

Status: accepted, 2026-12-23.

ADR 0001 says only the `browser` channel can submit and decide. This is what earns that channel.

## Decisions

- **The web API accepts one credential: a session cookie.** It ignores the `Authorization` header, so an agent's access token gets a 401.
- **A person signs in with GitHub again, separately from any agent.** The two sign-ins share the GitHub app and nothing else. Allowing an MCP client never starts a browser session.
- **Sessions are rows in D1, not signed cookies**, so signing out ends a session even for a copied cookie, and unlinking an account ends all of its sessions. Only a hash of the cookie's token is stored.
- **A session lasts 12 hours** and isn't extended.
- **The sign-in callback is rate limited per IP address**, like the agent sign-in's first step. Its cookie and state both come from the browser, so without a limit a script could make Lulus call GitHub as often as it liked.
- **The cookie is `HttpOnly`, `Secure` and `SameSite=Lax`.** Lax, not Strict, so that a review link opened from a chat finds the person signed in.
- **A change must also come from Lulus's own pages.** The API checks the `Origin` header on everything except `GET`, so another site can't make a signed-in manager's browser approve something.
- **The page sends the version that is on screen.** It doesn't refresh a request by itself while someone is reading it. If the request has moved on, the server refuses and the page offers to load the latest version.
- **Text from people and agents is rendered as plain text**, a note an agent wrote is labelled wherever it's shown, and the content security policy allows no scripts but the app's own.

## Consequences

- Every page load reads the session from the database.
- Software that controls a signed-in browser is still the person, as ADR 0001 says. An agent with a browser of its own and the person's cookies could approve.
- One GitHub account is one person, so trying both sides with GitHub means switching the link (`pnpm db:seed <login> mei`). In a demo, a visitor can switch person (ADR 0005).
