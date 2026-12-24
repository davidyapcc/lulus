export type RequestErrorCode =
  | "invalid_input"
  | "not_found"
  | "browser_only"
  | "manager_only"
  | "own_request"
  | "wrong_status"
  | "too_many_drafts"
  | "stale_version"
  | "overlapping_leave"
  | "insufficient_balance"
  | "demo_full";

/**
 * A request the rules refuse. The message is written for the caller, a person or an agent, to read
 * and act on, so it's safe to show. `code` is for the caller's code.
 */
export class RequestError extends Error {
  override readonly name = "RequestError";
  readonly code: RequestErrorCode;

  constructor(code: RequestErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}
