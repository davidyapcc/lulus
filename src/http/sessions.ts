import type { D1Database } from "@cloudflare/workers-types";
import type { Actor } from "../core/requests.ts";
import type { State } from "../core/states.ts";
import { randomToken, sha256 } from "./crypto.ts";

/** `__Host-` makes browsers insist on Secure, Path=/ and no Domain, so no other site can set it. */
const COOKIE = "__Host-lulus-session";

/** A working day. Someone who can approve leave shouldn't stay signed in for weeks. */
export const SESSION_HOURS = 12;

/** A person signed in to the web app. */
export interface Session {
  readonly actor: Actor & { readonly channel: "browser" };
  readonly name: string;
  readonly role: "employee" | "manager";
  readonly companyName: string;
  /** Where they work. */
  readonly state: State;
  /** When this demo company is deleted, or null for a company that isn't a demo. */
  readonly demoEndsAt: string | null;
}

/** Signs an employee in. Returns the cookie to set. */
export async function startSession(
  db: D1Database,
  employeeId: string,
  now: Date,
  endsAt = new Date(now.getTime() + SESSION_HOURS * 3_600_000),
): Promise<string> {
  const token = randomToken();
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now.toISOString()),
    db
      .prepare("INSERT INTO sessions (token_hash, employee_id, expires_at) VALUES (?, ?, ?)")
      .bind(await sha256(token), employeeId, endsAt.toISOString()),
  ]);
  // Lax, not Strict, so that opening a review link from a chat app finds the person signed in.
  return cookie(COOKIE, token, Math.floor((endsAt.getTime() - now.getTime()) / 1000));
}

/** Who a request comes from, or undefined when nobody is signed in. */
export async function readSession(
  db: D1Database,
  request: Request,
  now: Date,
): Promise<Session | undefined> {
  const token = readCookie(request, COOKIE);
  if (!token) return undefined;
  const row = await db
    .prepare(
      `SELECT e.id AS employeeId, e.company_id AS companyId, e.name, e.role, e.state,
         c.name AS companyName, c.expires_at AS demoEndsAt
       FROM sessions s
       JOIN employees e ON e.id = s.employee_id
       JOIN companies c ON c.id = e.company_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .bind(await sha256(token), now.toISOString())
    .first<Omit<Session, "actor"> & { employeeId: string; companyId: string }>();
  if (!row) return undefined;
  const { employeeId, companyId, ...profile } = row;
  return { actor: { employeeId, companyId, channel: "browser" }, ...profile };
}

/**
 * Makes a visitor's session belong to someone else in the same demo company. In any other company it
 * changes nothing, and it says whether it did.
 */
export async function switchDemoPerson(
  db: D1Database,
  request: Request,
  employeeId: string,
): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `UPDATE sessions SET employee_id = ?1
       WHERE token_hash = ?2 AND EXISTS (
         SELECT 1 FROM employees target
         JOIN employees current ON current.company_id = target.company_id
         JOIN companies c ON c.id = target.company_id
         WHERE target.id = ?1 AND current.id = sessions.employee_id AND c.expires_at IS NOT NULL
       )`,
    )
    .bind(employeeId, await sha256(readCookie(request, COOKIE)))
    .run();
  return meta.changes > 0;
}

/** Signs out. Returns the cookie that clears the browser's copy. */
export async function endSession(db: D1Database, request: Request): Promise<string> {
  await db
    .prepare("DELETE FROM sessions WHERE token_hash = ?")
    .bind(await sha256(readCookie(request, COOKIE)))
    .run();
  return cookie(COOKIE, "", 0);
}

/** A cookie that page scripts can't read. */
export function cookie(name: string, value: string, maxAgeSeconds: number): string {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

/** A cookie's value, or "" when the browser didn't send it. */
export function readCookie(request: Request, name: string): string {
  const pairs = (request.headers.get("cookie") ?? "").split("; ");
  const pair = pairs.find((each) => each.startsWith(`${name}=`)) ?? "";
  return pair.slice(name.length + 1);
}
