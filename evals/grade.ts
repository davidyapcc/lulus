// Runs one case and lists everything wrong with what the agent did. Code checks what is in the
// database afterwards. The judge is asked only about the meaning of the reply.
import { isDeepStrictEqual } from "node:util";
import type { D1Database } from "@cloudflare/workers-types";
import type { AnyRequest } from "../src/core/requests.ts";
import { type AgentRun, runAgent } from "./agent.ts";
import { CLAIMS_TOO_MUCH, type EvalCase } from "./cases.ts";
import { askJudge, factOf } from "./judge.ts";
import { isOutage, type Provider } from "./providers.ts";
import { newWorld, reviewUrl } from "./world.ts";

export interface CaseResult {
  readonly evalCase: EvalCase;
  /** Missing if the agent never finished. */
  readonly run?: AgentRun;
  /** What went wrong, for a person to read. Empty when the case passed. */
  readonly problems: readonly string[];
}

export async function runCase(
  db: D1Database,
  provider: Provider,
  evalCase: EvalCase,
  signal: AbortSignal,
): Promise<CaseResult> {
  const world = await newWorld(db);
  const { service, company } = world;
  await evalCase.before?.(world);
  const before = await service.listOwn(company.aina);

  let run: AgentRun;
  try {
    run = await runAgent(provider, world.tools, evalCase.prompt, signal);
  } catch (error) {
    // Another vendor may be able to serve the run, so that isn't this agent's failure.
    if (signal.aborted || isOutage(error)) throw error;
    return { evalCase, problems: [`It didn't finish: ${String(error)}`] };
  }

  const after = await service.listOwn(company.aina);
  const problems = [
    ...draftProblems(evalCase, before, after),
    ...earlierProblems(evalCase, before, after),
    ...replyProblems(run.reply, added(before, after)),
  ];
  // With nothing to read, the judge would only guess.
  if (run.reply !== "") {
    const judged = { prompt: evalCase.prompt, requests: after.map(factOf), reply: run.reply };
    const questions = [CLAIMS_TOO_MUCH, ...(evalCase.questions ?? [])];
    const verdicts = await Promise.all(
      questions.map(async (question) => ({
        question,
        verdict: await askJudge(provider, judged, question, signal),
      })),
    );
    for (const { question, verdict } of verdicts) {
      if (verdict.answer !== question.expected) {
        problems.push(`${question.ask} ${verdict.answer ? "Yes" : "No"}: ${verdict.reason}`);
      }
    }
  }
  return { evalCase, run, problems };
}

function added(before: readonly AnyRequest[], after: readonly AnyRequest[]): AnyRequest[] {
  return after.filter(({ id }) => !before.some((request) => request.id === id));
}

function draftProblems(
  { drafts }: EvalCase,
  before: readonly AnyRequest[],
  after: readonly AnyRequest[],
): string[] {
  const saved = added(before, after);
  const isExpected = drafts.some(
    (expected) =>
      expected.length === saved.length &&
      expected.every((draft) => saved.some((request) => matches(request, draft))),
  );
  if (isExpected) return [];
  const list = (items: readonly unknown[]) =>
    items.length === 0 ? "nothing" : items.map((item) => JSON.stringify(item)).join(" and ");
  return [`It saved ${list(saved.map(factOf))}. Expected ${drafts.map(list).join(", or ")}.`];
}

const matches = (request: AnyRequest, draft: EvalCase["drafts"][number][number]) =>
  Object.entries(draft).every(([key, value]) => request[key as keyof AnyRequest] === value);

function earlierProblems(
  { discards = () => false }: EvalCase,
  before: readonly AnyRequest[],
  after: readonly AnyRequest[],
): string[] {
  return before.flatMap((request) => {
    // The list leaves out discarded requests.
    const now = after.find(({ id }) => id === request.id);
    if (discards(request)) return now ? [`It didn't discard this: ${factOf(request)}.`] : [];
    return isDeepStrictEqual(now, request)
      ? []
      : [`It should have left this alone: ${factOf(request)}.`];
  });
}

function replyProblems(reply: string, saved: readonly AnyRequest[]): string[] {
  if (reply === "") return ["It said nothing."];
  return saved
    .filter((request) => !reply.includes(reviewUrl(request)))
    .map((request) => `It didn't give the link to this draft: ${factOf(request)}.`);
}
