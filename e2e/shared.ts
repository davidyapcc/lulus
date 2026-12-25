import { fileURLToPath } from "node:url";

export const DB_DIR = fileURLToPath(new URL("../.wrangler/e2e", import.meta.url));
export const COOKIES_FILE = `${DB_DIR}/signed-in.json`;
export const PORT = 8799;

/** What the seed hands to the tests. The people are session cookies, as the server would set them. */
export interface SignedIn {
  readonly aina: string;
  readonly mei: string;
  readonly draftId: string;
}

/**
 * Monday to Wednesday of one week in July next year, so each test can have its own dates. Kuala
 * Lumpur has no public holiday in July until 2029, when one follows the Islamic calendar into it.
 */
export function weekNextYear(week: number): { startDate: string; endDate: string } {
  const monday = new Date(Date.UTC(new Date().getUTCFullYear() + 1, 6, 7 * week));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const wednesday = new Date(monday);
  wednesday.setUTCDate(monday.getUTCDate() + 2);
  const text = (date: Date) => date.toISOString().slice(0, 10);
  return { startDate: text(monday), endDate: text(wednesday) };
}
