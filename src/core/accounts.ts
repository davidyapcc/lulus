import type { D1Database } from "@cloudflare/workers-types";
import type { Actor } from "./requests.ts";

/** How an agent's token says who it acts for. */
export type Identity =
  | { readonly githubId: number }
  /** A visitor's agent, connected from their demo company without an account. */
  | { readonly demoEmployeeId: string };

/** The employee behind an identity, or null when an account isn't linked or a demo has ended. */
export function findEmployee(
  db: D1Database,
  identity: Identity,
  now: Date,
): Promise<Omit<Actor, "channel"> | null> {
  const select = `SELECT e.id AS employeeId, e.company_id AS companyId
    FROM employees e JOIN companies c ON c.id = e.company_id`;
  const statement =
    "githubId" in identity
      ? db.prepare(`${select} WHERE e.github_id = ?`).bind(identity.githubId)
      : db
          .prepare(`${select} WHERE e.id = ? AND c.expires_at > ?`)
          .bind(identity.demoEmployeeId, now.toISOString());
  return statement.first();
}
