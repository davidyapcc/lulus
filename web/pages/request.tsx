import { useQuery } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { MAX_NOTE_LENGTH } from "../../src/core/note.ts";
import type { AnyRequest, AuditEvent, ExpenseClaim, LeaveRequest, Me } from "../../src/http/api.ts";
import { requestQuery, useRequestAction } from "../api.ts";
import {
  ACTION_NAMES,
  CATEGORY_NAMES,
  formatDate,
  formatDates,
  formatMoment,
  formatRinggit,
  titleOf,
} from "../format.ts";
import { AgentLabel, Failure, Loading, PageTitle, RequestList, Status } from "../parts.tsx";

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
  const { request, history, possibleDuplicates } = data;
  const isOwner = request.employeeId === me.employeeId;
  return (
    <>
      <div className="title-row">
        <PageTitle>{titleOf(request)}</PageTitle>
        <Status status={request.status} />
      </div>
      <dl>
        {!isOwner && <Fact name="Employee">{request.employeeName}</Fact>}
        {request.kind === "leave" ? (
          <>
            <Fact name="Dates">{formatDates(request)}</Fact>
            <Fact name="Working days">{request.days}</Fact>
            <Holidays holidays={request.holidays} />
          </>
        ) : (
          <>
            <Fact name="Amount">{formatRinggit(request.amountSen)}</Fact>
            <Fact name="Category">{CATEGORY_NAMES[request.category]}</Fact>
            <Fact name="Spent on">{formatDate(request.spentOn)}</Fact>
          </>
        )}
        {request.note && (
          <div>
            <dt>Note {request.noteChannel === "agent" && <AgentLabel />}</dt>
            <dd className="written">{request.note}</dd>
          </div>
        )}
      </dl>
      <PossibleDuplicates claims={possibleDuplicates} />
      {/* Each request and version starts over, so a half-typed reason never goes to another. */}
      <Actions
        key={`${request.id}:${request.version}`}
        request={request}
        isOwner={isOwner}
        reload={() => void refetch()}
      />
      <History events={history} />
    </>
  );
}

function Fact({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Why there are fewer working days than the dates suggest. */
function Holidays({ holidays }: Pick<LeaveRequest, "holidays">) {
  if (holidays?.length === 0) return null;
  return (
    <Fact name="Public holidays">
      {holidays === null
        ? "Not checked, so any in these dates count as working days"
        : holidays.map(({ date, name }) => (
            <div key={date}>
              {formatDate(date)}: {name}
            </div>
          ))}
    </Fact>
  );
}

/** A warning, not a refusal: two equal amounts on one day can both be real. */
function PossibleDuplicates({ claims }: { readonly claims: readonly ExpenseClaim[] }) {
  if (claims.length === 0) return null;
  return (
    <section className="warning" aria-labelledby="possible-duplicate">
      <h2 id="possible-duplicate">Possible duplicate</h2>
      <p>
        {claims.length === 1 ? "Another claim has" : `${claims.length} other claims have`} the same
        amount and date. Check that it isn't the same expense before you approve this one.
      </p>
      <RequestList requests={claims} showName />
    </section>
  );
}

/** What this person can do now. The server decides; this only leaves out what it would refuse. */
function Actions({
  request,
  isOwner,
  reload,
}: {
  readonly request: AnyRequest;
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
          <p>Only you can see this draft. Submit it to ask a manager to approve it.</p>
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
