import { useLocation } from "react-router";
import { StartDemo } from "../demo.tsx";
import { PageTitle } from "../parts.tsx";

export function SignInPage() {
  const { pathname } = useLocation();
  return (
    <main className="sign-in stack">
      <PageTitle>An agent drafts. People approve.</PageTitle>
      <p>
        Lulus is a leave and expense claims app for people who use AI agents. An agent can draft a
        request. Only its owner can submit it, and only a manager can approve it.
      </p>
      <div className="actions">
        <StartDemo />
        <a className="button" href={`/login?returnTo=${encodeURIComponent(pathname)}`}>
          Sign in with GitHub
        </a>
      </div>
      <p className="quiet">
        The demo needs no account. You get a made-up company of your own, and can play both the
        employee and the manager. GitHub is for accounts already linked to an employee.
      </p>
    </main>
  );
}
