import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { malaysiaDateOf, yearOf } from "../core/dates.ts";
import { RequestError } from "../core/errors.ts";
import { LEAVE_TYPES } from "../core/leave-policy.ts";
import { MAX_NOTE_LENGTH } from "../core/note.ts";
import type { Actor, LeaveRequest, RequestService } from "../core/requests.ts";

export interface LeaveToolsContext {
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
  "This is only a draft: nobody has been asked for this leave yet. Give the person the reviewUrl, where they can check it and submit it.";

const leaveType = z.enum(LEAVE_TYPES);
const date = z.string().describe("A date as YYYY-MM-DD.");

const balance = z.object({
  leaveType,
  year: z.number(),
  entitled: z.number(),
  approved: z.number().describe("Days in approved requests."),
  held: z.number().describe("Days in submitted requests, waiting for a manager."),
  available: z.number().describe("Days left. Drafts don't reduce it."),
});

const request = z.object({
  id: z.string(),
  version: z.number(),
  status: z.enum(["draft", "submitted", "approved", "rejected", "discarded"]),
  leaveType,
  startDate: z.string(),
  endDate: z.string(),
  days: z.number().describe("Working days, counted by the server."),
  note: z.string(),
  reviewUrl: z.string().describe("Where the person opens this request in the web app."),
});

/**
 * The only tools an agent gets. There is none for submitting or deciding, and the service would
 * refuse an agent anyway (docs/adr/0001-approval-boundary.md).
 */
export function registerLeaveTools(server: McpServer, context: LeaveToolsContext): void {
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
  const describe = (r: LeaveRequest): z.infer<typeof request> => ({
    id: r.id,
    version: r.version,
    status: r.status,
    leaveType: r.leaveType,
    startDate: r.startDate,
    endDate: r.endDate,
    days: r.days,
    note: r.note,
    reviewUrl: `${origin}/requests/${r.id}`,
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
      description: `The signed-in person's own leave requests, newest first, at most ${MAX_LISTED}. Discarded ones are left out.`,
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
          requests: matching.slice(0, MAX_LISTED).map(describe),
          total: matching.length,
        };
      }),
  );

  server.registerTool(
    "draft_leave_request",
    {
      title: "Draft a leave request",
      description:
        "Saves a draft leave request for the signed-in person and returns a link for them to review and submit it. It does not ask anyone for leave. Weekends inside the dates aren't counted. To change a draft, discard it and save a new one.",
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
        request,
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
          request: describe(draft),
          balance: await service.balance(actor, draft.leaveType, yearOf(draft.startDate)),
          nextStep: NEXT_STEP,
        };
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
