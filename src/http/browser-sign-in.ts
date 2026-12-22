// Signs a person in to the web app with GitHub. This is a different sign-in from an agent's
// (agent-sign-in.ts): it ends in a session cookie, and an agent's token is never accepted for it.
import type { D1Database } from "@cloudflare/workers-types";
import { employeeForGithub } from "../core/accounts.ts";
import { randomToken } from "./crypto.ts";
import { fetchGithubId, type GithubApp, githubSignInUrl } from "./github.ts";
import { errorPage, redirect } from "./pages.ts";
import { cookie, readCookie, startSession } from "./sessions.ts";

export const LOGIN_PATH = "/login";
/** Under /callback, because a GitHub OAuth App allows only its callback URL and paths below it. */
export const BROWSER_CALLBACK_PATH = "/callback/browser";

const COOKIE = "__Host-lulus-login";
const COOKIE_SECONDS = 600;

export interface BrowserSignInOptions {
  readonly db: D1Database;
  readonly github: GithubApp;
}

/** Serves /login and its callback. Returns undefined for any other request. */
export async function browserSignIn(
  request: Request,
  options: BrowserSignInOptions,
): Promise<Response | undefined> {
  switch (`${request.method} ${new URL(request.url).pathname}`) {
    case `GET ${LOGIN_PATH}`:
      return goToGithub(request, options.github);
    case `GET ${BROWSER_CALLBACK_PATH}`:
      return finishSignIn(request, options);
    default:
      return undefined;
  }
}

/** Remembers this sign-in in a cookie, so only the browser that started it can finish it. */
async function goToGithub(request: Request, github: GithubApp): Promise<Response> {
  const state = randomToken();
  const verifier = randomToken();
  const returnTo = localPath(new URL(request.url).searchParams.get("returnTo"));
  const url = await githubSignInUrl(github, callbackUrl(request), state, verifier);
  const memory = [state, verifier, returnTo].join(".");
  return redirect(url, new Headers({ "set-cookie": cookie(COOKIE, memory, COOKIE_SECONDS) }));
}

async function finishSignIn(
  request: Request,
  { db, github }: BrowserSignInOptions,
): Promise<Response> {
  const headers = new Headers({ "set-cookie": cookie(COOKIE, "", 0) });
  const refuse = (message: string, status: number) => errorPage(message, status, headers);

  const params = new URL(request.url).searchParams;
  const [state, verifier, returnTo] = readCookie(request, COOKIE).split(".");
  if (!state || !verifier || params.get("state") !== state) {
    return refuse("This sign-in expired or was started in another browser. Try again.", 400);
  }
  const code = params.get("code");
  if (!code) return refuse("GitHub sign-in was not completed.", 400);
  let githubId: number;
  try {
    githubId = await fetchGithubId(github, callbackUrl(request), code, verifier);
  } catch (error) {
    console.error(error);
    return refuse("GitHub sign-in failed. Try again.", 502);
  }
  const employee = await employeeForGithub(db, githubId);
  if (!employee) return refuse("This GitHub account is not linked to an employee.", 403);
  headers.append("set-cookie", await startSession(db, employee.employeeId, new Date()));
  // Checked again, because a cookie comes from the browser.
  return redirect(localPath(returnTo), headers);
}

function callbackUrl(request: Request): string {
  return new URL(BROWSER_CALLBACK_PATH, request.url).toString();
}

/** A path in this app, or "/" for anything that could lead to another site. Never contains a dot. */
function localPath(value: string | null | undefined): string {
  return value && /^\/(?![/\\])[\w\-/]*$/.test(value) ? value : "/";
}
