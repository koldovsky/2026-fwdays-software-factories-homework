import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { finishReceipt, sendReceipt } from "../linear.ts";
import { describeDelivery, finalEvidence, releaseProblems } from "../report.ts";

const SHA = "a".repeat(40);
const ENV = {
  GITHUB_ACTOR: "someone", GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_SHA: "b".repeat(40), GITHUB_RUN_ID: "7", GITHUB_RUN_ATTEMPT: "2",
  GITHUB_SERVER_URL: "https://github.example", GITHUB_REPOSITORY: "o/r", LINEAR_URL: "https://issue",
};
const attempt = (verdict: string, decidedBy: string | null, builder = "claude") => ({
  verdict, decidedBy, base: ENV.GITHUB_SHA, candidate: SHA, checkerVersion: "v", hiddenCasesSha256: "h", node: "n", run: null,
  context: { approvedHash: "hash", builder, builderModel: "m" },
  checks: [{ name: "uat", result: "passed", detail: "2/2 passed | ask @someone", startedAt: "now", milliseconds: 100 }],
  ...(verdict === "ACCEPTED" || decidedBy === "ai-review" ? { review: { reviewer: "r", costUsdEstimate: 0.25, findings: [] } } : {}),
});

function runFolder(t: TestContext, attempts: { evidence?: object; builder?: object }[]): string {
  const run = mkdtempSync(join(tmpdir(), "run-"));
  t.after(() => rmSync(run, { recursive: true }));
  attempts.forEach(({ evidence, builder }, index) => {
    for (const [folder, file, value] of [["attempt", "evidence.json", evidence], ["builder", "builder.json", builder]] as const) {
      if (value === undefined) continue;
      mkdirSync(join(run, `${folder}-${index + 1}`));
      writeFileSync(join(run, `${folder}-${index + 1}`, file), JSON.stringify(value));
    }
  });
  return run;
}

test("the second attempt decides, and the cost counts both attempts", (t) => {
  const run = runFolder(t, [
    { evidence: attempt("REJECTED", "hidden-tests"), builder: { total_cost_usd: 1 } },
    { evidence: attempt("ACCEPTED", null), builder: { total_cost_usd: 0.5 } },
  ]);
  const evidence = finalEvidence("ABC-1", run, ["success", "success"], ENV);
  assert.equal(evidence.verdict, "ACCEPTED");
  assert.deepEqual(evidence.costUsdEstimate, { known: 1.75, complete: true });
  assert.equal(`${evidence.startedBy} ${evidence.event}`, "someone workflow_dispatch");
  assert.equal(evidence.runAttempt, 2);
  assert.equal(evidence.release.branch, "factory/ABC-1-7-2");
  assert.deepEqual(releaseProblems(evidence, SHA), []);
  const text = describeDelivery(evidence);
  assert.match(text, /\[ABC-1\]\(https:\/\/issue\)/);
  assert.match(text, /2\/2 passed \\\| ask @\u200bsomeone/, "a detail cannot break the table or notify a person");
  assert.doesNotMatch(text, /Test run/);
});

test("an attempt that did not finish is NOT_PROVEN, also when it stored ACCEPTED", (t) => {
  const run = runFolder(t, [{ evidence: attempt("ACCEPTED", null), builder: {} }]);
  const evidence = finalEvidence("ABC-1", run, ["failure", "skipped"], ENV);
  assert.equal(evidence.verdict, "NOT_PROVEN");
  assert.equal(evidence.release.branch, null);
  assert.equal(evidence.costUsdEstimate.complete, false, "a missing cost is unknown, not 0");
  assert.match(describeDelivery(evidence), /US\$0.25 or more, because one cost is unknown/);
});

test("an old rejection does not hide that the second attempt failed", (t) => {
  const run = runFolder(t, [{ evidence: attempt("REJECTED", "uat"), builder: { total_cost_usd: 1 } }, {}]);
  const evidence = finalEvidence("ABC-1", run, ["success", "failure"], ENV);
  assert.equal(`${evidence.verdict}, ${evidence.decidedBy}`, "NOT_PROVEN, attempt 2 did not finish");
  assert.equal(evidence.approvedHash, "hash");
  assert.deepEqual(evidence.checks, []);
});

test("a delivery that did not start is NOT_PROVEN", (t) => {
  const evidence = finalEvidence("ABC-1", runFolder(t, []), ["skipped", "skipped"], ENV);
  assert.equal(evidence.verdict, "NOT_PROVEN");
  assert.match(describeDelivery(evidence), /None\./);
});

test("the release check refuses another commit, another verdict and a test run", (t) => {
  const final = (evidence: object) =>
    finalEvidence("ABC-1", runFolder(t, [{ evidence, builder: { total_cost_usd: 0 } }]), ["success", "skipped"], ENV);
  const good = final(attempt("ACCEPTED", null));
  assert.match(releaseProblems(good, "c".repeat(40)).join(), /but the accepted commit is a{40}/);
  assert.match(releaseProblems(good, "").join(), /head is missing/);
  assert.match(releaseProblems(final(attempt("REJECTED", "uat")), SHA).join(), /REJECTED, not ACCEPTED/);
  assert.match(releaseProblems({ ...good, event: "push" }, SHA).join(), /started by the event push, not by hand/);
  assert.match(releaseProblems({ ...good, event: null }, SHA).join(), /event missing/);
  const testRun = final(attempt("ACCEPTED", null, "fixture x, no AI"));
  assert.match(releaseProblems(testRun, SHA).join(), /test run/);
  assert.match(describeDelivery(testRun), /^\*\*Test run/);
  assert.ok(releaseProblems(undefined as any, SHA).length > 0);
});

test("Linear gets the state and the receipt", async (t) => {
  const calls: any[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { query, variables } = JSON.parse(body);
    calls.push({ key: request.headers.authorization, variables });
    const data = query.startsWith("query") ? { issue: { id: "uuid", url: "https://issue", team: { states: { nodes: [{ id: "s1", name: "Agent Review" }] } } } }
      : query.includes("issueUpdate") ? { issueUpdate: { success: true } } : { commentCreate: { success: true } };
    response.end(JSON.stringify({ data }));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const run = runFolder(t, [{ evidence: attempt("ACCEPTED", null), builder: {} }]);
  const receipt = finishReceipt(finalEvidence("ABC-1", run, ["success"], ENV), "https://pr");
  assert.match(receipt.body, /^AGENT DONE\nResult: .*\nPull request: https:\/\/pr\n/);
  assert.equal(await sendReceipt("ABC-1", receipt, "key", url), "https://issue");
  assert.deepEqual(calls.map((call) => call.variables), [{ id: "ABC-1" }, { id: "uuid", stateId: "s1" }, { id: "uuid", body: receipt.body }]);
  assert.equal(calls[0].key, "key");
  await assert.rejects(sendReceipt("ABC-1", { state: "Missing", body: "" }, "key", url), /no state "Missing"/);
  const blocked = finishReceipt(finalEvidence("ABC-1", runFolder(t, []), ["skipped"], ENV), "");
  assert.equal(blocked.state, "Agent Needs Input");
  assert.match(blocked.body, /^AGENT BLOCKED\nResult: NOT_PROVEN/);
});
