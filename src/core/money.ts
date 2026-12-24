// Ringgit as people write it ("45.90"), and as it's stored: a whole number of sen.
import { RequestError } from "./errors.ts";

const RINGGIT_RE = /^(\d{1,9})(?:\.(\d{1,2}))?$/;

/** Reads an amount in ringgit as sen. It never goes through a fraction, so nothing is rounded. */
export function parseRinggit(value: string, field: string): number {
  const match = RINGGIT_RE.exec(value.trim());
  if (!match) {
    throw new RequestError("invalid_input", `${field} must be in ringgit and sen, such as 45.90.`);
  }
  const [, ringgit, sen = ""] = match;
  return Number(`${ringgit}${sen.padEnd(2, "0")}`);
}

/** Writes sen as ringgit, in the form parseRinggit reads. */
export function ringgitOf(sen: number): string {
  const digits = String(sen).padStart(3, "0");
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
