// `pnpm eval`: makes paid calls. See docs/adr/0007-agent-evals.md.
import { appendFileSync } from "node:fs";
import { openTestDb } from "../test/support.ts";
import { CASES } from "./cases.ts";
import { claude, openai, type Provider } from "./providers.ts";
import { isGoodEnough, runSuite, summary, transcript } from "./suite.ts";

const { ANTHROPIC_API_KEY, ANTHROPIC_FEDERATION_RULE_ID, OPENAI_API_KEY, GITHUB_STEP_SUMMARY } =
  process.env;

const providers: Provider[] = [];
if (ANTHROPIC_API_KEY || ANTHROPIC_FEDERATION_RULE_ID) {
  // The SDK finds the key, or signs in with CI's own identity, by itself.
  providers.push(claude({ agentModel: "claude-sonnet-5-5", judgeModel: "claude-haiku-5-5" }));
}
if (OPENAI_API_KEY) {
  providers.push(openai({ apiKey: OPENAI_API_KEY, agentModel: "gpt-4o", judgeModel: "gpt-4o" }));
}
if (providers.length === 0) {
  // Not a skip: a green check would say that the agent was tested.
  throw new Error("No credentials for a model. See 'Agent evals' in docs/development.md.");
}

const { db, dispose } = await openTestDb();
try {
  const result = await runSuite(db, providers, CASES, console.log);
  console.log(result.cases.map(transcript).join("\n\n"));
  console.log(`\n${summary(result)}`);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${summary(result)}\n`);
  if (!isGoodEnough(result)) process.exitCode = 1;
} finally {
  await dispose();
}
