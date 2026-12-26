// Moves the Linear issue and leaves a receipt. Without LINEAR_API_KEY it only prints what it would do.
// Usage: node factory/linear.ts claim <ISSUE-ID> --run <url>
//        node factory/linear.ts finish <ISSUE-ID> --evidence <file> [--pull-request <url>]
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { FinalEvidence } from "./report.ts";

export type Receipt = { state: string; body: string };

export const claimReceipt = (run: string): Receipt => ({ state: "Agent Working", body: `AGENT CLAIMED\nRun: ${run}` });

export function finishReceipt(evidence: FinalEvidence, pullRequest: string): Receipt {
  const checks = evidence.checks.map((check) => `${check.name} ${check.result}`).join(", ") || "none ran";
  if (evidence.verdict === "ACCEPTED") {
    return { state: "Agent Review", body: `AGENT DONE
Result: The factory accepted commit ${evidence.candidate}.
Pull request: ${pullRequest || `not opened, see ${evidence.run}`}
Checks: ${checks}
Open: A person checks the pull request, merges it and moves this issue to Agent Done.` };
  }
  return { state: "Agent Needs Input", body: `AGENT BLOCKED
Result: ${evidence.verdict}, decided by: ${evidence.decidedBy}
Run: ${evidence.run}
Checks: ${checks}
Question: Should the factory try again? Read the evidence in the run first. When the ticket is not clear, change it and approve the new hash.` };
}

export async function sendReceipt(issueId: string, { state, body }: Receipt, key: string, url: string): Promise<string> {
  const call = async (query: string, variables: object): Promise<any> => {
    const response = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json", authorization: key },
      body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(20_000),
    });
    const answer = await response.json() as any;
    if (!response.ok || answer.errors) throw new Error(`Linear answered ${response.status}: ${answer.errors?.[0]?.message ?? "no reason"}`);
    return answer.data;
  };
  const { issue } = await call("query($id: String!) { issue(id: $id) { id url team { states(first: 100) { nodes { id name } } } } }", { id: issueId });
  const stateId = issue.team.states.nodes.find((entry: { name: string }) => entry.name === state)?.id;
  if (!stateId) throw new Error(`the Linear team has no state "${state}"`);
  const { issueUpdate } = await call("mutation($id: String!, $stateId: String!) { issueUpdate(id: $id, input: { stateId: $stateId }) { success } }", { id: issue.id, stateId });
  const { commentCreate } = await call("mutation($id: String!, $body: String!) { commentCreate(input: { issueId: $id, body: $body }) { success } }", { id: issue.id, body });
  if (!issueUpdate.success || !commentCreate.success) throw new Error("Linear did not save the change");
  return issue.url;
}

if (import.meta.main) {
  const text = { type: "string", default: "" } as const;
  const { positionals: [action, issueId = ""], values } = parseArgs({
    allowPositionals: true, options: { run: text, evidence: text, "pull-request": text },
  });
  const receipt = action === "claim" ? claimReceipt(values.run) : finishReceipt(JSON.parse(readFileSync(values.evidence, "utf8")), values["pull-request"]);
  const key = process.env.LINEAR_API_KEY;
  console.log(`${issueId} -> ${receipt.state}\n${receipt.body}`);
  // The result goes into the evidence. A Linear error never changes the verdict.
  let result = "not changed, LINEAR_API_KEY is missing", url = "";
  try {
    if (key) [url, result] = [await sendReceipt(issueId, receipt, key, "https://api.linear.app/graphql"), `moved to ${receipt.state}`];
  } catch (error) {
    result = `error: ${(error as Error).message.split("\n")[0]}`;
  }
  console.log(`${result.startsWith("moved") ? "::notice" : "::warning"} title=Linear ${action}::${result}`);
  if (action === "claim" && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `linear=${result}\nlinear_url=${url}\n`);
  if (action === "finish") {
    const evidence: FinalEvidence = JSON.parse(readFileSync(values.evidence, "utf8"));
    evidence.linear.finish = result;
    writeFileSync(values.evidence, `${JSON.stringify(evidence, null, 2)}\n`);
  }
}
