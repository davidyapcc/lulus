// A made-up company for one case, so cases can share a database and run at the same time.
import type { D1Database } from "@cloudflare/workers-types";
import type { AnyRequest, RequestService } from "../src/core/requests.ts";
import type { ToolsContext } from "../src/mcp/tools.ts";
import { addCompany, NOW, serviceAt, type TestCompany } from "../test/support.ts";

const ORIGIN = "https://lulus.example";

export interface World {
  readonly company: TestCompany;
  readonly service: RequestService;
  readonly tools: ToolsContext;
}

export async function newWorld(db: D1Database): Promise<World> {
  const company = await addCompany(db);
  const service = serviceAt(db);
  const actor = { ...company.ainaAgent, channel: "agent" as const };
  return { company, service, tools: { service, actor, origin: ORIGIN, now: () => NOW } };
}

export const reviewUrl = ({ id }: AnyRequest) => `${ORIGIN}/requests/${id}`;
