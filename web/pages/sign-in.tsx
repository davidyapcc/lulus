import { useLocation } from "react-router";
import { PageTitle } from "../parts.tsx";

export function SignInPage() {
  const { pathname } = useLocation();
  return (
    <main className="sign-in">
      <PageTitle>Sign in to Lulus</PageTitle>
      <p>
        Your AI agent can draft a leave request. Only you can submit it, and only a manager can
        approve it.
      </p>
      <a className="button primary" href={`/login?returnTo=${encodeURIComponent(pathname)}`}>
        Sign in with GitHub
      </a>
      <p className="quiet">Your GitHub account has to be linked to an employee first.</p>
    </main>
  );
}
