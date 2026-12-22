// The web app's API. Every route acts as the person in the session, on the browser channel, and
// leaves the rules to RequestService.
import type { D1Database } from "@cloudflare/workers-types";
import { Hono } from "hono";
import * as z from "zod";
import { malaysiaDateOf } from "../core/dates.ts";
import { RequestError, type RequestErrorCode } from "../core/errors.ts";
import { LEAVE_TYPES } from "../core/leave-policy.ts";
import {
  type AuditEvent,
  type LeaveBalance,
  type LeaveRequest,
  RequestService,
} from "../core/requests.ts";
import { endSession, readSession, type Session } from "./sessions.ts";

export const API_PREFIX = "/api/";

// What the API sends. The web app imports these types.
export interface Me {
  readonly employeeId: string;
  readonly name: string;
  readonly role: "employee" | "manager";
  readonly companyName: string;
  /** Today's date in Malaysia. */
  readonly today: string;
}
export interface RequestDetail {
  readonly request: LeaveRequest;
  readonly history: readonly AuditEvent[];
}
export interface ApiError {
  readonly code: RequestErrorCode | "signed_out" | "forbidden_origin" | "fault";
  readonly message: string;
}
export type { AuditEvent, LeaveBalance, LeaveRequest };

const STATUS_BY_CODE = {
  invalid_input: 400,
  not_found: 404,
  browser_only: 403,
  manager_only: 403,
  own_request: 403,
  wrong_status: 409,
  stale_version: 409,
  too_many_drafts: 409,
  overlapping_leave: 409,
  insufficient_balance: 409,
} as const satisfies Record<RequestErrorCode, number>;

const leaveInput = z.strictObject({
  leaveType: z.enum(LEAVE_TYPES),
  startDate: z.string(),
  endDate: z.string(),
  note: z.string(),
});
const version = z.number().int();
/** Every change names the version the person was looking at. */
const seen = z.strictObject({ version });
const edit = z.strictObject({ version, leave: leaveInput });
const decision = z.discriminatedUnion("outcome", [
  z.strictObject({ version, outcome: z.literal("approve") }),
  z.strictObject({ version, outcome: z.literal("reject"), reason: z.string() }),
]);
const year = z.coerce.number().int().min(2000).max(2100);

interface ApiEnv {
  Bindings: { readonly DB: D1Database };
  Variables: { readonly session: Session; readonly service: RequestService };
}

export const api = new Hono<ApiEnv>().basePath(API_PREFIX);

api.use(async (c, next) => {
  c.header("cache-control", "no-store");
  // The cookie is sent by the browser whichever site a request comes from, so a change also has to
  // come from this one. Browsers always name the origin on these requests, and scripts can't fake it.
  if (c.req.method !== "GET" && c.req.header("origin") !== new URL(c.req.url).origin) {
    return c.json(failure("forbidden_origin", "This request came from another site."), 403);
  }
  const session = await readSession(c.env.DB, c.req.raw, new Date());
  if (!session) return c.json(failure("signed_out", "Sign in to continue."), 401);
  c.set("session", session);
  c.set("service", new RequestService(c.env.DB));
  return next();
});

api.onError((error, c) => {
  if (error instanceof RequestError) {
    return c.json(failure(error.code, error.message), STATUS_BY_CODE[error.code]);
  }
  console.error(error);
  return c.json(failure("fault", "Something went wrong in Lulus. Try again."), 500);
});
api.notFound((c) => c.json(failure("not_found", "There is nothing here."), 404));

api.get("/me", (c) => {
  const { actor, name, role, companyName } = c.var.session;
  const today = malaysiaDateOf(new Date());
  return c.json({ employeeId: actor.employeeId, name, role, companyName, today } satisfies Me);
});

api.post("/sign-out", async (c) => {
  c.header("set-cookie", await endSession(c.env.DB, c.req.raw));
  return c.body(null, 204);
});

api.get("/balances/:year", async (c) => {
  const { service, session } = c.var;
  const forYear = parse(year, c.req.param("year"));
  return c.json(
    await Promise.all(LEAVE_TYPES.map((type) => service.balance(session.actor, type, forYear))),
  );
});

api.get("/requests", async (c) => c.json(await c.var.service.listOwn(c.var.session.actor)));

api.get("/queue", async (c) => c.json(await c.var.service.listToDecide(c.var.session.actor)));

api.get("/requests/:id", async (c) => {
  const { service, session } = c.var;
  const id = c.req.param("id");
  const [request, history] = await Promise.all([
    service.get(session.actor, id),
    service.history(session.actor, id),
  ]);
  return c.json({ request, history } satisfies RequestDetail);
});

api.post("/requests", async (c) => {
  const input = parse(leaveInput, await body(c.req.raw));
  return c.json(await c.var.service.draftLeave(c.var.session.actor, input), 201);
});

api.put("/requests/:id", async (c) => {
  const input = parse(edit, await body(c.req.raw));
  const { service, session } = c.var;
  return c.json(
    await service.editLeave(session.actor, c.req.param("id"), input.version, input.leave),
  );
});

api.post("/requests/:id/submit", async (c) => {
  const input = parse(seen, await body(c.req.raw));
  return c.json(await c.var.service.submit(c.var.session.actor, c.req.param("id"), input.version));
});

api.post("/requests/:id/withdraw", async (c) => {
  const input = parse(seen, await body(c.req.raw));
  return c.json(
    await c.var.service.withdraw(c.var.session.actor, c.req.param("id"), input.version),
  );
});

api.post("/requests/:id/discard", async (c) => {
  const input = parse(seen, await body(c.req.raw));
  await c.var.service.discard(c.var.session.actor, c.req.param("id"), input.version);
  return c.body(null, 204);
});

api.post("/requests/:id/decision", async (c) => {
  const input = parse(decision, await body(c.req.raw));
  const { service, session } = c.var;
  return c.json(await service.decide(session.actor, c.req.param("id"), input.version, input));
});

function failure(code: ApiError["code"], message: string): { readonly error: ApiError } {
  return { error: { code, message } };
}

function body(request: Request): Promise<unknown> {
  return request.json().catch(() => undefined);
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new RequestError("invalid_input", "That request isn't valid.");
  return result.data;
}
