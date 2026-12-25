// The one place a request is read or changed. Both the MCP server and the web API call this, so
// neither can skip a rule. See docs/adr/0001-approval-boundary.md.
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { claimProblem, EXPENSE_CATEGORIES, type ExpenseCategory } from "./claim-policy.ts";
import { malaysiaDateOf, parseDate, yearOf } from "./dates.ts";
import { RequestError } from "./errors.ts";
import { type LeaveDays, leaveDays } from "./holidays.ts";
import { entitledDays, LEAVE_TYPES, type LeaveType } from "./leave-policy.ts";
import { parseRinggit, ringgitOf } from "./money.ts";
import { parseNote } from "./note.ts";
import type { State } from "./states.ts";

/** How a change arrived: through an agent's MCP token, or from a person signed in to the web app. */
export type Channel = "agent" | "browser";
export type RequestStatus = "draft" | "submitted" | "approved" | "rejected" | "discarded";
export type Action = "draft" | "edit" | "submit" | "withdraw" | "approve" | "reject" | "discard";

/** Who is asking. Always built from verified credentials, never from anything the caller sends. */
export interface Actor {
  readonly employeeId: string;
  readonly companyId: string;
  readonly channel: Channel;
}

export interface LeaveInput {
  readonly leaveType: LeaveType;
  readonly startDate: string;
  readonly endDate: string;
  readonly note?: string;
}

export interface ClaimInput {
  readonly category: ExpenseCategory;
  /** The day the money was spent. */
  readonly spentOn: string;
  /** In ringgit, such as "45.90". */
  readonly amount: string;
  /** What it was for. A claim has no receipt, so this is all the manager has to go on. */
  readonly note: string;
}

/** The days and holidays are worked out by the server when the request is saved. */
interface LeaveDetails extends LeaveDays {
  readonly kind: "leave";
  readonly leaveType: LeaveType;
  readonly startDate: string;
  readonly endDate: string;
}

interface ClaimDetails {
  readonly kind: "claim";
  readonly category: ExpenseCategory;
  readonly spentOn: string;
  readonly amountSen: number;
}

/** What every request has, whatever it asks for. */
interface RequestBase {
  readonly id: string;
  readonly employeeId: string;
  readonly employeeName: string;
  readonly status: RequestStatus;
  readonly version: number;
  readonly note: string;
  readonly noteChannel: Channel;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type LeaveRequest = RequestBase & LeaveDetails;
export type ExpenseClaim = RequestBase & ClaimDetails;
export type AnyRequest = LeaveRequest | ExpenseClaim;

export interface LeaveBalance {
  readonly leaveType: LeaveType;
  readonly year: number;
  readonly entitled: number;
  /** Days in approved requests. */
  readonly approved: number;
  /** Days in submitted requests, which are held until a manager decides. */
  readonly held: number;
  readonly available: number;
}

export interface AuditEvent {
  readonly version: number;
  readonly action: Action;
  readonly actorId: string;
  readonly actorName: string;
  readonly channel: Channel;
  readonly fromStatus: RequestStatus | null;
  readonly toStatus: RequestStatus;
  readonly reason: string | null;
  /** What the request said at this version. */
  readonly snapshot: (LeaveDetails | ClaimDetails) & { readonly note: string };
  readonly at: string;
}

export type Decision =
  { readonly outcome: "approve" } | { readonly outcome: "reject"; readonly reason: string };

interface Employee {
  readonly role: "employee" | "manager";
  readonly employmentStart: string;
  /** Where they work. */
  readonly state: State;
}

interface Change {
  readonly action: Action;
  readonly toStatus: RequestStatus;
  readonly reason?: string;
  readonly decidedBy?: string;
  /** New content, when the change is an edit, or submits leave with its holidays looked up again. */
  readonly content?: Content;
  /** An extra condition the database checks in the same statement as the write. */
  readonly guard?: { readonly sql: string; readonly params: readonly (string | number)[] };
}

type Content = (LeaveDetails | ClaimDetails) & { readonly note: string };

/**
 * A new draft is refused once a person has this many. A draft holds no days, so nothing else would
 * stop an agent stuck in a loop from piling them up.
 */
export const MAX_DRAFTS = 50;

/** LeaveDetails or ClaimDetails as JSON, for a query with DETAILS_JOINS. */
const DETAILS = `
  CASE WHEN c.request_id IS NULL
    THEN json_object('kind', 'leave', 'leaveType', l.leave_type, 'startDate', l.start_date,
      'endDate', l.end_date, 'days', l.days, 'holidays', json(l.holidays))
    ELSE json_object('kind', 'claim', 'category', c.category, 'spentOn', c.spent_on,
      'amountSen', c.amount_sen)
  END`;
const DETAILS_JOINS = `
  LEFT JOIN leave_details l ON l.request_id = r.id
  LEFT JOIN claim_details c ON c.request_id = r.id`;

const SELECT_REQUEST = `
  SELECT r.id, r.employee_id AS employeeId, e.name AS employeeName, r.status, r.version,
    r.note, r.note_channel AS noteChannel, r.created_at AS createdAt, r.updated_at AS updatedAt,
    ${DETAILS} AS details
  FROM requests r
  JOIN employees e ON e.id = r.employee_id
  ${DETAILS_JOINS}`;

type RequestRow = RequestBase & { readonly details: string };

function requestOf({ details, ...base }: RequestRow): AnyRequest {
  return { ...base, ...(JSON.parse(details) as LeaveDetails | ClaimDetails) };
}

/** Days in an employee's requests that count against a year's balance. Submitted days are held. */
const USED_DAYS = `
  SELECT coalesce(sum(d.days), 0)
  FROM requests r JOIN leave_details d ON d.request_id = r.id
  WHERE r.employee_id = ? AND d.leave_type = ? AND substr(d.start_date, 1, 4) = ?
    AND r.status IN ('submitted', 'approved')`;

const OVERLAPPING_LEAVE = `
  SELECT 1
  FROM requests r JOIN leave_details d ON d.request_id = r.id
  WHERE r.employee_id = ? AND r.status IN ('submitted', 'approved')
    AND d.start_date <= ? AND d.end_date >= ?`;

export class RequestService {
  readonly #db: D1Database;
  readonly #now: () => Date;

  constructor(db: D1Database, now: () => Date = () => new Date()) {
    this.#db = db;
    this.#now = now;
  }

  async balance(actor: Actor, leaveType: LeaveType, year: number): Promise<LeaveBalance> {
    const employee = await this.#employee(actor);
    const { results } = await this.#db
      .prepare(
        `SELECT r.status, sum(d.days) AS days
         FROM requests r JOIN leave_details d ON d.request_id = r.id
         WHERE r.employee_id = ? AND d.leave_type = ? AND substr(d.start_date, 1, 4) = ?
           AND r.status IN ('submitted', 'approved')
         GROUP BY r.status`,
      )
      .bind(actor.employeeId, leaveType, String(year))
      .all<{ status: RequestStatus; days: number }>();
    const daysIn = (status: RequestStatus) => results.find((r) => r.status === status)?.days ?? 0;
    const entitled = entitledDays(leaveType, employee.employmentStart, year);
    const approved = daysIn("approved");
    const held = daysIn("submitted");
    return { leaveType, year, entitled, approved, held, available: entitled - approved - held };
  }

  /** The actor's own requests, newest first. Discarded drafts are left out. */
  async listOwn(actor: Actor): Promise<AnyRequest[]> {
    const { results } = await this.#db
      .prepare(
        `${SELECT_REQUEST} WHERE r.employee_id = ? AND r.company_id = ? AND r.status <> 'discarded'
         ORDER BY r.created_at DESC, r.id`,
      )
      .bind(actor.employeeId, actor.companyId)
      .all<RequestRow>();
    return results.map(requestOf);
  }

  /** Requests waiting for this manager, oldest first. Their own are left out: they can't decide them. */
  async listToDecide(actor: Actor): Promise<AnyRequest[]> {
    await this.#requireManager(actor);
    const { results } = await this.#db
      .prepare(
        `${SELECT_REQUEST} WHERE r.company_id = ? AND r.status = 'submitted' AND r.employee_id <> ?
         ORDER BY r.updated_at, r.id`,
      )
      .bind(actor.companyId, actor.employeeId)
      .all<RequestRow>();
    return results.map(requestOf);
  }

  /**
   * One request. An employee sees their own. A manager in the browser also sees the company's, once
   * submitted. Anything else is "not found", so an ID reveals nothing.
   */
  async get(actor: Actor, id: string): Promise<AnyRequest> {
    const row = await this.#db
      .prepare(`${SELECT_REQUEST} WHERE r.id = ? AND r.company_id = ?`)
      .bind(id, actor.companyId)
      .first<RequestRow>();
    const request = row && requestOf(row);
    if (
      request &&
      (request.employeeId === actor.employeeId || (await this.#canReview(actor, request)))
    ) {
      return request;
    }
    throw new RequestError("not_found", "There is no request with that ID.");
  }

  /** The request's log. Its owner gets all of it. A manager gets only what #canReview would show. */
  async history(actor: Actor, id: string): Promise<AuditEvent[]> {
    const request = await this.get(actor, id);
    // A draft is its owner's alone, and that covers what it said before it was submitted.
    const isOwner = request.employeeId === actor.employeeId;
    const visible = isOwner ? "" : "AND a.to_status NOT IN ('draft', 'discarded')";
    const { results } = await this.#db
      .prepare(
        `SELECT a.version, a.action, a.actor_id AS actorId, e.name AS actorName, a.channel,
           a.from_status AS fromStatus, a.to_status AS toStatus, a.reason, a.snapshot, a.at
         FROM audit_events a JOIN employees e ON e.id = a.actor_id
         WHERE a.request_id = ? ${visible} ORDER BY a.version`,
      )
      .bind(id)
      .all<Omit<AuditEvent, "snapshot"> & { snapshot: string }>();
    return results.map((event) => ({ ...event, snapshot: JSON.parse(event.snapshot) }));
  }

  /**
   * Other claims in the company for the same amount on the same day, which may be the same expense.
   * Only for a manager while they can decide this one: it would tell anyone else what their
   * colleagues claimed. Only claims that are waiting or approved, because no other can be paid.
   */
  async possibleDuplicates(actor: Actor, id: string): Promise<ExpenseClaim[]> {
    const request = await this.get(actor, id);
    const isOwner = request.employeeId === actor.employeeId;
    if (request.kind !== "claim" || request.status !== "submitted" || isOwner) return [];
    const { results } = await this.#db
      .prepare(
        `${SELECT_REQUEST} WHERE r.company_id = ? AND r.id <> ? AND c.spent_on = ?
           AND c.amount_sen = ? AND r.status IN ('submitted', 'approved')
         ORDER BY r.created_at, r.id`,
      )
      .bind(actor.companyId, id, request.spentOn, request.amountSen)
      .all<RequestRow>();
    return results.map((row) => requestOf(row) as ExpenseClaim);
  }

  /** Saves a leave draft. Saving and discarding drafts are the only changes an agent can make. */
  async draftLeave(actor: Actor, input: LeaveInput): Promise<LeaveRequest> {
    const content = this.#parseLeave(await this.#employee(actor), input);
    return (await this.#draft(actor, content)) as LeaveRequest;
  }

  /** Saves a draft expense claim. */
  async draftClaim(actor: Actor, input: ClaimInput): Promise<ExpenseClaim> {
    const content = this.#parseClaim(await this.#employee(actor), input);
    return (await this.#draft(actor, content)) as ExpenseClaim;
  }

  async #draft(actor: Actor, content: Content): Promise<AnyRequest> {
    // shortcut: counted before the write, so drafts saved at the same moment can pass the cap by a
    // few. Move the count into the INSERT if the cap ever has to be exact.
    const drafts = await this.#db
      .prepare("SELECT count(*) AS drafts FROM requests WHERE employee_id = ? AND status = 'draft'")
      .bind(actor.employeeId)
      .first<number>("drafts");
    if ((drafts as number) >= MAX_DRAFTS) {
      throw new RequestError(
        "too_many_drafts",
        `You already have ${MAX_DRAFTS} drafts. Discard some before saving another.`,
      );
    }
    const id = crypto.randomUUID();
    const eventId = crypto.randomUUID();
    const at = this.#now().toISOString();
    await this.#db.batch([
      this.#db
        .prepare(
          `INSERT INTO requests (id, company_id, employee_id, status, version, last_event_id, note,
             note_channel, created_at, updated_at)
           VALUES (?, ?, ?, 'draft', 1, ?, ?, ?, ?, ?)`,
        )
        .bind(id, actor.companyId, actor.employeeId, eventId, content.note, actor.channel, at, at),
      this.#insertDetails(id, content),
      this.#auditStatement(actor, id, eventId, "draft", null),
    ]);
    return this.get(actor, id);
  }

  /** Changes a draft, or a rejected request, which becomes a draft again. */
  async editLeave(
    actor: Actor,
    id: string,
    version: number,
    input: LeaveInput,
  ): Promise<AnyRequest> {
    const request = await this.#ownToEdit(actor, id, version, "leave");
    const content = this.#parseLeave(await this.#employee(actor), input);
    return this.#change(actor, request, { action: "edit", toStatus: "draft", content });
  }

  /** The same for an expense claim. */
  async editClaim(
    actor: Actor,
    id: string,
    version: number,
    input: ClaimInput,
  ): Promise<AnyRequest> {
    const request = await this.#ownToEdit(actor, id, version, "claim");
    const content = this.#parseClaim(await this.#employee(actor), input);
    return this.#change(actor, request, { action: "edit", toStatus: "draft", content });
  }

  /** Sends a draft to the managers. Leave holds its days from then on. */
  async submit(actor: Actor, id: string, version: number): Promise<AnyRequest> {
    requireBrowser(actor);
    const request = await this.#own(actor, id, version, ["draft"]);
    const employee = await this.#employee(actor);
    // A draft can sit until its dates are no longer allowed, so they're checked again.
    if (request.kind === "claim") {
      this.#parseClaim(employee, { ...request, amount: ringgitOf(request.amountSen) });
      return this.#change(actor, request, { action: "submit", toStatus: "submitted" });
    }
    const { leaveType, startDate, endDate, days } = request;
    const content = this.#parseLeave(employee, request);
    if (content.days !== days) {
      throw new RequestError(
        "invalid_input",
        `This draft says ${days} working days, but its dates now have ${content.days}, because the public holidays have changed. Edit and save it, then submit it.`,
      );
    }
    const year = yearOf(startDate);
    const entitled = entitledDays(leaveType, employee.employmentStart, year);
    // Checked inside the write, so two requests submitted at once can't both take the last days.
    return this.#change(actor, request, {
      action: "submit",
      toStatus: "submitted",
      // The same number of days can come from other holidays, or from a list that is new.
      content,
      guard: {
        sql: `NOT EXISTS (${OVERLAPPING_LEAVE}) AND (${USED_DAYS}) + ? <= ?`,
        params: [
          ...[actor.employeeId, endDate, startDate],
          ...[actor.employeeId, leaveType, String(year)],
          ...[days, entitled],
        ],
      },
    });
  }

  /** Takes a submitted request back to draft, which releases any leave days. */
  async withdraw(actor: Actor, id: string, version: number): Promise<AnyRequest> {
    requireBrowser(actor);
    const request = await this.#own(actor, id, version, ["submitted"]);
    return this.#change(actor, request, { action: "withdraw", toStatus: "draft" });
  }

  /** Drops a request that isn't waiting for, or past, a decision. Its history is kept. */
  async discard(actor: Actor, id: string, version: number): Promise<void> {
    // An agent may only drop a draft. A rejection is for the person to deal with.
    const from: RequestStatus[] = actor.channel === "agent" ? ["draft"] : ["draft", "rejected"];
    const request = await this.#own(actor, id, version, from);
    await this.#change(actor, request, { action: "discard", toStatus: "discarded" });
  }

  /** Approves or rejects the exact version of the request that the manager was shown. */
  async decide(actor: Actor, id: string, version: number, decision: Decision): Promise<AnyRequest> {
    await this.#requireManager(actor);
    const request = await this.get(actor, id);
    if (request.employeeId === actor.employeeId) {
      throw new RequestError("own_request", "You can't approve or reject your own request.");
    }
    requireCurrent(request, version, ["submitted"]);
    if (decision.outcome === "approve") {
      return this.#change(actor, request, {
        action: "approve",
        toStatus: "approved",
        decidedBy: actor.employeeId,
      });
    }
    // Checked by name, so a value that is neither can't be saved as a rejection.
    if (decision.outcome !== "reject") {
      throw new RequestError("invalid_input", 'The outcome must be "approve" or "reject".');
    }
    const reason = parseNote(decision.reason, "The reason");
    if (reason === "") {
      throw new RequestError("invalid_input", "Give a reason for rejecting the request.");
    }
    return this.#change(actor, request, {
      action: "reject",
      toStatus: "rejected",
      decidedBy: actor.employeeId,
      reason,
    });
  }

  /**
   * Writes the next version of a request together with its audit event, in one transaction. The
   * version in the WHERE clause is what makes a change apply only to what the caller saw: if anyone
   * changed the request first, nothing is written.
   */
  async #change(actor: Actor, seen: AnyRequest, change: Change): Promise<AnyRequest> {
    const eventId = crypto.randomUUID();
    const { content, guard } = change;
    const [update] = await this.#db.batch([
      this.#db
        .prepare(
          `UPDATE requests
           SET status = ?, version = version + 1, last_event_id = ?, decided_by = ?, updated_at = ?,
             note = ?, note_channel = ?
           WHERE id = ? AND version = ? ${guard ? `AND ${guard.sql}` : ""}`,
        )
        .bind(
          change.toStatus,
          eventId,
          change.decidedBy ?? null,
          this.#now().toISOString(),
          content?.note ?? seen.note,
          content && content.note !== seen.note ? actor.channel : seen.noteChannel,
          seen.id,
          seen.version,
          ...(guard?.params ?? []),
        ),
      ...(content ? [this.#updateDetails(seen.id, eventId, content)] : []),
      this.#auditStatement(actor, seen.id, eventId, change.action, seen.status, change.reason),
    ]);
    if (update?.meta.changes === 0) throw await this.#refusal(actor, seen);
    const after = await this.#db
      .prepare(`${SELECT_REQUEST} WHERE r.id = ?`)
      .bind(seen.id)
      .first<RequestRow>();
    return requestOf(after as RequestRow);
  }

  #insertDetails(id: string, content: Content): D1PreparedStatement {
    return content.kind === "leave"
      ? this.#db
          .prepare(
            `INSERT INTO leave_details (request_id, leave_type, start_date, end_date, days, holidays)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            content.leaveType,
            content.startDate,
            content.endDate,
            content.days,
            holidaysJson(content),
          )
      : this.#db
          .prepare(
            `INSERT INTO claim_details (request_id, category, spent_on, amount_sen)
             VALUES (?, ?, ?, ?)`,
          )
          .bind(id, content.category, content.spentOn, content.amountSen);
  }

  /** Goes with the change identified by eventId. If that wasn't written, neither is this. */
  #updateDetails(id: string, eventId: string, content: Content): D1PreparedStatement {
    const where = "request_id = (SELECT id FROM requests WHERE id = ? AND last_event_id = ?)";
    return content.kind === "leave"
      ? this.#db
          .prepare(
            `UPDATE leave_details
             SET leave_type = ?, start_date = ?, end_date = ?, days = ?, holidays = ?
             WHERE ${where}`,
          )
          .bind(
            content.leaveType,
            content.startDate,
            content.endDate,
            content.days,
            holidaysJson(content),
            id,
            eventId,
          )
      : this.#db
          .prepare(
            `UPDATE claim_details SET category = ?, spent_on = ?, amount_sen = ? WHERE ${where}`,
          )
          .bind(content.category, content.spentOn, content.amountSen, id, eventId);
  }

  /** Logs the change identified by eventId. If that change wasn't written, this writes nothing. */
  #auditStatement(
    actor: Actor,
    id: string,
    eventId: string,
    action: Action,
    fromStatus: RequestStatus | null,
    reason?: string,
  ): D1PreparedStatement {
    return this.#db
      .prepare(
        `INSERT INTO audit_events (id, request_id, version, actor_id, channel, action, from_status,
           to_status, reason, snapshot, at)
         SELECT r.last_event_id, r.id, r.version, ?, ?, ?, ?, r.status, ?,
           json_set(${DETAILS}, '$.note', r.note), r.updated_at
         FROM requests r ${DETAILS_JOINS}
         WHERE r.id = ? AND r.last_event_id = ?`,
      )
      .bind(actor.employeeId, actor.channel, action, fromStatus, reason ?? null, id, eventId);
  }

  /** Works out why a write matched nothing: the request moved on, or submitting it broke a rule. */
  async #refusal(actor: Actor, seen: AnyRequest): Promise<RequestError> {
    const current = await this.#db
      .prepare("SELECT version FROM requests WHERE id = ?")
      .bind(seen.id)
      .first<{ version: number }>();
    // Only submitting leave has rules inside the write.
    if (seen.kind === "claim" || current?.version !== seen.version) return staleVersion();
    const overlap = await this.#db
      .prepare(OVERLAPPING_LEAVE)
      .bind(actor.employeeId, seen.endDate, seen.startDate)
      .first();
    if (overlap) {
      return new RequestError(
        "overlapping_leave",
        "These dates overlap leave you have already submitted or had approved.",
      );
    }
    const year = yearOf(seen.startDate);
    const { available } = await this.balance(actor, seen.leaveType, year);
    return new RequestError(
      "insufficient_balance",
      `This needs ${seen.days} days of ${seen.leaveType} leave, and ${available} are available for ${year}.`,
    );
  }

  /** Checks leave dates and works out the working days. The caller never supplies the day count. */
  #parseLeave(employee: Employee, input: LeaveInput): Content & LeaveDetails {
    if (!LEAVE_TYPES.includes(input.leaveType)) {
      throw new RequestError(
        "invalid_input",
        `The leave type must be one of: ${LEAVE_TYPES.join(", ")}.`,
      );
    }
    const startDate = parseDate(input.startDate, "The start date");
    const endDate = parseDate(input.endDate, "The end date");
    const today = malaysiaDateOf(this.#now());
    const problem = leaveDateProblem(input.leaveType, startDate, endDate, employee, today);
    if (problem) throw new RequestError("invalid_input", problem);
    const { days, holidays } = leaveDays(employee.state, startDate, endDate);
    if (days === 0) {
      const names = holidays?.map(({ date, name }) => `${name} (${date})`).join(", ");
      throw new RequestError(
        "invalid_input",
        names
          ? `Those dates have no working days, so they need no leave. Public holidays: ${names}.`
          : "Those dates are all on a weekend, so they need no leave.",
      );
    }
    const note = parseNote(input.note ?? "", "The note");
    return { kind: "leave", leaveType: input.leaveType, startDate, endDate, days, holidays, note };
  }

  #parseClaim(employee: Employee, input: ClaimInput): Content & ClaimDetails {
    const { category } = input;
    if (!EXPENSE_CATEGORIES.includes(category)) {
      throw new RequestError(
        "invalid_input",
        `The category must be one of: ${EXPENSE_CATEGORIES.join(", ")}.`,
      );
    }
    const spentOn = parseDate(input.spentOn, "The date");
    const amountSen = parseRinggit(input.amount, "The amount");
    const today = malaysiaDateOf(this.#now());
    const problem = claimProblem({ amountSen, spentOn }, employee.employmentStart, today);
    if (problem) throw new RequestError("invalid_input", problem);
    const note = parseNote(input.note, "The note");
    if (note === "") throw new RequestError("invalid_input", "Say what the money was for.");
    return { kind: "claim", category, spentOn, amountSen, note };
  }

  async #employee(actor: Actor): Promise<Employee> {
    const employee = await this.#db
      .prepare(
        `SELECT role, employment_start AS employmentStart, state FROM employees
         WHERE id = ? AND company_id = ?`,
      )
      .bind(actor.employeeId, actor.companyId)
      .first<Employee>();
    if (!employee) throw new RequestError("not_found", "You aren't an employee of this company.");
    return employee;
  }

  async #requireManager(actor: Actor): Promise<void> {
    requireBrowser(actor);
    const { role } = await this.#employee(actor);
    if (role !== "manager") {
      throw new RequestError("manager_only", "Only a manager can review requests.");
    }
  }

  async #canReview(actor: Actor, request: AnyRequest): Promise<boolean> {
    if (actor.channel !== "browser") return false;
    if (request.status === "draft" || request.status === "discarded") return false;
    return (await this.#employee(actor)).role === "manager";
  }

  async #ownToEdit(
    actor: Actor,
    id: string,
    version: number,
    kind: AnyRequest["kind"],
  ): Promise<AnyRequest> {
    requireBrowser(actor);
    const request = await this.#own(actor, id, version, ["draft", "rejected"]);
    if (request.kind !== kind) {
      throw new RequestError("invalid_input", "Leave can't be turned into a claim, or back.");
    }
    return request;
  }

  async #own(
    actor: Actor,
    id: string,
    version: number,
    from: readonly RequestStatus[],
  ): Promise<AnyRequest> {
    const request = await this.get(actor, id);
    if (request.employeeId !== actor.employeeId) {
      throw new RequestError("not_found", "You have no request with that ID.");
    }
    requireCurrent(request, version, from);
    return request;
  }
}

function holidaysJson({ holidays }: LeaveDetails): string | null {
  return holidays && JSON.stringify(holidays);
}

function requireBrowser(actor: Actor): void {
  if (actor.channel !== "browser") {
    throw new RequestError(
      "browser_only",
      "An agent can only save or discard drafts. A person must do this in the web app.",
    );
  }
}

function requireCurrent(
  request: AnyRequest,
  version: number,
  from: readonly RequestStatus[],
): void {
  if (request.version !== version) throw staleVersion();
  if (!from.includes(request.status)) {
    throw new RequestError(
      "wrong_status",
      `This request is ${request.status}, so it can't do that.`,
    );
  }
}

function staleVersion(): RequestError {
  return new RequestError(
    "stale_version",
    "This request changed after you opened it. Reload it and check it again.",
  );
}

function leaveDateProblem(
  leaveType: LeaveType,
  startDate: string,
  endDate: string,
  employee: Employee,
  today: string,
): string | undefined {
  if (endDate < startDate) return "The end date is before the start date.";
  if (yearOf(startDate) !== yearOf(endDate)) {
    return "Leave can't cross into a new year. Make one request for each year.";
  }
  if (startDate < employee.employmentStart) return "Leave can't start before the job did.";
  if (leaveType === "annual" && startDate < today) {
    return `Annual leave can't start in the past. Today is ${today}.`;
  }
  return undefined;
}
