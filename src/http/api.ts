// The web app's API. Every route acts as the person in the session, on the browser channel, and
// leaves the rules to RequestService.
import type { D1Database, RateLimit } from "@cloudflare/workers-types";
import { Hono } from "hono";
import * as z from "zod";
import { EXPENSE_CATEGORIES } from "../core/claim-policy.ts";
import { malaysiaDateOf } from "../core/dates.ts";
import { createDemo } from "../core/demo.ts";
import { RequestError, type RequestErrorCode } from "../core/errors.ts";
import { LEAVE_TYPES } from "../core/leave-policy.ts";
import {
  type AnyRequest,
  type AuditEvent,
  type ExpenseClaim,
  type LeaveBalance,
  type LeaveRequest,
  RequestService,
} from "../core/requests.ts";
import type { State } from "../core/states.ts";
import { addressOf, tooManyRequests } from "./rate-limit.ts";
import {
  endSession,
  readSession,
  type Session,
  startSession,
  switchDemoPerson,
} from "./sessions.ts";

export const API_PREFIX = "/api/";

// What the API sends. The web app imports these types.
export interface Me {
  readonly employeeId: string;
  readonly name: string;
  readonly role: "employee" | "manager";
  readonly companyName: string;
  /** Where they work, which decides their public holidays. */
  readonly state: State;
  /** Today's date in Malaysia. */
  readonly today: string;
  readonly demo: DemoInfo | null;
}
export interface DemoInfo {
  readonly endsAt: string;
  /** Everyone in the demo company. The visitor can act as any of them. */
  readonly people: readonly Pick<Me, "employeeId" | "name" | "role">[];
}
export interface RequestDetail {
  readonly request: AnyRequest;
  readonly history: readonly AuditEvent[];
  /** Other claims that may be for the same expense. Always empty for anyone who can't decide it. */
  readonly possibleDuplicates: readonly ExpenseClaim[];
}
export interface ApiError {
  readonly code:
    | RequestErrorCode
    | "signed_out"
    | "forbidden_origin"
    | "too_many_requests"
    | "fault";
  readonly message: string;
}
export type { AnyRequest, AuditEvent, ExpenseClaim, LeaveBalance, LeaveRequest };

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
  demo_full: 503,
} as const satisfies Record<RequestErrorCode, number>;

const leaveInput = z.strictObject({
  leaveType: z.enum(LEAVE_TYPES),
  startDate: z.string(),
  endDate: z.string(),
  note: z.string(),
});
const claimInput = z.strictObject({
  category: z.enum(EXPENSE_CATEGORIES),
  spentOn: z.string(),
  amount: z.string(),
  note: z.string(),
});
const version = z.number().int();
/** Every change names the version the person was looking at. */
const seen = z.strictObject({ version });
const draft = z.union([
  z.strictObject({ leave: leaveInput }),
  z.strictObject({ claim: claimInput }),
]);
const edit = z.union([
  z.strictObject({ version, leave: leaveInput }),
  z.strictObject({ version, claim: claimInput }),
]);
const decision = z.discriminatedUnion("outcome", [
  z.strictObject({ version, outcome: z.literal("approve") }),
  z.strictObject({ version, outcome: z.literal("reject"), reason: z.string() }),
]);
const person = z.strictObject({ employeeId: z.string() });
const year = z.coerce.number().int().min(2000).max(2100);

interface ApiEnv {
  Bindings: {
    readonly DB: D1Database;
    readonly PERSON_LIMITER: RateLimit;
    readonly SIGN_IN_LIMITER: RateLimit;
  };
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
  return next();
});

/** The one route that needs no session: it starts one, in a demo company made for this visitor. */
api.post("/demo", async (c) => {
  const address = addressOf(c.req.raw);
  if (!(await c.env.SIGN_IN_LIMITER.limit({ key: address })).success) return tooManyRequests();
  const now = new Date();
  const { employeeId, endsAt } = await createDemo(c.env.DB, now, address);
  c.header("set-cookie", await startSession(c.env.DB, employeeId, now, endsAt));
  return c.body(null, 204);
});

api.use(async (c, next) => {
  const session = await readSession(c.env.DB, c.req.raw, new Date());
  if (!session) return c.json(failure("signed_out", "Sign in to continue."), 401);
  if (c.req.method !== "GET") {
    const key = `browser:${session.actor.employeeId}`;
    if (!(await c.env.PERSON_LIMITER.limit({ key })).success) return tooManyRequests();
  }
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

api.get("/me", async (c) => {
  const { actor, name, role, companyName, state, demoEndsAt } = c.var.session;
  const today = malaysiaDateOf(new Date());
  const demo = demoEndsAt
    ? { endsAt: demoEndsAt, people: await demoPeople(c.env.DB, actor.companyId) }
    : null;
  const { employeeId } = actor;
  return c.json({ employeeId, name, role, companyName, state, today, demo } satisfies Me);
});

api.post("/demo/person", async (c) => {
  const { employeeId } = parse(person, await body(c.req.raw));
  if (!(await switchDemoPerson(c.env.DB, c.req.raw, employeeId))) {
    throw new RequestError("not_found", "There is no one with that ID in this demo.");
  }
  return c.body(null, 204);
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
  const [request, history, possibleDuplicates] = await Promise.all([
    service.get(session.actor, id),
    service.history(session.actor, id),
    service.possibleDuplicates(session.actor, id),
  ]);
  return c.json({ request, history, possibleDuplicates } satisfies RequestDetail);
});

api.post("/requests", async (c) => {
  const input = parse(draft, await body(c.req.raw));
  const { service, session } = c.var;
  const saved =
    "leave" in input
      ? await service.draftLeave(session.actor, input.leave)
      : await service.draftClaim(session.actor, input.claim);
  return c.json(saved, 201);
});

api.put("/requests/:id", async (c) => {
  const input = parse(edit, await body(c.req.raw));
  const { service, session } = c.var;
  const id = c.req.param("id");
  return c.json(
    "leave" in input
      ? await service.editLeave(session.actor, id, input.version, input.leave)
      : await service.editClaim(session.actor, id, input.version, input.claim),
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

async function demoPeople(db: D1Database, companyId: string): Promise<DemoInfo["people"]> {
  const { results } = await db
    .prepare(
      "SELECT id AS employeeId, name, role FROM employees WHERE company_id = ? ORDER BY name",
    )
    .bind(companyId)
    .all<DemoInfo["people"][number]>();
  return results;
}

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
