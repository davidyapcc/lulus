import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { MAX_NOTE_LENGTH } from "../../src/core/note.ts";
import type { AuditEvent, LeaveRequest, Me } from "../../src/http/api.ts";
import { requestQuery, useRequestAction } from "../api.ts";
import { ACTION_NAMES, formatDates, formatDays, formatMoment, LEAVE_NAMES } from "../format.ts";
import { AgentLabel, Failure, Loading, PageTitle, Status } from "../parts.tsx";

export function RequestPage({ me }: { readonly me: Me }) {
  const { id = "" } = useParams();
  const { data, error, refetch } = useQuery(requestQuery(id));
  if (error) {
    return (
      <>
        <PageTitle>Request</PageTitle>
        <Failure error={error} />
      </>
    );
  }
  if (!data) return <Loading />;
  const { request, history } = data;
  const isOwner = request.employeeId === me.employeeId;
  return (
    <>
      <div className="title-row">
        <PageTitle>{`${LEAVE_NAMES[request.leaveType]}, ${formatDays(request.days)}`}</PageTitle>
        <Status status={request.status} />
      </div>
      <dl>
        {!isOwner && (
          <div>
            <dt>Employee</dt>
            <dd>{request.employeeName}</dd>
          </div>
        )}
        <div>
          <dt>Dates</dt>
          <dd>{formatDates(request)}</dd>
        </div>
        <div>
          <dt>Working days</dt>
          <dd>{request.days}</dd>
        </div>
        {request.note && (
          <div>
            <dt>Note {request.noteChannel === "agent" && <AgentLabel />}</dt>
            <dd className="written">{request.note}</dd>
          </div>
        )}
      </dl>
      {/* A new version starts over, so a half-typed reason is never sent about something else. */}
      <Actions
        key={request.version}
        request={request}
        isOwner={isOwner}
        reload={() => void refetch()}
      />
      <History events={history} />
    </>
  );
}

/** What this person can do now. The server decides; this only leaves out what it would refuse. */
function Actions({
  request,
  isOwner,
  reload,
}: {
  readonly request: LeaveRequest;
  readonly isOwner: boolean;
  readonly reload: () => void;
}) {
  const navigate = useNavigate();
  const action = useRequestAction(request);
  const [open, setOpen] = useState<"discard" | "reject">();
  const busy = action.isPending;
  const { status } = request;

  const editLink = (
    <Link className="button" to={`/requests/${request.id}/edit`}>
      Edit
    </Link>
  );
  const discardButton = (
    <button type="button" onClick={() => setOpen("discard")}>
      Discard
    </button>
  );

  return (
    <section aria-label="Actions" className="stack">
      {isOwner && status === "draft" && (
        <>
          <p>Only you can see this draft. Submit it to ask a manager for these days.</p>
          <div className="actions">
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => action.mutate({ type: "submit" })}
            >
              Submit
            </button>
            {editLink}
            {discardButton}
          </div>
        </>
      )}
      {isOwner && status === "submitted" && (
        <>
          <p>To change this, withdraw it first. It becomes a draft again.</p>
          <div className="actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => action.mutate({ type: "withdraw" })}
            >
              Withdraw
            </button>
          </div>
        </>
      )}
      {isOwner && status === "rejected" && (
        <>
          <p>Edit this to turn it back into a draft, then submit it again.</p>
          <div className="actions">
            {editLink}
            {discardButton}
          </div>
        </>
      )}
      {!isOwner && status === "submitted" && (
        <div className="actions">
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => action.mutate({ type: "decide", decision: { outcome: "approve" } })}
          >
            Approve
          </button>
          <button type="button" onClick={() => setOpen("reject")}>
            Reject
          </button>
        </div>
      )}
      {open === "discard" && (
        <div className="confirm">
          <p>Discard this for good? You can't get it back.</p>
          <div className="actions">
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() => action.mutate({ type: "discard" }, { onSuccess: () => navigate("/") })}
            >
              Discard for good
            </button>
            <button type="button" onClick={() => setOpen(undefined)}>
              Keep it
            </button>
          </div>
        </div>
      )}
      {open === "reject" && (
        <RejectForm
          busy={busy}
          onReject={(reason) =>
            action.mutate({ type: "decide", decision: { outcome: "reject", reason } })
          }
          onCancel={() => setOpen(undefined)}
        />
      )}
      {action.error && (
        <Failure error={action.error}>
          {(action.error.code === "stale_version" || action.error.code === "wrong_status") && (
            <button type="button" onClick={reload}>
              Load the latest version
            </button>
          )}
        </Failure>
      )}
    </section>
  );
}

function RejectForm({
  busy,
  onReject,
  onCancel,
}: {
  readonly busy: boolean;
  readonly onReject: (reason: string) => void;
  readonly onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    onReject(reason);
  }
  return (
    <form className="confirm stack" onSubmit={onSubmit}>
      <label>
        Reason, which the employee will see
        <textarea
          rows={2}
          required
          maxLength={MAX_NOTE_LENGTH}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      <div className="actions">
        <button type="submit" className="danger" disabled={busy}>
          Reject request
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function History({ events }: { readonly events: readonly AuditEvent[] }) {
  return (
    <section>
      <h2>History</h2>
      <ol className="history">
        {events.map((event) => (
          <li key={event.version}>
            <p>
              <strong>{ACTION_NAMES[event.action]}</strong> by {event.actorName}
              {event.channel === "agent" && " through an agent"}
              <time className="quiet" dateTime={event.at}>
                {formatMoment(event.at)}
              </time>
            </p>
            {event.reason && <p className="written">{event.reason}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}
