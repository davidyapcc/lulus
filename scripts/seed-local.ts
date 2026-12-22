// Adds a made-up company to the local database and links your GitHub account to one of its people.
//   pnpm db:seed <your GitHub login>
import type { D1Database } from "@cloudflare/workers-types";
import { getPlatformProxy } from "wrangler";

const login = process.argv[2];
if (!login) throw new Error("Usage: pnpm db:seed <your GitHub login>");

const response = await fetch(`https://api.github.com/users/${encodeURIComponent(login)}`);
const account = (await response.json()) as { id?: number };
if (!account.id) throw new Error(`Could not find ${login} on GitHub (${response.status}).`);

// remoteBindings: false keeps this away from the deployed database, whatever the config says.
const { env, dispose } = await getPlatformProxy<{ DB: D1Database }>({ remoteBindings: false });
try {
  const companyId = crypto.randomUUID();
  const addEmployee = env.DB.prepare(
    `INSERT INTO employees (id, company_id, name, role, employment_start, github_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  await env.DB.batch([
    // One account signs in as one person, so a second run moves it to the new company.
    env.DB.prepare("UPDATE employees SET github_id = NULL WHERE github_id = ?").bind(account.id),
    env.DB.prepare("INSERT INTO companies (id, name, created_at) VALUES (?, ?, ?)").bind(
      companyId,
      "Kedai Contoh",
      new Date().toISOString(),
    ),
    addEmployee.bind(crypto.randomUUID(), companyId, "Aina", "employee", "2024-03-01", account.id),
    addEmployee.bind(crypto.randomUUID(), companyId, "Mei", "manager", "2020-01-01", null),
  ]);
  console.log(`${login} now signs in as Aina, an employee of Kedai Contoh.`);
} finally {
  await dispose();
}
