import { type ReactNode, useEffect } from "react";
import { Link } from "react-router";
import type { LeaveRequest } from "../src/http/api.ts";
import type { ApiFailure } from "./api.ts";
import { formatDates, formatDays, LEAVE_NAMES, STATUS_NAMES } from "./format.ts";

/** A page's heading, which is also its title in the browser tab. */
export function PageTitle({ children }: { readonly children: string }) {
  useEffect(() => {
    document.title = `${children} · Lulus`;
  }, [children]);
  return <h1>{children}</h1>;
}

export function Status({ status }: Pick<LeaveRequest, "status">) {
  return <span className={`status status-${status}`}>{STATUS_NAMES[status]}</span>;
}

/** Shown wherever a note is, so text an agent wrote never passes for the person's own. */
export function AgentLabel() {
  return <span className="agent-label">Written by an agent</span>;
}

export function Failure({
  error,
  children,
}: {
  readonly error: ApiFailure;
  readonly children?: ReactNode;
}) {
  return (
    <div className="failure" role="alert">
      <p>{error.message}</p>
      {children}
    </div>
  );
}

export function Loading() {
  return (
    <p className="quiet" role="status">
      Loading…
    </p>
  );
}

export function RequestList({
  requests,
  showName = false,
}: {
  readonly requests: readonly LeaveRequest[];
  readonly showName?: boolean;
}) {
  return (
    <ul className="requests">
      {requests.map((request) => (
        <li key={request.id}>
          <Link to={`/requests/${request.id}`}>
            <span className="request-title">
              {showName && `${request.employeeName}: `}
              {LEAVE_NAMES[request.leaveType]}, {formatDays(request.days)}
            </span>
            <span className="quiet">{formatDates(request)}</span>
          </Link>
          <Status status={request.status} />
        </li>
      ))}
    </ul>
  );
}
