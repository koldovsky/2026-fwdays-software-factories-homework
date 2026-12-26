import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { feedback, waitForReview, type Evidence } from "../check.ts";
import { fixtureCode } from "../fixtures.ts";
import { addReview, prepareReview } from "../review.ts";
import { makeRepo } from "./repo.ts";

const fixtureReview = () => JSON.parse(readFileSync(join(import.meta.dirname, "../../control/review.json"), "utf8"));

/** Evidence of a candidate that passed all checks without AI. */
function passedChecks(t: TestContext, fixture: string) {
  const { repo, base, candidate } = makeRepo(t);
  mkdirSync(join(repo, "tickets/ABC-1"), { recursive: true });
  writeFileSync(join(repo, "tickets/ABC-1/spec.md"), "# Spec\n");
  const evidence = {
    verdict: "ACCEPTED", decidedBy: null, base, candidate: candidate(fixtureCode(fixture)),
    checks: [{ name: "uat", result: "passed", detail: "2/2 passed" }],
  } as unknown as Evidence;
  waitForReview(evidence);
  return { repo, evidence };
}

test("before the review has a result, nothing is accepted", (t) => {
  const { evidence } = passedChecks(t, "good");
  assert.equal(`${evidence.verdict} ${evidence.decidedBy}`, "NOT_PROVEN ai-review");
  const rejected = { verdict: "REJECTED", decidedBy: "types", checks: [] } as unknown as Evidence;
  waitForReview(rejected);
  assert.equal(`${rejected.verdict} ${rejected.decidedBy}`, "REJECTED types");
  assert.equal(rejected.checks.at(-1)!.detail, "stopped after types");
});

test("a high finding that is reproduced rejects the planted defect, and the builder sees why", async (t) => {
  const { repo, evidence } = passedChecks(t, "other-case-is-repeat");
  await addReview(repo, evidence, fixtureReview(), "test");
  assert.equal(`${evidence.verdict} ${evidence.decidedBy}`, "REJECTED ai-review");
  assert.match(feedback(evidence), /upper and lower case[^]*answered 200[^]*expected status 201/);
});

test("the same finding on the good version is not reproduced, so it does not reject", async (t) => {
  const { repo, evidence } = passedChecks(t, "good");
  await addReview(repo, evidence, fixtureReview(), "test");
  assert.equal(`${evidence.verdict} ${evidence.decidedBy}`, "ACCEPTED null");
  assert.equal((evidence.review as any).findings[0].status, "not reproduced");
});

test("a review without findings passes, and a low finding is only reported", async (t) => {
  const { repo, evidence } = passedChecks(t, "good");
  const low = { severity: "low", file: "product/src/server.ts", quote: "not there", problem: "Small thing", steps: [] };
  const copy = structuredClone(evidence);
  await addReview(repo, evidence, { structured_output: { findings: [] } }, "test");
  assert.equal(evidence.verdict, "ACCEPTED");
  await addReview(repo, copy, { structured_output: { findings: [low] } }, "test");
  assert.equal(copy.verdict, "ACCEPTED");
  assert.equal((copy.review as any).findings[0].status, "the quote is not in the file");
});

test("bad or missing review output is NOT_PROVEN", async (t) => {
  const { repo, evidence } = passedChecks(t, "good");
  const change = (fields: object) => {
    const review = fixtureReview();
    Object.assign(review.structured_output.findings[0], fields);
    return review;
  };
  const bad: [string, unknown][] = [
    ["no file", undefined],
    ["text instead of findings", { result: "Looks good to me" }],
    ["an error", { ...fixtureReview(), is_error: true }],
    ["an unknown severity", change({ severity: "HIGH!" })],
    ["no problem text", change({ problem: "" })],
    ["a high finding without steps", change({ steps: [] })],
  ];
  for (const [name, result] of bad) {
    const copy = structuredClone(evidence);
    await addReview(repo, copy, result, "test");
    assert.equal(`${copy.verdict} ${copy.decidedBy}`, "NOT_PROVEN ai-review", name);
  }
});

test("a wrong quote does not hide a real defect and does not reject a good version", async (t) => {
  for (const [fixture, verdict, status] of [
    ["other-case-is-repeat", "REJECTED", "reproduced, the quote is not in the file"],
    ["good", "ACCEPTED", "not reproduced, the quote is not in the file"],
  ] as const) {
    const { repo, evidence } = passedChecks(t, fixture);
    const review = fixtureReview();
    Object.assign(review.structured_output.findings[0], { file: "../../etc/passwd", quote: "const invented = 1;" });
    await addReview(repo, evidence, review, "test");
    assert.equal(evidence.verdict, verdict);
    assert.equal((evidence.review as any).findings[0].status, status);
  }
});

test("a rejected candidate cannot get a review that accepts it", async (t) => {
  const { repo, evidence } = passedChecks(t, "good");
  Object.assign(evidence, { verdict: "REJECTED", decidedBy: "types" });
  await assert.rejects(addReview(repo, evidence, fixtureReview(), "test"), /does not wait for a review/);
});

test("the reviewer gets the spec, the change and the check results, and nothing else", async (t) => {
  const { repo, evidence } = passedChecks(t, "good");
  const out = join(repo, ".local/review");
  await prepareReview(repo, evidence, { name: "tickets/ABC-1/spec.md", file: join(repo, "tickets/ABC-1/spec.md") }, out);
  for (const file of ["change.diff", "checks.json", "product/src/server.ts", "product/test/inbox.test.ts", "tickets/ABC-1/spec.md"]) {
    assert.ok(existsSync(join(out, "work", file)), file);
  }
  for (const file of ["control", "factory", ".git", "builder.json"]) assert.ok(!existsSync(join(out, "work", file)), file);
  assert.match(readFileSync(join(out, "work/change.diff"), "utf8"), /^\+createServer/m);
});
