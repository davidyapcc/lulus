// Signs an MCP client in: consent at /authorize, then GitHub sign-in, which returns to /callback.
// @cloudflare/workers-oauth-provider answers everything else about OAuth. See
// docs/adr/0003-mcp-sign-in.md.
import {
  AuthorizationError,
  type AuthRequest,
  authorizationErrorRedirect,
  CimdFetchError,
  type ConsentDescription,
  type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import type { Identity } from "../core/accounts.ts";
import { randomToken } from "./crypto.ts";
import { fetchGithubId, type GithubApp, githubSignInUrl } from "./github.ts";
import { errorPage, escapeHtml, noGithubPage, page, redirect } from "./pages.ts";
import { SCOPE, SCOPE_DESCRIPTION } from "./scope.ts";
import type { Session } from "./sessions.ts";

export const AUTHORIZE_PATH = "/authorize";
export const CALLBACK_PATH = "/callback";

export interface AgentSignInOptions {
  readonly oauth: OAuthHelpers;
  readonly github: GithubApp | undefined;
  /** The demo this browser is in, if any. Its agent can connect without a GitHub account. */
  readonly demo: Session | undefined;
  readonly isEmployee: (identity: Identity) => Promise<boolean>;
}

/** Serves /authorize and /callback. Returns undefined for any other request. */
export async function agentSignIn(
  request: Request,
  options: AgentSignInOptions,
): Promise<Response | undefined> {
  try {
    switch (`${request.method} ${new URL(request.url).pathname}`) {
      case `GET ${AUTHORIZE_PATH}`:
        return await showConsent(request, options);
      case `POST ${AUTHORIZE_PATH}`:
        return await answerConsent(request, options);
      case `GET ${CALLBACK_PATH}`:
        return await finishSignIn(request, options);
      default:
        return undefined;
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

async function showConsent(
  request: Request,
  { oauth, github, demo }: AgentSignInOptions,
): Promise<Response> {
  if (!demo && !github) return noGithubPage();
  const authRequest = await oauth.parseAuthRequest(request);
  const details = await oauth.describeConsent(authRequest);
  const consent = await oauth.beginConsent(authRequest);
  return consentPage(details, demo, consent.handle, consent.headers);
}

async function answerConsent(
  request: Request,
  { oauth, github, demo }: AgentSignInOptions,
): Promise<Response> {
  const form = await request.formData().catch(() => undefined);
  if (!form) return errorPage("The consent form was not sent as a form.", 400);
  const handle = String(form.get("handle"));
  if (form.get("decision") !== "approve") {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  // The browser may have switched person, or started or left a demo, since the page was shown.
  if (form.get("employeeId") !== shownEmployeeId(demo)) {
    return errorPage(
      "The person in this browser changed after that page was shown. Connect again from your app.",
      409,
    );
  }
  // GitHub knows only this server, so each MCP client must be approved here before going there.
  // Whatever scopes it asked for, it gets the one the page described.
  const approved = await oauth.approveConsent(request, handle, { scope: [SCOPE] });
  if (demo) {
    const identity: Identity = { demoEmployeeId: demo.actor.employeeId };
    return grant(oauth, approved, `demo-${demo.actor.employeeId}`, identity);
  }
  if (!github) return noGithubPage();
  const verifier = randomToken();
  const { state, headers } = await oauth.beginUpstream(approved.request, {
    data: { verifier },
    headers: approved.headers,
  });
  return redirect(await githubSignInUrl(github, callbackUrl(request), state, verifier), headers);
}

async function finishSignIn(
  request: Request,
  { oauth, github, isEmployee }: AgentSignInOptions,
): Promise<Response> {
  if (!github) return noGithubPage();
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
    githubId = await fetchGithubId(github, callbackUrl(request), code, resumed.data.verifier);
  } catch (error) {
    console.error(error);
    return refuse("server_error", "GitHub sign-in failed.");
  }
  if (!(await isEmployee({ githubId }))) {
    return refuse("access_denied", "This GitHub account is not linked to an employee.");
  }
  return grant(oauth, resumed, `github-${githubId}`, { githubId });
}

/** Gives the MCP client its token, by sending the browser back to it. */
async function grant(
  oauth: OAuthHelpers,
  { request, headers }: { readonly request: AuthRequest; readonly headers: Headers },
  userId: string,
  props: Identity,
): Promise<Response> {
  const { redirectTo } = await oauth.completeAuthorization({
    request,
    userId,
    metadata: {},
    scope: request.scope,
    props,
  });
  return redirect(redirectTo, headers);
}

function callbackUrl(request: Request): string {
  return new URL(CALLBACK_PATH, request.url).toString();
}

/** Whom the consent page names. Empty when it asks for GitHub sign-in instead. */
function shownEmployeeId(demo: Session | undefined): string {
  return demo?.actor.employeeId ?? "";
}

/** Every string here can come from the MCP client, so an attacker may have chosen it. */
function consentPage(
  details: ConsentDescription,
  demo: Session | undefined,
  handle: string,
  headers: Headers,
): Response {
  const publisher = details.clientDomain
    ? `Published by <strong>${escapeHtml(details.clientDomain)}</strong>.`
    : "This app registered itself, so its name is not verified.";
  const localWarning = details.redirectIsLoopback
    ? '<p class="warn"><strong>This sends access to an app on your computer.</strong> Continue only if you just started signing in from it.</p>'
    : "";
  const who = demo
    ? `<p>This browser is in a demo, so it will connect as <strong>${escapeHtml(demo.name)}</strong> at ${escapeHtml(demo.companyName)}. No account is needed.</p>`
    : `<p>You'll sign in with GitHub next. Lulus uses your GitHub account ID to find your employee record, and doesn't keep your GitHub token.</p>
<p>Not an employee? <a href="/">Start a demo</a> in this browser first, then connect again.</p>`;
  return page(
    "Connect to Lulus",
    `<h1>Let ${escapeHtml(details.clientName)} prepare requests for you?</h1>
<p>${publisher} Access will be sent to <strong>${escapeHtml(details.redirectHost)}</strong>.</p>
${localWarning}
<p>It will be able to ${SCOPE_DESCRIPTION}.</p>
<p>It can't submit or approve anything. You do that yourself in Lulus.</p>
${who}
<form method="post">
<input type="hidden" name="handle" value="${escapeHtml(handle)}">
<input type="hidden" name="employeeId" value="${escapeHtml(shownEmployeeId(demo))}">
<button name="decision" value="approve">Allow</button>
<button name="decision" value="deny">Deny</button>
</form>`,
    200,
    headers,
  );
}
