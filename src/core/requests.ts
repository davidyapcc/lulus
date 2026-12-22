// The one place a request is read or changed. Both the MCP server and the web API call this, so
// neither can skip a rule. See docs/adr/0001-approval-boundary.md.
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { malaysiaDateOf, parseDate, workingDays, yearOf } from "./dates.ts";
import { RequestError } from "./errors.ts";
import { entitledDays, LEAVE_TYPES, type LeaveType } from "./leave-policy.ts";
import { parseNote } from "./note.ts";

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

export interface LeaveRequest {
  readonly id: string;
  readonly employeeId: string;
  readonly employeeName: string;
  readonly status: RequestStatus;
  readonly version: number;
  readonly leaveType: LeaveType;
  readonly startDate: string;
  readonly endDate: string;
  readonly days: number;
  readonly note: string;
  readonly noteChannel: Channel;
  readonly createdAt: string;
  readonly updatedAt: string;
}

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
  readonly snapshot: Pick<LeaveRequest, "leaveType" | "startDate" | "endDate" | "days" | "note">;
  readonly at: string;
}

export type Decision =
  { readonly outcome: "approve" } | { readonly outcome: "reject"; readonly reason: string };

interface Employee {
  readonly role: "employee" | "manager";
  readonly employmentStart: string;
}

interface Change {
  readonly action: Action;
  readonly toStatus: RequestStatus;
  readonly reason?: string;
  readonly decidedBy?: string;
  /** New content, when the change is an edit. */
  readonly content?: LeaveContent;
  /** An extra condition the database checks in the same statement as the write. */
  readonly guard?: { readonly sql: string; readonly params: readonly (string | number)[] };
}

type LeaveContent = Required<LeaveInput> & { readonly days: number };

/**
 * A new draft is refused once a person has this many. A draft holds no days, so nothing else would
 * stop an agent stuck in a loop from piling them up.
 */
export const MAX_DRAFTS = 50;

const SELECT_REQUEST = `
  SELECT r.id, r.employee_id AS employeeId, e.name AS employeeName, r.status, r.version,
    d.leave_type AS leaveType, d.start_date AS startDate, d.end_date AS endDate, d.days,
    r.note, r.note_channel AS noteChannel, r.created_at AS createdAt, r.updated_at AS updatedAt
  FROM requests r
  JOIN employees e ON e.id = r.employee_id
  JOIN leave_details d ON d.request_id = r.id`;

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
  async listOwn(actor: Actor): Promise<LeaveRequest[]> {
    const { results } = await this.#db
      .prepare(
        `${SELECT_REQUEST} WHERE r.employee_id = ? AND r.company_id = ? AND r.status <> 'discarded'
         ORDER BY r.created_at DESC, r.id`,
      )
      .bind(actor.employeeId, actor.companyId)
      .all<LeaveRequest>();
    return results;
  }

  /** Requests waiting for this manager, oldest first. Their own are left out: they can't decide them. */
  async listToDecide(actor: Actor): Promise<LeaveRequest[]> {
    await this.#requireManager(actor);
    const { results } = await this.#db
      .prepare(
        `${SELECT_REQUEST} WHERE r.company_id = ? AND r.status = 'submitted' AND r.employee_id <> ?
         ORDER BY r.updated_at, r.id`,
      )
      .bind(actor.companyId, actor.employeeId)
      .all<LeaveRequest>();
    return results;
  }

  /**
   * One request. An employee sees their own. A manager in the browser also sees the company's, once
   * submitted. Anything else is "not found", so an ID reveals nothing.
   */
  async get(actor: Actor, id: string): Promise<LeaveRequest> {
    const request = await this.#db
      .prepare(`${SELECT_REQUEST} WHERE r.id = ? AND r.company_id = ?`)
      .bind(id, actor.companyId)
      .first<LeaveRequest>();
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

  /** Saves a draft. This and discarding one are the only changes an agent can make. */
  async draftLeave(actor: Actor, input: LeaveInput): Promise<LeaveRequest> {
    const content = this.#parseLeave(await this.#employee(actor), input);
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
      this.#db
        .prepare(
          `INSERT INTO leave_details (request_id, leave_type, start_date, end_date, days)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(id, content.leaveType, content.startDate, content.endDate, content.days),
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
  ): Promise<LeaveRequest> {
    requireBrowser(actor);
    const request = await this.#own(actor, id, version, ["draft", "rejected"]);
    const content = this.#parseLeave(await this.#employee(actor), input);
    return this.#change(actor, request, { action: "edit", toStatus: "draft", content });
  }

  /** Sends a draft to the managers and holds its days. */
  async submit(actor: Actor, id: string, version: number): Promise<LeaveRequest> {
    requireBrowser(actor);
    const request = await this.#own(actor, id, version, ["draft"]);
    const { leaveType, startDate, endDate, days } = request;
    const employee = await this.#employee(actor);
    // A draft can sit until its dates have passed, so they're checked again.
    this.#parseLeave(employee, request);
    const year = yearOf(startDate);
    const entitled = entitledDays(leaveType, employee.employmentStart, year);
    // Checked inside the write, so two requests submitted at once can't both take the last days.
    return this.#change(actor, request, {
      action: "submit",
      toStatus: "submitted",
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

  /** Takes a submitted request back to draft, which releases its days. */
  async withdraw(actor: Actor, id: string, version: number): Promise<LeaveRequest> {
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
  async decide(
    actor: Actor,
    id: string,
    version: number,
    decision: Decision,
  ): Promise<LeaveRequest> {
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
  async #change(actor: Actor, seen: LeaveRequest, change: Change): Promise<LeaveRequest> {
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
      .first<LeaveRequest>();
    return after as LeaveRequest;
  }

  #updateDetails(id: string, eventId: string, content: LeaveContent): D1PreparedStatement {
    return this.#db
      .prepare(
        `UPDATE leave_details SET leave_type = ?, start_date = ?, end_date = ?, days = ?
         WHERE request_id = (SELECT id FROM requests WHERE id = ? AND last_event_id = ?)`,
      )
      .bind(content.leaveType, content.startDate, content.endDate, content.days, id, eventId);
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
           json_object('leaveType', d.leave_type, 'startDate', d.start_date, 'endDate', d.end_date,
             'days', d.days, 'note', r.note),
           r.updated_at
         FROM requests r JOIN leave_details d ON d.request_id = r.id
         WHERE r.id = ? AND r.last_event_id = ?`,
      )
      .bind(actor.employeeId, actor.channel, action, fromStatus, reason ?? null, id, eventId);
  }

  /** Works out why a write matched nothing: the request moved on, or submitting it broke a rule. */
  async #refusal(actor: Actor, seen: LeaveRequest): Promise<RequestError> {
    const current = await this.#db
      .prepare("SELECT version FROM requests WHERE id = ?")
      .bind(seen.id)
      .first<{ version: number }>();
    if (current?.version !== seen.version) return staleVersion();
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
  #parseLeave(employee: Employee, input: LeaveInput): LeaveContent {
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
    const days = workingDays(startDate, endDate);
    if (days === 0) {
      throw new RequestError("invalid_input", "Those dates are all on a weekend.");
    }
    const note = parseNote(input.note ?? "", "The note");
    return { leaveType: input.leaveType, startDate, endDate, note, days };
  }

  async #employee(actor: Actor): Promise<Employee> {
    const employee = await this.#db
      .prepare(
        "SELECT role, employment_start AS employmentStart FROM employees WHERE id = ? AND company_id = ?",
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

  async #canReview(actor: Actor, request: LeaveRequest): Promise<boolean> {
    if (actor.channel !== "browser") return false;
    if (request.status === "draft" || request.status === "discarded") return false;
    return (await this.#employee(actor)).role === "manager";
  }

  async #own(
    actor: Actor,
    id: string,
    version: number,
    from: readonly RequestStatus[],
  ): Promise<LeaveRequest> {
    const request = await this.get(actor, id);
    if (request.employeeId !== actor.employeeId) {
      throw new RequestError("not_found", "You have no request with that ID.");
    }
    requireCurrent(request, version, from);
    return request;
  }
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
  request: LeaveRequest,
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
