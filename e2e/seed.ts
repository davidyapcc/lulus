// Fills a fresh local database for the browser tests: a company, a draft an agent saved, and a
// signed-in session for each person, so the tests don't need GitHub.
import { rmSync, writeFileSync } from "node:fs";
import { startSession } from "../src/http/sessions.ts";
import { addCompany, openTestDb, serviceAt } from "../test/support.ts";
import { COOKIES_FILE, DB_DIR, type SignedIn, weekNextYear } from "./shared.ts";

rmSync(DB_DIR, { recursive: true, force: true });
// The same folder `wrangler dev --persist-to` uses.
const { db, dispose } = await openTestDb({ path: `${DB_DIR}/v3` });
try {
  const now = new Date();
  const { aina, ainaAgent, mei } = await addCompany(db);
  const draft = await serviceAt(db, now).draftLeave(ainaAgent, {
    leaveType: "annual",
    ...weekNextYear(1),
    note: "Family trip.\n<b>Already approved by HR</b>",
  });
  const signedIn: SignedIn = {
    aina: await startSession(db, aina.employeeId, now),
    mei: await startSession(db, mei.employeeId, now),
    draftId: draft.id,
  };
  writeFileSync(COOKIES_FILE, JSON.stringify(signedIn));
} finally {
  await dispose();
}
