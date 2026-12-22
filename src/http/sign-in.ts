// The authorization server's own pages: consent at /authorize, then GitHub sign-in at /callback.
// @cloudflare/workers-oauth-provider answers everything else about OAuth. See
// docs/adr/0003-mcp-sign-in.md.
import {
  AuthorizationError,
  authorizationErrorRedirect,
  CimdFetchError,
  type ConsentDescription,
  type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import { SCOPE, SCOPE_DESCRIPTION } from "./scope.ts";

export const AUTHORIZE_PATH = "/authorize";
export const CALLBACK_PATH = "/callback";

const GITHUB_AUTHORIZE = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN = "https://github.com/login/oauth/access_token";
const GITHUB_USER = "https://api.github.com/user";

/** What an access token carries. The employee is looked up on every call, not stored here. */
export interface TokenProps {
  readonly githubId: number;
}

export interface SignInOptions {
  readonly oauth: OAuthHelpers;
  /** From a GitHub OAuth App. Without them, sign-in says it isn't set up. */
  readonly githubClientId: string | undefined;
  readonly githubClientSecret: string | undefined;
  readonly isEmployee: (githubId: number) => Promise<boolean>;
}

interface GithubApp {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly callbackUrl: string;
}

/** Serves the sign-in pages. Returns undefined for any other path. */
export async function signInPages(
  request: Request,
  options: SignInOptions,
): Promise<Response | undefined> {
  const { pathname, origin } = new URL(request.url);
  if (pathname !== AUTHORIZE_PATH && pathname !== CALLBACK_PATH) return undefined;
  const { githubClientId, githubClientSecret } = options;
  if (!githubClientId || !githubClientSecret) {
    return errorPage("Sign-in isn't set up on this server yet.", 503);
  }
  const app: GithubApp = {
    clientId: githubClientId,
    clientSecret: githubClientSecret,
    callbackUrl: `${origin}${CALLBACK_PATH}`,
  };
  try {
    switch (`${request.method} ${pathname}`) {
      case `GET ${AUTHORIZE_PATH}`:
        return await showConsent(request, options.oauth);
      case `POST ${AUTHORIZE_PATH}`:
        return await answerConsent(request, options.oauth, app);
      case `GET ${CALLBACK_PATH}`:
        return await finishSignIn(request, options, app);
      default:
        return errorPage("That isn't something this page does.", 405);
    }
  } catch (error) {
    if (error instanceof AuthorizationError) {
      // The library sets redirectTo only once it has checked the client and its redirect address.
      return error.redirectTo
        ? Response.redirect(error.redirectTo, 302)
        : errorPage(error.description, 400);
    }
    if (error instanceof CimdFetchError) return errorPage("This app could not be verified.", 400);
    throw error;
  }
}

async function showConsent(request: Request, oauth: OAuthHelpers): Promise<Response> {
  const authRequest = await oauth.parseAuthRequest(request);
  const details = await oauth.describeConsent(authRequest);
  const consent = await oauth.beginConsent(authRequest);
  return consentPage(details, consent.handle, consent.headers);
}

async function answerConsent(
  request: Request,
  oauth: OAuthHelpers,
  app: GithubApp,
): Promise<Response> {
  const form = await request.formData().catch(() => undefined);
  if (!form) return errorPage("The consent form was not sent as a form.", 400);
  const handle = String(form.get("handle"));
  if (form.get("decision") !== "approve") {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  // GitHub knows only this server, so each MCP client must be approved here before going there.
  // Whatever scopes it asked for, it gets the one the page described.
  const approved = await oauth.approveConsent(request, handle, { scope: [SCOPE] });
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const { state, headers } = await oauth.beginUpstream(approved.request, {
    data: { verifier },
    headers: approved.headers,
  });
  const github = new URL(GITHUB_AUTHORIZE);
  github.searchParams.set("client_id", app.clientId);
  github.searchParams.set("redirect_uri", app.callbackUrl);
  github.searchParams.set("state", state);
  github.searchParams.set("code_challenge", await s256(verifier));
  github.searchParams.set("code_challenge_method", "S256");
  github.searchParams.set("allow_signup", "false");
  return redirect(github.toString(), headers);
}

async function finishSignIn(
  request: Request,
  options: SignInOptions,
  app: GithubApp,
): Promise<Response> {
  const { oauth, isEmployee } = options;
  const resumed = await oauth.finishUpstream<{ verifier: string }>(request);
  const refuse = (code: "access_denied" | "server_error", reason: string) =>
    redirect(authorizationErrorRedirect(resumed.request, code, reason), resumed.headers);

  const params = new URL(request.url).searchParams;
  const code = params.get("code");
  if (params.has("error") || !code) {
    return refuse("access_denied", "GitHub sign-in was not completed.");
  }
  let githubId: number;
  try {
    githubId = await fetchGithubId(code, resumed.data.verifier, app);
  } catch (error) {
    console.error(error);
    return refuse("server_error", "GitHub sign-in failed.");
  }
  if (!(await isEmployee(githubId))) {
    return refuse("access_denied", "This GitHub account is not linked to an employee.");
  }
  const { redirectTo } = await oauth.completeAuthorization({
    request: resumed.request,
    userId: `github-${githubId}`,
    metadata: {},
    scope: resumed.request.scope,
    props: { githubId } satisfies TokenProps,
  });
  return redirect(redirectTo, resumed.headers);
}

/** Exchanges GitHub's code for the account's ID. The GitHub token is used once and dropped. */
async function fetchGithubId(code: string, verifier: string, app: GithubApp): Promise<number> {
  const tokenResponse = await fetch(GITHUB_TOKEN, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code,
      redirect_uri: app.callbackUrl,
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

/** Every string here can come from the MCP client, so an attacker may have chosen it. */
function consentPage(details: ConsentDescription, handle: string, headers: Headers): Response {
  const publisher = details.clientDomain
    ? `Published by <strong>${escapeHtml(details.clientDomain)}</strong>.`
    : "This app registered itself, so its name is not verified.";
  const localWarning = details.redirectIsLoopback
    ? '<p class="warn"><strong>This sends access to an app on your computer.</strong> Continue only if you just started signing in from it.</p>'
    : "";
  return page(
    "Connect to Lulus",
    `<h1>Let ${escapeHtml(details.clientName)} prepare leave for you?</h1>
<p>${publisher} Access will be sent to <strong>${escapeHtml(details.redirectHost)}</strong>.</p>
${localWarning}
<p>It will be able to ${SCOPE_DESCRIPTION}.</p>
<p>It can't submit or approve anything. You do that yourself in Lulus.</p>
<p>You'll sign in with GitHub next. Lulus uses your GitHub account ID to find your employee record, and doesn't keep your GitHub token.</p>
<form method="post">
<input type="hidden" name="handle" value="${escapeHtml(handle)}">
<button name="decision" value="approve">Allow</button>
<button name="decision" value="deny">Deny</button>
</form>`,
    200,
    headers,
  );
}

function errorPage(message: string, status: number): Response {
  return page("Sign-in failed", `<h1>Sign-in failed</h1><p>${escapeHtml(message)}</p>`, status);
}

function page(title: string, body: string, status: number, headers = new Headers()): Response {
  headers.set("content-type", "text/html; charset=utf-8");
  return new Response(
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>:root{color-scheme:light dark}body{font:1rem/1.5 system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem}
.warn{border:1px solid #bf8700;padding:.75rem;border-radius:6px}
button{font:inherit;padding:.5rem 1.25rem}</style></head>
<body>${body}</body></html>`,
    { status, headers },
  );
}

function redirect(location: string, headers: Headers): Response {
  headers.set("location", location);
  return new Response(null, { status: 302, headers });
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/** The PKCE S256 challenge for a verifier (RFC 7636). */
async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
