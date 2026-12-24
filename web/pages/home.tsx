import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import type { LeaveBalance, Me } from "../../src/http/api.ts";
import { balancesQuery, requestsQuery } from "../api.ts";
import { ConnectAgent } from "../demo.tsx";
import { formatDays, LEAVE_NAMES } from "../format.ts";
import { Failure, Loading, PageTitle, RequestList } from "../parts.tsx";

export function HomePage({ me }: { readonly me: Me }) {
  const requests = useQuery(requestsQuery);
  return (
    <>
      <div className="title-row">
        <PageTitle>My requests</PageTitle>
        <div className="actions">
          <Link className="button primary" to="/leave/new">
            Ask for leave
          </Link>
          <Link className="button" to="/claims/new">
            Claim an expense
          </Link>
        </div>
      </div>
      <Balances thisYear={Number(me.today.slice(0, 4))} />
      <h2>Leave and claims</h2>
      {requests.isPending && <Loading />}
      {requests.error && <Failure error={requests.error} />}
      {requests.data?.length === 0 && (
        <p className="quiet">
          Nothing yet. Ask for leave or claim an expense here, or ask your AI agent to draft one for
          you.
        </p>
      )}
      {requests.data && <RequestList requests={requests.data} />}
      {me.demo && <ConnectAgent me={me} />}
    </>
  );
}

function Balances({ thisYear }: { readonly thisYear: number }) {
  const [year, setYear] = useState(thisYear);
  const balances = useQuery(balancesQuery(year));
  return (
    <section aria-label="Leave balance">
      <div className="years">
        {[thisYear, thisYear + 1].map((each) => (
          <button
            type="button"
            key={each}
            aria-pressed={each === year}
            onClick={() => setYear(each)}
          >
            {each}
          </button>
        ))}
      </div>
      {balances.isPending && <Loading />}
      {balances.error && <Failure error={balances.error} />}
      <div className="balances">
        {balances.data?.map((balance) => (
          <Balance key={balance.leaveType} balance={balance} />
        ))}
      </div>
    </section>
  );
}

function Balance({ balance }: { readonly balance: LeaveBalance }) {
  const { leaveType, available, entitled, approved, held } = balance;
  return (
    <div className="balance">
      <h2>{LEAVE_NAMES[leaveType]}</h2>
      <p>
        <strong>{available}</strong> of {formatDays(entitled)} left
      </p>
      <p className="quiet">
        {approved} approved, {held} waiting for a manager
      </p>
    </div>
  );
}
