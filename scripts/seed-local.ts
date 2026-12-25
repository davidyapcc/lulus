// Adds a made-up company to the local database and links your GitHub account to one of its people.
//   pnpm db:seed <your GitHub login> [aina|mei]
// Run it again with the other name to switch sides. That signs you out, because a session belongs to
// one person.
import type { D1Database } from "@cloudflare/workers-types";
import { getPlatformProxy } from "wrangler";

const COMPANY_ID = "local-company";
const PEOPLE = [
  { id: "aina", name: "Aina", role: "employee", start: "2024-03-01", state: "Kuala Lumpur" },
  { id: "mei", name: "Mei", role: "manager", start: "2020-01-01", state: "Kuala Lumpur" },
];

const [login, as = "aina"] = process.argv.slice(2);
const person = PEOPLE.find((each) => each.id === as);
if (!login || !person) throw new Error("Usage: pnpm db:seed <your GitHub login> [aina|mei]");

const response = await fetch(`https://api.github.com/users/${encodeURIComponent(login)}`);
const account = (await response.json()) as { id?: number };
if (!account.id) throw new Error(`Could not find ${login} on GitHub (${response.status}).`);

// remoteBindings: false keeps this away from the deployed database, whatever the config says.
const { env, dispose } = await getPlatformProxy<{ DB: D1Database }>({ remoteBindings: false });
try {
  const { DB: db } = env;
  await db.batch([
    db
      .prepare("INSERT OR IGNORE INTO companies (id, name, created_at) VALUES (?, ?, ?)")
      .bind(COMPANY_ID, "Kedai Contoh", new Date().toISOString()),
    ...PEOPLE.map(({ id, name, role, start, state }) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO employees (id, company_id, name, role, employment_start, state)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, COMPANY_ID, name, role, start, state),
    ),
    // One account signs in as one person.
    db.prepare("UPDATE employees SET github_id = NULL WHERE github_id = ?").bind(account.id),
    db.prepare("UPDATE employees SET github_id = ? WHERE id = ?").bind(account.id, person.id),
  ]);
  console.log(`${login} now signs in as ${person.name}, ${person.role} at Kedai Contoh.`);
} finally {
  await dispose();
}
