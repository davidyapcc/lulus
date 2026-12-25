import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { EXPENSE_CATEGORIES, type ExpenseCategory } from "../../src/core/claim-policy.ts";
import { LEAVE_TYPES, type LeaveType } from "../../src/core/leave-policy.ts";
import { ringgitOf } from "../../src/core/money.ts";
import { MAX_NOTE_LENGTH } from "../../src/core/note.ts";
import type { AnyRequest, ExpenseClaim, LeaveRequest, Me } from "../../src/http/api.ts";
import { requestQuery, useSaveRequest } from "../api.ts";
import { CATEGORY_NAMES, LEAVE_NAMES } from "../format.ts";
import { Failure, Loading, PageTitle } from "../parts.tsx";

export function NewLeavePage({ me }: { readonly me: Me }) {
  return (
    <>
      <PageTitle>Ask for leave</PageTitle>
      <LeaveForm me={me} />
    </>
  );
}

export function NewClaimPage() {
  return (
    <>
      <PageTitle>Claim an expense</PageTitle>
      <ClaimForm />
    </>
  );
}

export function EditRequestPage({ me }: { readonly me: Me }) {
  const { id = "" } = useParams();
  const { data, error } = useQuery(requestQuery(id));
  return (
    <>
      <PageTitle>Edit request</PageTitle>
      {error && <Failure error={error} />}
      {!data && !error && <Loading />}
      {/* A new version starts the form over, so old values are never saved over newer ones. */}
      {data?.request.kind === "leave" && (
        <LeaveForm key={data.request.version} me={me} existing={data.request} />
      )}
      {data?.request.kind === "claim" && (
        <ClaimForm key={data.request.version} existing={data.request} />
      )}
    </>
  );
}

function LeaveForm({ me, existing }: { readonly me: Me; readonly existing?: LeaveRequest }) {
  const navigate = useNavigate();
  const save = useSaveRequest(existing);
  const [leaveType, setLeaveType] = useState<LeaveType>(existing?.leaveType ?? "annual");
  const [startDate, setStartDate] = useState(existing?.startDate ?? "");
  const [endDate, setEndDate] = useState(existing?.endDate ?? "");
  const [note, setNote] = useState(existing?.note ?? "");

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    save.mutate(
      { leave: { leaveType, startDate, endDate, note } },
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
      <p className="quiet">
        Weekends aren't counted. Public holidays in {me.state} aren't counted either, if Lulus has
        that year's list.
      </p>
      <label>
        Note for your manager (optional)
        <textarea
          rows={3}
          maxLength={MAX_NOTE_LENGTH}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <SaveDraft save={save} existing={existing} />
    </form>
  );
}

function ClaimForm({ existing }: { readonly existing?: ExpenseClaim }) {
  const navigate = useNavigate();
  const save = useSaveRequest(existing);
  const [category, setCategory] = useState<ExpenseCategory>(existing?.category ?? "travel");
  const [spentOn, setSpentOn] = useState(existing?.spentOn ?? "");
  const [amount, setAmount] = useState(existing ? ringgitOf(existing.amountSen) : "");
  const [note, setNote] = useState(existing?.note ?? "");

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    save.mutate(
      { claim: { category, spentOn, amount, note } },
      { onSuccess: ({ id }) => navigate(`/requests/${id}`) },
    );
  }

  return (
    <form className="stack" onSubmit={onSubmit}>
      <fieldset>
        <legend>Category</legend>
        {EXPENSE_CATEGORIES.map((each) => (
          <label key={each} className="choice">
            <input
              type="radio"
              name="category"
              checked={each === category}
              onChange={() => setCategory(each)}
            />
            {CATEGORY_NAMES[each]}
          </label>
        ))}
      </fieldset>
      <div className="dates">
        <label>
          Amount (RM)
          <input
            // Not type="number", which turns some typing mistakes into an empty value.
            inputMode="decimal"
            autoComplete="off"
            placeholder="45.90"
            required
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <label>
          Spent on
          <input
            type="date"
            required
            value={spentOn}
            onChange={(event) => setSpentOn(event.target.value)}
          />
        </label>
      </div>
      <label>
        What it was for
        <textarea
          rows={3}
          required
          maxLength={MAX_NOTE_LENGTH}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <SaveDraft save={save} existing={existing} />
    </form>
  );
}

/** The end of either form. */
function SaveDraft({
  save,
  existing,
}: {
  readonly save: Pick<ReturnType<typeof useSaveRequest>, "error" | "isPending">;
  readonly existing: AnyRequest | undefined;
}) {
  return (
    <>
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
    </>
  );
}
