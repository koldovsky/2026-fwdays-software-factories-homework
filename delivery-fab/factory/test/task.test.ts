import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { checkCandidate, commitWork, feedback } from "../check.ts";
import { runGate } from "../gate.ts";
import { prepareTask } from "../task.ts";
import { good, hiddenCases, makeRepo } from "./repo.ts";
import { goodSpec, goodTicket } from "./ticket.ts";

function approvedRepo(t: TestContext) {
  const { repo, commit } = makeRepo(t);
  mkdirSync(join(repo, "product/src"), { recursive: true });
  writeFileSync(join(repo, "product/src/server.ts"), "// The service has no features yet.\n");
  const start = commit();
  mkdirSync(join(repo, "tickets/ABC-1"), { recursive: true });
  writeFileSync(join(repo, "tickets/ABC-1/ticket.json"), JSON.stringify({ ...goodTicket(), baseCommit: start }));
  writeFileSync(join(repo, "tickets/ABC-1/spec.md"), goodSpec);
  return { repo, head: commit(), commit, hash: runGate(repo, "ABC-1").hash, out: join(repo, ".local/task") };
}

test("a planted defect is rejected, and the second attempt is accepted", async (t) => {
  const { repo, head, hash, out } = approvedRepo(t);
  const task = prepareTask(repo, "ABC-1", hash, "duplicate-after-another-message", out);
  assert.deepEqual(task, { hash, attempts: 2, minutes: 15, usd: 2, edit: "Edit(./product/src/**)" });
  const attempt = async (number: number) => {
    writeFileSync(join(out, "work/product/src/server.ts"), readFileSync(join(out, `fixture/${number}/product/src/server.ts`)));
    const candidate = commitWork(repo, head, join(out, "work"), "test");
    return checkCandidate({ repo, base: head, candidate, hiddenCases });
  };
  const first = await attempt(1);
  assert.equal(`${first.verdict} ${first.decidedBy}`, "REJECTED hidden-tests");
  assert.equal(feedback(first), 'The check "hidden-tests" gave this result:\n\n1/2 passed\n');
  const second = await attempt(2);
  assert.equal(second.verdict, "ACCEPTED");
  assert.equal(feedback(second), "");
});

test("the builder gets the product and the spec, but not the ticket or the factory", (t) => {
  const { repo, hash, out } = approvedRepo(t);
  prepareTask(repo, "ABC-1", hash, "claude", out);
  assert.ok(existsSync(join(out, "work/product/test/inbox.test.ts")));
  assert.equal(readFileSync(join(out, "work/tickets/ABC-1/spec.md"), "utf8"), goodSpec);
  assert.match(readFileSync(join(out, "prompt.md"), "utf8"), /Read `tickets\/ABC-1\/spec.md`/);
  for (const hidden of ["work/tickets/ABC-1/ticket.json", "work/factory", "work/control", "work/.git", "fixture"]) {
    assert.ok(!existsSync(join(out, hidden)), hidden);
  }
});

test("a delivery without a valid approval, or on a changed product, does not start", (t) => {
  const { repo, commit, hash, out } = approvedRepo(t);
  assert.throws(() => prepareTask(repo, "ABC-1", "", "claude", out), /approval is not valid/);
  assert.throws(() => prepareTask(repo, "ABC-1", hash, "no-such-fixture", out), /no fixture has the name/);
  writeFileSync(join(repo, "product/src/server.ts"), "// Another change.\n");
  commit();
  assert.throws(() => prepareTask(repo, "ABC-1", hash, "claude", out), /product\/ changed after the base commit/);
});

test("files that the builder adds or deletes outside product/src/ are found", async (t) => {
  const { repo, head, hash, out } = approvedRepo(t);
  prepareTask(repo, "ABC-1", hash, "claude", out);
  const work = join(out, "work");
  writeFileSync(join(work, "product/src/server.ts"), good);
  mkdirSync(join(work, "factory"));
  writeFileSync(join(work, "factory/check.ts"), "");
  const evidence = await checkCandidate({ repo, base: head, candidate: commitWork(repo, head, work, "test"), hiddenCases });
  assert.equal(`${evidence.verdict} ${evidence.decidedBy}`, "REJECTED scope");
  assert.match(feedback(evidence), /factory\/check.ts is outside/);
  assert.ok(!existsSync(join(repo, "factory/check.ts")), "the checker's own files do not change");
  mkdirSync(join(work, ".git"));
  assert.throws(() => commitWork(repo, head, work, "test"), /must not contain .git/);
});
