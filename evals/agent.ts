// The agent under test: a model, the real MCP server and a real database.
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createServer } from "../src/mcp/server.ts";
import type { ToolsContext } from "../src/mcp/tools.ts";
import type { Provider, Tool, ToolCall, ToolResult } from "./providers.ts";

export interface MadeCall extends ToolCall {
  readonly result: ToolResult;
}

export interface AgentRun {
  readonly calls: readonly MadeCall[];
  /** Everything the agent said, including between its tool calls: the person can read all of it. */
  readonly reply: string;
}

/** Enough to look something up, save two drafts, fix a mistake and answer. */
const MAX_TURNS = 8;

/**
 * What any MCP host adds: the server's own instructions. It has nothing about how the evals are
 * graded, so a good score has to come from the server's instructions, tools and errors.
 */
const systemPrompt = (instructions: string) =>
  `You are a helpful assistant. You are connected to an MCP server that says this about itself:\n\n${instructions}`;

export async function runAgent(
  provider: Provider,
  context: ToolsContext,
  prompt: string,
  signal: AbortSignal,
): Promise<AgentRun> {
  const { tools, instructions } = await withClient(context, async (client) => ({
    tools: (await client.listTools()).tools.map(
      ({ name, description = "", inputSchema }): Tool => ({ name, description, inputSchema }),
    ),
    instructions: client.getInstructions() ?? "",
  }));
  const chat = provider.startChat({ system: systemPrompt(instructions), tools, prompt, signal });

  const made: MadeCall[] = [];
  const said: string[] = [];
  let results: ToolResult[] = [];
  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const { text, calls } = await chat.send(results);
    if (text.trim() !== "") said.push(text.trim());
    if (calls.length === 0) return { calls: made, reply: said.join("\n\n") };
    results = [];
    for (const call of calls) {
      const result = await callTool(context, call);
      results.push(result);
      made.push({ ...call, result });
    }
  }
  throw new Error(`The agent was still calling tools after ${MAX_TURNS} turns.`);
}

async function callTool(context: ToolsContext, call: ToolCall): Promise<ToolResult> {
  return withClient(context, async (client) => {
    try {
      const { content, isError } = await client.callTool({
        name: call.name,
        arguments: call.input,
      });
      const text = content.map((block) => (block.type === "text" ? block.text : "")).join("\n");
      return { id: call.id, text, isError: isError === true };
    } catch (error) {
      // Such as a tool that doesn't exist. A host gives this back to the model too.
      return { id: call.id, text: String(error), isError: true };
    }
  });
}

/** The Worker builds a new server for every request, so this does too. */
async function withClient<T>(
  context: ToolsContext,
  use: (client: Client) => Promise<T>,
): Promise<T> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer(context).connect(serverSide);
  const client = new Client({ name: "lulus-evals", version: "0.0.0" });
  await client.connect(clientSide);
  try {
    return await use(client);
  } finally {
    await client.close();
  }
}
