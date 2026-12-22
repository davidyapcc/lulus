// A real local D1 (workerd's SQLite) with the migrations applied, plus a small made-up company.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { D1Database } from "@cloudflare/workers-types";
import { getPlatformProxy, unstable_splitSqlQuery as splitSql } from "wrangler";
import { type Actor, type LeaveInput, RequestService } from "../src/core/requests.ts";

const MIGRATIONS_DIR = new URL("../migrations/", import.meta.url);

/** Tuesday 22 December 2026, 10:00 in Malaysia. */
export const NOW = new Date("2026-12-22T02:00:00Z");

export interface TestDb {
  readonly db: D1Database;
  readonly dispose: () => Promise<void>;
}

export async function openTestDb(): Promise<TestDb> {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    // In memory, so every test file starts empty.
    persist: false,
    remoteBindings: false,
  });
  const db = proxy.env.DB;
  for (const file of readdirSync(MIGRATIONS_DIR).sort()) {
    const statements = splitSql(readFileSync(new URL(file, MIGRATIONS_DIR), "utf8"));
    await db.batch(statements.map((statement) => db.prepare(statement)));
  }
  return { db, dispose: () => proxy.dispose() };
}

export interface TestCompany {
  readonly companyId: string;
  /** Joined 1 March 2024: 12 annual and 18 sick days for 2026 and 2027. */
  readonly aina: Actor;
  /** The same person, through an agent. */
  readonly ainaAgent: Actor;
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
    { name: "Bala", role: "employee", start: "2026-06-15" },
    { name: "Mei", role: "manager", start: "2020-01-01" },
    { name: "Omar", role: "manager", start: "2019-05-01" },
  ].map((person) => ({ ...person, id: crypto.randomUUID() }));
  await db.batch([
    db
      .prepare("INSERT INTO companies (id, name, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .bind(companyId, "Kedai Contoh", NOW.toISOString(), expiresAt),
    ...people.map(({ id, name, role, start }) =>
      db
        .prepare(
          "INSERT INTO employees (id, company_id, name, role, employment_start) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(id, companyId, name, role, start),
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

/** Monday to Wednesday, 3 working days. */
export const THREE_DAYS: LeaveInput = {
  leaveType: "annual",
  startDate: "2027-01-04",
  endDate: "2027-01-06",
  note: "Family trip",
};

export function serviceAt(db: D1Database, now: Date = NOW): RequestService {
  return new RequestService(db, () => now);
}
