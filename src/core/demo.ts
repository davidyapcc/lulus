// Demo companies: made-up, private to one visitor, and deleted after a day.
// See docs/adr/0005-demo-companies.md.
import type { D1Database } from "@cloudflare/workers-types";
import { malaysiaDateOf, yearOf } from "./dates.ts";
import { RequestError } from "./errors.ts";
import { leaveDays } from "./holidays.ts";
import { type Actor, type Channel, RequestService } from "./requests.ts";
import type { State } from "./states.ts";

export const DEMO_HOURS = 24;
/** Each demo costs database writes, and Cloudflare's free plan allows a fixed number a day. */
export const MAX_DEMOS = 300;
/** So one address can't take every place. A class or an office can share one, so it isn't tiny. */
export const MAX_DEMOS_PER_ADDRESS = 20;

const MS_PER_DAY = 86_400_000;
const MONDAY = 1;

export interface Demo {
  /** Aina, the employee a visitor starts as. */
  readonly employeeId: string;
  readonly endsAt: Date;
}

export async function createDemo(db: D1Database, now: Date, startedFrom: string): Promise<Demo> {
  const companyId = crypto.randomUUID();
  const [aina, bala, mei] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const endsAt = new Date(now.getTime() + DEMO_HOURS * 3_600_000);
  // Counts and adds in one statement, so demos that start at the same moment can't pass the limits.
  const { meta } = await db
    .prepare(
      `INSERT INTO companies (id, name, created_at, expires_at, started_from)
       SELECT ?1, ?2, ?3, ?4, ?5
       FROM (SELECT count(*) AS live, count(*) FILTER (WHERE started_from = ?5) AS from_here
             FROM companies WHERE expires_at > ?3)
       WHERE live < ?6 AND from_here < ?7`,
    )
    .bind(
      companyId,
      "Kedai Contoh",
      now.toISOString(),
      endsAt.toISOString(),
      startedFrom,
      MAX_DEMOS,
      MAX_DEMOS_PER_ADDRESS,
    )
    .run();
  if (meta.changes === 0) {
    throw new RequestError(
      "demo_full",
      "Too many demos are running, in total or from your network. Try again in a few hours.",
    );
  }
  const addEmployee = db.prepare(
    `INSERT INTO employees (id, company_id, name, role, employment_start, state)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  await db.batch([
    addEmployee.bind(aina, companyId, "Aina", "employee", "2024-03-01", "Kuala Lumpur"),
    addEmployee.bind(bala, companyId, "Bala", "employee", "2023-06-15", "Selangor"),
    addEmployee.bind(mei, companyId, "Mei", "manager", "2020-01-01", "Kuala Lumpur"),
  ]);

  // Both sides have something to do from the start, so a visitor doesn't need an agent to try it.
  const service = new RequestService(db, () => now);
  const as = (employeeId: string, channel: Channel): Actor => ({ employeeId, companyId, channel });
  await service.draftLeave(as(aina, "agent"), {
    leaveType: "annual",
    ...weekAhead(now, 5, "Kuala Lumpur"),
    note: "Family trip to Penang",
  });
  const draft = await service.draftLeave(as(bala, "agent"), {
    leaveType: "annual",
    ...weekAhead(now, 3, "Selangor"),
    note: "Cousin's wedding in Ipoh",
  });
  await service.submit(as(bala, "browser"), draft.id, draft.version);
  // Bala claimed this lunch himself and Mei approved it. Then his agent drafted it again and he
  // submitted that too, so Mei has a possible duplicate to look at.
  const lunch = {
    category: "meals",
    spentOn: malaysiaDateOf(new Date(now.getTime() - 3 * MS_PER_DAY)),
    amount: "86.40",
  } as const;
  const earlier = new RequestService(db, () => new Date(now.getTime() - 2 * MS_PER_DAY));
  const paid = await earlier.draftClaim(as(bala, "browser"), { ...lunch, note: "Supplier lunch" });
  const { version } = await earlier.submit(as(bala, "browser"), paid.id, paid.version);
  await earlier.decide(as(mei, "browser"), paid.id, version, { outcome: "approve" });
  const claim = await service.draftClaim(as(bala, "agent"), {
    ...lunch,
    note: "Lunch with a supplier in Shah Alam",
  });
  await service.submit(as(bala, "browser"), claim.id, claim.version);
  return { employeeId: aina, endsAt };
}

/** Deletes demos that have ended, with everything in them. */
export async function deleteEndedDemos(db: D1Database, now: Date): Promise<void> {
  const ended = "SELECT id FROM companies WHERE expires_at <= ?";
  const requests = `SELECT id FROM requests WHERE company_id IN (${ended})`;
  await db.batch(
    [
      `DELETE FROM sessions WHERE employee_id IN
         (SELECT id FROM employees WHERE company_id IN (${ended}))`,
      `DELETE FROM audit_events WHERE request_id IN (${requests})`,
      `DELETE FROM leave_details WHERE request_id IN (${requests})`,
      `DELETE FROM claim_details WHERE request_id IN (${requests})`,
      `DELETE FROM requests WHERE company_id IN (${ended})`,
      `DELETE FROM employees WHERE company_id IN (${ended})`,
      "DELETE FROM companies WHERE expires_at <= ?",
    ].map((sql) => db.prepare(sql).bind(now.toISOString())),
  );
}

/**
 * Monday to Wednesday, some weeks from now. A week later if those days would cross a year or have a
 * public holiday, so there are always 3 days to ask for.
 */
function weekAhead(now: Date, weeks: number, state: State): { startDate: string; endDate: string } {
  const today = Date.parse(malaysiaDateOf(now));
  const sinceMonday = (new Date(today).getUTCDay() - MONDAY + 7) % 7;
  const monday = today + (weeks * 7 - sinceMonday) * MS_PER_DAY;
  const text = (day: number) => new Date(day).toISOString().slice(0, 10);
  const [startDate, endDate] = [text(monday), text(monday + 2 * MS_PER_DAY)];
  const fits =
    yearOf(startDate) === yearOf(endDate) && leaveDays(state, startDate, endDate).days === 3;
  return fits ? { startDate, endDate } : weekAhead(now, weeks + 1, state);
}
