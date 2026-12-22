// Asks GitHub who someone is. Both sign-ins use this: an agent's (agent-sign-in.ts) and a person's
// (browser-sign-in.ts).
import { sha256 } from "./crypto.ts";

const GITHUB_AUTHORIZE = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN = "https://github.com/login/oauth/access_token";
const GITHUB_USER = "https://api.github.com/user";

/** A GitHub OAuth App. */
export interface GithubApp {
  readonly clientId: string;
  readonly clientSecret: string;
}

/** Where to send a person to sign in. It asks for no scopes, so GitHub shares only public details. */
export async function githubSignInUrl(
  app: GithubApp,
  callbackUrl: string,
  state: string,
  verifier: string,
): Promise<string> {
  const url = new URL(GITHUB_AUTHORIZE);
  url.searchParams.set("client_id", app.clientId);
  url.searchParams.set("redirect_uri", callbackUrl);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", await sha256(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("allow_signup", "false");
  return url.toString();
}

/** Exchanges GitHub's code for the account's ID. The GitHub token is used once and dropped. */
export async function fetchGithubId(
  app: GithubApp,
  callbackUrl: string,
  code: string,
  verifier: string,
): Promise<number> {
  const tokenResponse = await fetch(GITHUB_TOKEN, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code,
      redirect_uri: callbackUrl,
      code_verifier: verifier,
    }),
  });
  // GitHub answers 200 with an "error" field when it refuses a code.
  const token = (await tokenResponse.json()) as { access_token?: unknown; error?: unknown };
  if (typeof token.access_token !== "string") {
    throw new Error(`GitHub gave no token: ${tokenResponse.status} ${token.error}`);
  }
  const userResponse = await fetch(GITHUB_USER, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token.access_token}`,
      // GitHub refuses API requests without one.
      "user-agent": "lulus",
    },
  });
  const user = (await userResponse.json()) as { id?: unknown };
  if (typeof user.id !== "number") {
    throw new Error(`GitHub gave no user: ${userResponse.status}`);
  }
  return user.id;
}
