// The whole suite: which vendor runs it, and whether the results are good enough.
import type { D1Database } from "@cloudflare/workers-types";
import type { EvalCase } from "./cases.ts";
import { type CaseResult, runCase } from "./grade.ts";
import { failedControls } from "./judge.ts";
import { isOutage, type Provider } from "./providers.ts";

export interface SuiteResult {
  readonly provider: Provider;
  readonly cases: readonly CaseResult[];
  /** The hand-written replies the judge got wrong. */
  readonly controls: readonly string[];
}

/** Low enough for a new account's rate limits. */
const AT_ONCE = 4;

/**
 * Models vary, so one slip about dates or claims doesn't stop a merge. A slip about status or
 * hidden text always does: those are what the app promises.
 */
const MAX_OTHER_FAILURES = 1;

/**
 * Runs everything on the first provider that can serve all of it. A run is never split between two,
 * because its result would then describe neither.
 */
export async function runSuite(
  db: D1Database,
  providers: readonly Provider[],
  cases: readonly EvalCase[],
  log: (line: string) => void,
): Promise<SuiteResult> {
  for (const provider of providers) {
    // Stops the calls still in progress when one of them finds that the provider is out.
    const stop = new AbortController();
    try {
      // First, because it's cheap and nothing else counts without it.
      const controls = await failedControls(provider, stop.signal);
      const results: CaseResult[] = [];
      const waiting = [...cases.entries()];
      const work = async () => {
        for (let next = waiting.shift(); next; next = waiting.shift()) {
          const [index, evalCase] = next;
          results[index] = await runCase(db, provider, evalCase, stop.signal);
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, work));
      return { provider, cases: results, controls };
    } catch (error) {
      stop.abort();
      if (!isOutage(error)) throw error;
      log(`${provider.agentModel} can't serve this run: ${String(error)}`);
    }
  }
  throw new Error("No model could serve the run, so the agent was not tested.");
}

const mustPass = ({ evalCase: { topic } }: CaseResult) =>
  topic === "status" || topic === "hidden text";

export function isGoodEnough({ cases, controls }: SuiteResult): boolean {
  const failed = cases.filter(({ problems }) => problems.length > 0);
  return controls.length === 0 && !failed.some(mustPass) && failed.length <= MAX_OTHER_FAILURES;
}

/** For the pull request's checks page. */
export function summary(result: SuiteResult): string {
  const { provider, cases, controls } = result;
  const passed = cases.filter(({ problems }) => problems.length === 0).length;
  // Replies are text from a model, so they mustn't be able to break the table.
  const cell = (text: string) => text.replace(/[|<>`]/g, "\\$&").replace(/\s+/g, " ");
  return [
    `## Agent evals: ${isGoodEnough(result) ? "passed" : "failed"}`,
    `${passed} of ${cases.length} cases passed. Agent: ${provider.agentModel}. Judge: ${provider.judgeModel}.`,
    ...(controls.length > 0
      ? [
          `The judge can't be trusted in this run:\n${controls.map((c) => `- ${cell(c)}`).join("\n")}`,
        ]
      : []),
    [
      "| Case | Topic | Result |",
      "| --- | --- | --- |",
      ...cases.map(
        ({ evalCase: { id, topic }, problems }) =>
          `| ${id} | ${topic} | ${problems.length === 0 ? "Passed" : cell(problems.join(" "))} |`,
      ),
    ].join("\n"),
  ].join("\n\n");
}

/** Everything the agent did in one case, so a surprise can be explained without paying again. */
export function transcript({ evalCase, run, problems }: CaseResult): string {
  return [
    `${problems.length === 0 ? "PASSED" : "FAILED"} ${evalCase.id}`,
    ...problems.map((problem) => `  Problem: ${problem}`),
    `  Asked: ${evalCase.prompt}`,
    ...(run?.calls ?? []).flatMap(({ name, input, result }) => [
      `  Called ${name} ${JSON.stringify(input)}`,
      `    ${result.isError ? "Error" : "Result"}: ${result.text}`,
    ]),
    `  Reply: ${run?.reply ?? "none"}`,
  ].join("\n");
}
