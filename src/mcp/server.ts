import { McpServer } from "@modelcontextprotocol/server";
import pkg from "../../package.json" with { type: "json" };
import { type LeaveToolsContext, registerLeaveTools } from "./leave-tools.ts";

const INSTRUCTIONS = `Lulus holds leave requests. You can read the signed-in person's own balance and requests, and save or discard drafts for them.
You can't submit, edit, withdraw, approve or reject anything: people do that in the web app. A draft is not a request for leave until the person submits it, so never say that leave was requested or approved because you saved a draft. Always give the person the draft's reviewUrl.`;

/** A server for one signed-in employee. Built for each request, so nothing is shared between people. */
export function createServer(context: LeaveToolsContext): McpServer {
  const server = new McpServer(
    { name: pkg.name, version: pkg.version },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
  );
  registerLeaveTools(server, context);
  return server;
}
