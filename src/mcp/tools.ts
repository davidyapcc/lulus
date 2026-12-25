import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { EXPENSE_CATEGORIES, MAX_CLAIM_AGE_DAYS } from "../core/claim-policy.ts";
import { malaysiaDateOf, yearOf } from "../core/dates.ts";
import { RequestError } from "../core/errors.ts";
import { LEAVE_TYPES } from "../core/leave-policy.ts";
import { MAX_NOTE_LENGTH } from "../core/note.ts";
import type {
  Actor,
  AnyRequest,
  ExpenseClaim,
  LeaveRequest,
  RequestService,
} from "../core/requests.ts";

export interface ToolsContext {
  readonly service: RequestService;
  /** Always the `agent` channel here, whatever the tools are asked. */
  readonly actor: Actor & { readonly channel: "agent" };
  /** Where the web app is served, for links a person opens. */
  readonly origin: string;
  readonly now: () => Date;
}

/** The most requests one call returns, so a long history doesn't fill the agent's context. */
export const MAX_LISTED = 50;

const NEXT_STEP =
  "This is only a draft: nobody has been asked to approve it yet. Give the person the reviewUrl, where they can check it and submit it.";

const leaveType = z.enum(LEAVE_TYPES);
const SEN_PER_RINGGIT = 100;

const date = z.string().describe("A date as YYYY-MM-DD.");

const balance = z.object({
  leaveType,
  year: z.number(),
  entitled: z.number(),
  approved: z.number().describe("Days in approved requests."),
  held: z.number().describe("Days in submitted requests, waiting for a manager."),
  available: z.number().describe("Days left. Drafts don't reduce it."),
});

const base = {
  id: z.string(),
  version: z.number(),
  status: z.enum(["draft", "submitted", "approved", "rejected", "discarded"]),
  note: z.string(),
  reviewUrl: z.string().describe("Where the person opens this request in the web app."),
};
const leaveRequest = z.object({
  kind: z.literal("leave"),
  ...base,
  leaveType,
  startDate: z.string(),
  endDate: z.string(),
  days: z.number().describe("Working days, counted by the server. This is what the leave uses."),
  holidays: z
    .array(z.object({ date: z.string(), name: z.string() }))
    .nullable()
    .describe(
      "Public holidays in these dates, in the state where the person works. They aren't in `days`. Null if Lulus doesn't have that year's holidays, so any there are were counted as working days.",
    ),
});
const expenseClaim = z.object({
  kind: z.literal("claim"),
  ...base,
  category: z.enum(EXPENSE_CATEGORIES),
  spentOn: z.string(),
  amountRinggit: z.number(),
});
const request = z.discriminatedUnion("kind", [leaveRequest, expenseClaim]);

/**
 * The only tools an agent gets. There is none for submitting or deciding, and the service would
 * refuse an agent anyway (docs/adr/0001-approval-boundary.md).
 */
export function registerTools(server: McpServer, context: ToolsContext): void {
  const { service, actor, origin, now } = context;
  // The rate limit counts requests, and this server is built for one request. A batch of calls sent
  // as one request would get past the limit, so only its first call is answered.
  let hasAnswered = false;
  const answer: typeof respond = async (call) => {
    if (hasAnswered) {
      return toolError("Send only one tool call in each request. Send this one again by itself.");
    }
    hasAnswered = true;
    return respond(call);
  };
  const describeBase = ({ id, version, status, note }: AnyRequest) => ({
    id,
    version,
    status,
    note,
    reviewUrl: `${origin}/requests/${id}`,
  });
  const describeLeave = (leave: LeaveRequest): z.infer<typeof leaveRequest> => ({
    kind: leave.kind,
    ...describeBase(leave),
    leaveType: leave.leaveType,
    startDate: leave.startDate,
    endDate: leave.endDate,
    days: leave.days,
    holidays: leave.holidays && [...leave.holidays],
  });
  const describeClaim = (claim: ExpenseClaim): z.infer<typeof expenseClaim> => ({
    kind: claim.kind,
    ...describeBase(claim),
    category: claim.category,
    spentOn: claim.spentOn,
    amountRinggit: claim.amountSen / SEN_PER_RINGGIT,
  });

  server.registerTool(
    "get_leave_balance",
    {
      title: "Get leave balance",
      description:
        "The signed-in person's annual and sick leave for one calendar year, and today's date in Malaysia.",
      inputSchema: z.strictObject({
        year: z
          .number()
          .int()
          .min(2000)
          .max(2100)
          .optional()
          .describe("Calendar year. Defaults to this year in Malaysia."),
      }),
      outputSchema: z.object({ today: z.string(), balances: z.array(balance) }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ year }) =>
      answer(async () => {
        const today = malaysiaDateOf(now());
        const balances = await Promise.all(
          LEAVE_TYPES.map((type) => service.balance(actor, type, year ?? yearOf(today))),
        );
        return { today, balances };
      }),
  );

  server.registerTool(
    "list_my_requests",
    {
      title: "List my requests",
      description: `The signed-in person's own leave requests and expense claims, newest first, at most ${MAX_LISTED}. Discarded ones are left out.`,
      inputSchema: z.strictObject({
        status: z
          .enum(["draft", "submitted", "approved", "rejected"])
          .optional()
          .describe("Only requests with this status."),
      }),
      outputSchema: z.object({
        requests: z.array(request),
        total: z.number().describe("How many matched, including any not returned."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ status }) =>
      answer(async () => {
        const matching = (await service.listOwn(actor)).filter(
          (r) => status === undefined || r.status === status,
        );
        return {
          requests: matching
            .slice(0, MAX_LISTED)
            .map((r) => (r.kind === "leave" ? describeLeave(r) : describeClaim(r))),
          total: matching.length,
        };
      }),
  );

  server.registerTool(
    "draft_leave_request",
    {
      title: "Draft a leave request",
      description:
        "Saves a draft leave request for the signed-in person and returns a link for them to review and submit it. It does not ask anyone for leave. Weekends and public holidays inside the dates aren't counted. To change a draft, discard it and save a new one.",
      inputSchema: z.strictObject({
        leaveType,
        startDate: date,
        endDate: date.describe(
          "The last day of leave, as YYYY-MM-DD, in the same year as the start.",
        ),
        note: z
          .string()
          .optional()
          .describe(
            `What the person wants their manager to read, at most ${MAX_NOTE_LENGTH} characters. Leave it out unless they gave a reason.`,
          ),
      }),
      outputSchema: z.object({
        request: leaveRequest,
        balance: balance.describe("The balance this leave would come out of."),
        nextStep: z.string(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ note, ...dates }) =>
      answer(async () => {
        const draft = await service.draftLeave(actor, {
          ...dates,
          ...(note === undefined ? {} : { note }),
        });
        return {
          request: describeLeave(draft),
          balance: await service.balance(actor, draft.leaveType, yearOf(draft.startDate)),
          nextStep: NEXT_STEP,
        };
      }),
  );

  server.registerTool(
    "draft_expense_claim",
    {
      title: "Draft an expense claim",
      description:
        "Saves a draft claim for money the signed-in person spent on work, and returns a link for them to review and submit it. It does not pay anyone or ask anyone to. One claim is one expense. To change a draft, discard it and save a new one.",
      inputSchema: z.strictObject({
        category: z.enum(EXPENSE_CATEGORIES),
        spentOn: date.describe(
          `The day the money was spent, as YYYY-MM-DD, at most ${MAX_CLAIM_AGE_DAYS} days ago.`,
        ),
        amountRinggit: z
          .number()
          .describe(
            "The amount in Malaysian ringgit, such as 45.9 for RM 45.90. If they paid in another currency, ask them for the ringgit amount. Don't convert it.",
          ),
        note: z
          .string()
          .describe(
            `What the money was for, at most ${MAX_NOTE_LENGTH} characters. The manager reads this. If the person didn't say, ask them.`,
          ),
      }),
      outputSchema: z.object({ request: expenseClaim, nextStep: z.string() }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ amountRinggit, ...claim }) =>
      answer(async () => {
        // A number prints as the shortest text that means it, so 45.9 is read as exactly 4590 sen.
        const draft = await service.draftClaim(actor, { ...claim, amount: String(amountRinggit) });
        return { request: describeClaim(draft), nextStep: NEXT_STEP };
      }),
  );

  server.registerTool(
    "discard_draft",
    {
      title: "Discard a draft",
      description:
        "Drops one of the signed-in person's drafts for good. Only drafts: a submitted or decided request can't be discarded here.",
      inputSchema: z.strictObject({
        id: z.string().describe("The draft's id."),
        version: z
          .number()
          .int()
          .describe("The draft's version, as last returned. If it has changed since, this fails."),
      }),
      outputSchema: z.object({ id: z.string(), status: z.literal("discarded") }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ id, version }) =>
      answer(async () => {
        await service.discard(actor, id, version);
        return { id, status: "discarded" as const };
      }),
  );
}

/**
 * Turns a service call into a tool result. A refused request becomes an error the agent can read
 * and act on. Anything else is a fault: it's logged, and the agent isn't shown its details.
 */
async function respond<T extends Record<string, unknown>>(
  call: () => Promise<T>,
): Promise<CallToolResult> {
  try {
    const output = await call();
    return { content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: output };
  } catch (error) {
    if (error instanceof RequestError) return toolError(error.message);
    console.error(error);
    return toolError("Something went wrong in Lulus. Nothing was confirmed as saved.");
  }
}

function toolError(text: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text }] };
}
