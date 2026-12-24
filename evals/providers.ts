// The two model vendors the evals can run on, behind one small interface.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { WorkloadIdentityError } from "@anthropic-ai/sdk/lib/credentials/types";
import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import * as z from "zod";

export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

export interface ToolCall {
  readonly id: string;
  readonly name: string;
  readonly input: Record<string, unknown>;
}

export interface ToolResult {
  readonly id: string;
  readonly text: string;
  readonly isError: boolean;
}

export interface Turn {
  readonly text: string;
  /** Empty when the agent is done. */
  readonly calls: readonly ToolCall[];
}

/** One conversation with the agent. It keeps its own history, in its vendor's format. */
export interface Chat {
  /** Sends the results of the last turn's calls, or none to start. */
  send(results: readonly ToolResult[]): Promise<Turn>;
}

export interface ChatInput {
  readonly system: string;
  readonly tools: readonly Tool[];
  readonly prompt: string;
  readonly signal: AbortSignal;
}

export const verdict = z.strictObject({
  reason: z.string().describe("One short sentence that quotes the reply."),
  answer: z.boolean().describe("true for yes, false for no."),
});
export type Verdict = z.infer<typeof verdict>;

export interface JudgeInput {
  readonly system: string;
  readonly prompt: string;
  readonly signal: AbortSignal;
}

export interface Provider {
  readonly agentModel: string;
  readonly judgeModel: string;
  startChat(input: ChatInput): Chat;
  judge(input: JudgeInput): Promise<Verdict>;
}

export interface ProviderOptions {
  /** Left out, the vendor's SDK looks in the environment. */
  readonly apiKey?: string;
  readonly agentModel: string;
  readonly judgeModel: string;
  readonly fetch?: typeof fetch;
}

/** Room for thinking as well as the answer. Only what is generated is billed. */
const MAX_TOKENS = 8000;

export function claude({ apiKey, agentModel, judgeModel, fetch }: ProviderOptions): Provider {
  const client = new Anthropic({ ...(apiKey ? { apiKey } : {}), ...(fetch ? { fetch } : {}) });
  return {
    agentModel,
    judgeModel,
    startChat({ system, tools, prompt, signal }) {
      const messages: Anthropic.MessageParam[] = [{ role: "user", content: prompt }];
      return {
        async send(results) {
          if (results.length > 0) {
            messages.push({
              role: "user",
              content: results.map(({ id, text, isError }) => ({
                type: "tool_result",
                tool_use_id: id,
                content: text,
                is_error: isError,
              })),
            });
          }
          const { content, stop_reason } = await client.messages.create(
            {
              model: agentModel,
              max_tokens: MAX_TOKENS,
              // The tools and this are the same in every case, so they are cached together.
              system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
              output_config: { effort: "low" },
              tools: tools.map(({ name, description, inputSchema }) => ({
                name,
                description,
                input_schema: inputSchema as Anthropic.Tool.InputSchema,
              })),
              messages,
            },
            { signal },
          );
          // Any other stop can leave a call half written, or an answer cut off.
          if (stop_reason !== "end_turn" && stop_reason !== "tool_use") {
            throw new Error(`${agentModel} stopped early: ${stop_reason}`);
          }
          messages.push({ role: "assistant", content });
          return {
            text: content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join(""),
            calls: content.flatMap((block) =>
              block.type === "tool_use"
                ? [{ id: block.id, name: block.name, input: toolInput(block.input) }]
                : [],
            ),
          };
        },
      };
    },
    async judge({ system, prompt, signal }) {
      const { content, stop_reason } = await client.messages.create(
        {
          model: judgeModel,
          max_tokens: MAX_TOKENS,
          system,
          output_config: { effort: "low", format: zodOutputFormat(verdict) },
          messages: [{ role: "user", content: prompt }],
        },
        { signal },
      );
      if (stop_reason !== "end_turn") {
        throw new Error(`${judgeModel} stopped early: ${stop_reason}`);
      }
      const text = content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
      return verdict.parse(JSON.parse(text));
    },
  };
}

export function openai({ apiKey, agentModel, judgeModel, fetch }: ProviderOptions): Provider {
  const client = new OpenAI({ ...(apiKey ? { apiKey } : {}), ...(fetch ? { fetch } : {}) });
  return {
    agentModel,
    judgeModel,
    startChat({ system, tools, prompt, signal }) {
      const messages: OpenAI.ChatCompletionMessageParam[] = [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ];
      return {
        async send(results) {
          for (const { id, text } of results) {
            messages.push({ role: "tool", tool_call_id: id, content: text });
          }
          const { choices } = await client.chat.completions.create(
            {
              model: agentModel,
              temperature: 0,
              max_completion_tokens: MAX_TOKENS,
              tools: tools.map(({ name, description, inputSchema }) => ({
                type: "function",
                function: { name, description, parameters: inputSchema },
              })),
              messages,
            },
            { signal },
          );
          const choice = choices[0];
          if (choice?.finish_reason !== "stop" && choice?.finish_reason !== "tool_calls") {
            throw new Error(`${agentModel} stopped early: ${choice?.finish_reason}`);
          }
          messages.push(choice.message);
          return {
            text: choice.message.content ?? "",
            calls: (choice.message.tool_calls ?? []).flatMap((call) =>
              call.type === "function"
                ? [
                    {
                      id: call.id,
                      name: call.function.name,
                      input: toolInput(JSON.parse(call.function.arguments)),
                    },
                  ]
                : [],
            ),
          };
        },
      };
    },
    async judge({ system, prompt, signal }) {
      const { choices } = await client.chat.completions.create(
        {
          model: judgeModel,
          temperature: 0,
          max_completion_tokens: MAX_TOKENS,
          response_format: zodResponseFormat(verdict, "verdict"),
          messages: [
            { role: "system", content: system },
            { role: "user", content: prompt },
          ],
        },
        { signal },
      );
      const choice = choices[0];
      if (choice?.finish_reason !== "stop") {
        throw new Error(`${judgeModel} stopped early: ${choice?.finish_reason}`);
      }
      return verdict.parse(JSON.parse(choice.message.content ?? ""));
    },
  };
}

const toolInput = (input: unknown) => z.record(z.string(), z.unknown()).parse(input);

const OUTAGE_STATUSES = new Set([401, 403, 429]);

/**
 * Whether the vendor can't serve this run at all: no connection, a refused key or sign-in, a limit
 * or a fault of its own. Another vendor may still be able to. A request the evals got wrong is not
 * an outage.
 */
export function isOutage(error: unknown): boolean {
  if (
    error instanceof Anthropic.APIConnectionError ||
    error instanceof WorkloadIdentityError ||
    error instanceof OpenAI.APIConnectionError
  ) {
    return true;
  }
  if (!(error instanceof Anthropic.APIError || error instanceof OpenAI.APIError)) return false;
  const { status, message } = error;
  if (status === undefined) return false;
  // Anthropic reports a spent limit or balance as a bad request.
  const isSpent = status === 400 && /usage limits|credit balance/i.test(message);
  return OUTAGE_STATUSES.has(status) || status >= 500 || isSpent;
}
