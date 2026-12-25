// A real local D1 (workerd's SQLite) with the migrations applied, plus a small made-up company.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { D1Database, KVNamespace } from "@cloudflare/workers-types";
import { getPlatformProxy, unstable_splitSqlQuery as splitSql } from "wrangler";
import {
  type Actor,
  type ClaimInput,
  type LeaveInput,
  RequestService,
} from "../src/core/requests.ts";

const MIGRATIONS_DIR = new URL("../migrations/", import.meta.url);

/** Tuesday 22 December 2026, 10:00 in Malaysia. */
export const NOW = new Date("2026-12-22T02:00:00Z");

export interface TestDb {
  readonly db: D1Database;
  readonly kv: KVNamespace;
  readonly dispose: () => Promise<void>;
}

/** In memory by default, so every test file starts empty. */
export async function openTestDb(persist: false | { path: string } = false): Promise<TestDb> {
  const proxy = await getPlatformProxy<{ DB: D1Database; OAUTH_KV: KVNamespace }>({
    configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    persist,
    remoteBindings: false,
  });
  const db = proxy.env.DB;
  for (const file of readdirSync(MIGRATIONS_DIR).sort()) {
    const statements = splitSql(readFileSync(new URL(file, MIGRATIONS_DIR), "utf8"));
    await db.batch(statements.map((statement) => db.prepare(statement)));
  }
  return { db, kv: proxy.env.OAUTH_KV, dispose: () => proxy.dispose() };
}

export interface TestCompany {
  readonly companyId: string;
  /** Joined 1 March 2024: 12 annual and 18 sick days for 2026 and 2027. */
  readonly aina: Actor;
  /** The same person, through an agent. */
  readonly ainaAgent: Actor;
  /** Works in Kelantan, where the weekend is Friday and Saturday. Everyone else is in Kuala Lumpur. */
  readonly bala: Actor;
  /** Managers. */
  readonly mei: Actor;
  readonly omar: Actor;
}

/** Adds a company with fresh IDs, so tests can share one database. */
export async function addCompany(
  db: D1Database,
  expiresAt: string | null = null,
): Promise<TestCompany> {
  const companyId = crypto.randomUUID();
  const people = [
    { name: "Aina", role: "employee", start: "2024-03-01" },
    { name: "Bala", role: "employee", start: "2026-06-15", state: "Kelantan" },
    { name: "Mei", role: "manager", start: "2020-01-01" },
    { name: "Omar", role: "manager", start: "2019-05-01" },
  ].map((person) => ({ state: "Kuala Lumpur", ...person, id: crypto.randomUUID() }));
  await db.batch([
    db
      .prepare("INSERT INTO companies (id, name, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .bind(companyId, "Kedai Contoh", NOW.toISOString(), expiresAt),
    ...people.map(({ id, name, role, start, state }) =>
      db
        .prepare(
          `INSERT INTO employees (id, company_id, name, role, employment_start, state)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, companyId, name, role, start, state),
    ),
  ]);
  const actor = (name: string, channel: Actor["channel"] = "browser"): Actor => {
    const person = people.find((p) => p.name === name);
    if (!person) throw new Error(`No test employee called ${name}`);
    return { employeeId: person.id, companyId, channel };
  };
  return {
    companyId,
    aina: actor("Aina"),
    ainaAgent: actor("Aina", "agent"),
    bala: actor("Bala"),
    mei: actor("Mei"),
    omar: actor("Omar"),
  };
}

/** Monday to Wednesday, 3 working days with no public holiday. */
export const THREE_DAYS: LeaveInput = {
  leaveType: "annual",
  startDate: "2027-01-04",
  endDate: "2027-01-06",
  note: "Family trip",
};

/** RM 45.90, the day before NOW. */
export const LUNCH: ClaimInput = {
  category: "meals",
  spentOn: "2026-12-21",
  amount: "45.90",
  note: "Lunch with a supplier",
};

/** Lets a GitHub account sign in as an employee. Returns the account's new made-up ID. */
export async function linkGithub(db: D1Database, { employeeId }: Actor): Promise<number> {
  const githubId = crypto.getRandomValues(new Uint32Array(1))[0] as number;
  await db
    .prepare("UPDATE employees SET github_id = ? WHERE id = ?")
    .bind(githubId, employeeId)
    .run();
  return githubId;
}

export function serviceAt(db: D1Database, now: Date = NOW): RequestService {
  return new RequestService(db, () => now);
}
