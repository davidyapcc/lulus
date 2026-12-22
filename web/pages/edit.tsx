import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { LEAVE_TYPES, type LeaveType } from "../../src/core/leave-policy.ts";
import { MAX_NOTE_LENGTH } from "../../src/core/note.ts";
import type { LeaveRequest } from "../../src/http/api.ts";
import { requestQuery, useSaveLeave } from "../api.ts";
import { LEAVE_NAMES } from "../format.ts";
import { Failure, Loading, PageTitle } from "../parts.tsx";

export function NewRequestPage() {
  return (
    <>
      <PageTitle>New request</PageTitle>
      <LeaveForm />
    </>
  );
}

export function EditRequestPage() {
  const { id = "" } = useParams();
  const { data, error } = useQuery(requestQuery(id));
  return (
    <>
      <PageTitle>Edit request</PageTitle>
      {error && <Failure error={error} />}
      {!data && !error && <Loading />}
      {data && <LeaveForm existing={data.request} />}
    </>
  );
}

function LeaveForm({ existing }: { readonly existing?: LeaveRequest }) {
  const navigate = useNavigate();
  const save = useSaveLeave(existing);
  const [leaveType, setLeaveType] = useState<LeaveType>(existing?.leaveType ?? "annual");
  const [startDate, setStartDate] = useState(existing?.startDate ?? "");
  const [endDate, setEndDate] = useState(existing?.endDate ?? "");
  const [note, setNote] = useState(existing?.note ?? "");

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    save.mutate(
      { leaveType, startDate, endDate, note },
      { onSuccess: ({ id }) => navigate(`/requests/${id}`) },
    );
  }

  return (
    <form className="stack" onSubmit={onSubmit}>
      <fieldset>
        <legend>Type</legend>
        {LEAVE_TYPES.map((type) => (
          <label key={type} className="choice">
            <input
              type="radio"
              name="leaveType"
              checked={type === leaveType}
              onChange={() => setLeaveType(type)}
            />
            {LEAVE_NAMES[type]}
          </label>
        ))}
      </fieldset>
      <div className="dates">
        <label>
          First day
          <input
            type="date"
            required
            value={startDate}
            onChange={(event) => {
              const { value } = event.target;
              setStartDate(value);
              // Most leave is short, so the last day starts out next to the first.
              if (endDate < value) setEndDate(value);
            }}
          />
        </label>
        <label>
          Last day
          <input
            type="date"
            required
            min={startDate}
            value={endDate}
            onChange={(event) => setEndDate(event.target.value)}
          />
        </label>
      </div>
      <label>
        Note for your manager (optional)
        <textarea
          rows={3}
          maxLength={MAX_NOTE_LENGTH}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      {save.error && <Failure error={save.error} />}
      <div className="actions">
        <button type="submit" className="primary" disabled={save.isPending}>
          Save draft
        </button>
        <Link className="button" to={existing ? `/requests/${existing.id}` : "/"}>
          Cancel
        </Link>
      </div>
      <p className="quiet">You can check it on the next page before you submit it.</p>
    </form>
  );
}
