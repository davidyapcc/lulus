import { useQuery } from "@tanstack/react-query";
import { Link, NavLink, Route, Routes } from "react-router";
import type { Me } from "../src/http/api.ts";
import { meQuery, signOut } from "./api.ts";
import { DemoBar } from "./demo.tsx";
import { EditRequestPage, NewClaimPage, NewLeavePage } from "./pages/edit.tsx";
import { HomePage } from "./pages/home.tsx";
import { QueuePage } from "./pages/queue.tsx";
import { RequestPage } from "./pages/request.tsx";
import { SignInPage } from "./pages/sign-in.tsx";
import { Failure, Loading, PageTitle } from "./parts.tsx";

export function App() {
  const { data: me, error } = useQuery(meQuery);
  return (
    <>
      {error?.code === "signed_out" ? (
        <SignInPage />
      ) : (
        <>
          {me && <Header me={me} />}
          {me?.demo && <DemoBar me={me} demo={me.demo} />}
          <main>
            {error && <Failure error={error} />}
            {!me && !error && <Loading />}
            {me && <Pages me={me} />}
          </main>
        </>
      )}
      <footer className="quiet">A demo. Use made-up people only.</footer>
    </>
  );
}

function Header({ me }: { readonly me: Me }) {
  return (
    <header>
      <Link className="brand" to="/">
        Lulus
      </Link>
      <nav aria-label="Main">
        <NavLink to="/" end>
          My requests
        </NavLink>
        {me.role === "manager" && <NavLink to="/queue">To approve</NavLink>}
      </nav>
      <span className="who">
        {me.name}, {me.companyName}
      </span>
      <button type="button" onClick={() => void signOut()}>
        Sign out
      </button>
    </header>
  );
}

function Pages({ me }: { readonly me: Me }) {
  return (
    <Routes>
      <Route index element={<HomePage me={me} />} />
      <Route path="queue" element={<QueuePage />} />
      <Route path="leave/new" element={<NewLeavePage me={me} />} />
      <Route path="claims/new" element={<NewClaimPage />} />
      <Route path="requests/:id" element={<RequestPage me={me} />} />
      <Route path="requests/:id/edit" element={<EditRequestPage me={me} />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

function NotFoundPage() {
  return (
    <>
      <PageTitle>Page not found</PageTitle>
      <p>
        <Link to="/">Go to my requests</Link>
      </p>
    </>
  );
}
