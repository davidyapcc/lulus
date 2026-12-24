// The demo company's expense policy. See docs/adr/0006-expense-claims.md.
import { ringgitOf } from "./money.ts";

export const EXPENSE_CATEGORIES = [
  "travel",
  "meals",
  "accommodation",
  "supplies",
  "other",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/** RM 10,000. Mostly to catch a slipped decimal point. */
export const MAX_CLAIM_SEN = 1_000_000;
export const MAX_CLAIM_AGE_DAYS = 90;

const MS_PER_DAY = 86_400_000;

/** What is wrong with an amount and the day it was spent, if anything. */
export function claimProblem(
  { amountSen, spentOn }: { readonly amountSen: number; readonly spentOn: string },
  employmentStart: string,
  today: string,
): string | undefined {
  if (amountSen === 0) return "The amount must be more than zero.";
  if (amountSen > MAX_CLAIM_SEN) {
    return `One claim can be at most RM ${ringgitOf(MAX_CLAIM_SEN)}.`;
  }
  if (spentOn > today) return `The money can't be spent in the future. Today is ${today}.`;
  if (spentOn < employmentStart) return "The money can't be spent before the job started.";
  if (Date.parse(today) - Date.parse(spentOn) > MAX_CLAIM_AGE_DAYS * MS_PER_DAY) {
    return `Claim within ${MAX_CLAIM_AGE_DAYS} days of spending the money. Today is ${today}.`;
  }
  return undefined;
}
