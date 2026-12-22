import type { D1Database } from "@cloudflare/workers-types";
import type { Actor } from "./requests.ts";

/** The employee a GitHub account signs in as, or null when it isn't linked to one. */
export function employeeForGithub(
  db: D1Database,
  githubId: number,
): Promise<Omit<Actor, "channel"> | null> {
  return db
    .prepare("SELECT id AS employeeId, company_id AS companyId FROM employees WHERE github_id = ?")
    .bind(githubId)
    .first();
}
