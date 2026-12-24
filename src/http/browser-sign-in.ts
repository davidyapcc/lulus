// Signs a person in to the web app with GitHub. This is a different sign-in from an agent's
// (agent-sign-in.ts): it ends in a session cookie, and an agent's token is never accepted for it.
import type { D1Database } from "@cloudflare/workers-types";
import { findEmployee } from "../core/accounts.ts";
import { randomToken } from "./crypto.ts";
import { fetchGithubId, type GithubApp, githubSignInUrl } from "./github.ts";
import { errorPage, noGithubPage, redirect } from "./pages.ts";
import { cookie, readCookie, startSession } from "./sessions.ts";

export const LOGIN_PATH = "/login";
/** Under /callback, because a GitHub OAuth App allows only its callback URL and paths below it. */
export const BROWSER_CALLBACK_PATH = "/callback/browser";

const COOKIE = "__Host-lulus-login";
const COOKIE_SECONDS = 600;

export interface BrowserSignInOptions {
  readonly db: D1Database;
  readonly github: GithubApp | undefined;
}

/** Serves /login and its callback. Returns undefined for any other request. */
export async function browserSignIn(
  request: Request,
  options: BrowserSignInOptions,
): Promise<Response | undefined> {
  const { db, github } = options;
  switch (`${request.method} ${new URL(request.url).pathname}`) {
    case `GET ${LOGIN_PATH}`:
      return github ? goToGithub(request, github) : noGithubPage();
    case `GET ${BROWSER_CALLBACK_PATH}`:
      return github ? finishSignIn(request, db, github) : noGithubPage();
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
  db: D1Database,
  github: GithubApp,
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
  const now = new Date();
  const employee = await findEmployee(db, { githubId }, now);
  if (!employee) return refuse("This GitHub account is not linked to an employee.", 403);
  headers.append("set-cookie", await startSession(db, employee.employeeId, now));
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
