import { McpServer } from "@modelcontextprotocol/server";
import pkg from "../../package.json" with { type: "json" };
import { registerTools, type ToolsContext } from "./tools.ts";

const INSTRUCTIONS = `Lulus holds leave requests and expense claims. You can read the signed-in person's own balance and requests, and save or discard drafts for them.
You can't submit, edit, withdraw, approve or reject anything: people do that in the web app. A draft asks nobody for anything until the person submits it, so never say that leave or a claim was requested, submitted or approved because you saved a draft. Always give the person the draft's reviewUrl.`;

/** A server for one signed-in employee. Built for each request, so nothing is shared between people. */
export function createServer(context: ToolsContext): McpServer {
  const server = new McpServer(
    { name: pkg.name, version: pkg.version },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
  );
  registerTools(server, context);
  return server;
}
