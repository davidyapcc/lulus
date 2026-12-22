import { RequestError } from "./errors.ts";

export const MAX_NOTE_LENGTH = 500;

/**
 * Control characters other than a line break, and the characters that reorder text on screen. Either
 * can make a note look different from what it says, and an approver has to be able to trust it.
 */
const MISLEADING_CHARS_RE = /(?!\n)\p{Cc}|[\u202A-\u202E\u2066-\u2069]/u;

/** Checks text a person or an agent wrote. It stays plain text: whoever shows it must not render it. */
export function parseNote(value: string, field: string): string {
  const note = value.replaceAll("\r\n", "\n").trim();
  if (note.length > MAX_NOTE_LENGTH) {
    throw new RequestError(
      "invalid_input",
      `${field} must be at most ${MAX_NOTE_LENGTH} characters.`,
    );
  }
  if (MISLEADING_CHARS_RE.test(note)) {
    throw new RequestError("invalid_input", `${field} has control characters. Use plain text.`);
  }
  return note;
}
