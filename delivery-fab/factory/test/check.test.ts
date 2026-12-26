import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkCandidate, type Evidence } from "../check.ts";
import { good, hiddenCases, makeRepo } from "./repo.ts";

const outcome = (evidence: Evidence) => `${evidence.verdict} ${evidence.decidedBy}`;
const detail = (evidence: Evidence) => evidence.checks.find((check) => check.name === evidence.decidedBy)?.detail ?? "";

test("a change outside product/src/ is rejected before any code runs", async (t) => {
  const { repo, base, candidate } = makeRepo(t);
  writeFileSync(join(repo, "product/test/inbox.test.ts"), "");
  const evidence = await checkCandidate({ repo, base, candidate: candidate(good), hiddenCases });
  assert.equal(outcome(evidence), "REJECTED scope");
  assert.match(detail(evidence), /product\/test\/inbox.test.ts is outside/);
  assert.deepEqual(evidence.checks.slice(1).map((check) => check.result), Array(4).fill("not_run"));
});

test("a link instead of a file is rejected", async (t) => {
  const { repo, base, commit } = makeRepo(t);
  symlinkSync("/etc/passwd", join(repo, "product/src/server.ts"));
  assert.equal(outcome(await checkCandidate({ repo, base, candidate: commit(), hiddenCases })), "REJECTED scope");
});

test("a candidate without changes is rejected", async (t) => {
  const { repo, base } = makeRepo(t);
  assert.equal(outcome(await checkCandidate({ repo, base, candidate: base, hiddenCases })), "REJECTED scope");
});

test("a type error is rejected", async (t) => {
  const { repo, base, candidate } = makeRepo(t);
  const evidence = await checkCandidate({ repo, base, candidate: candidate(`${good}\nconst x: number = "1";\n`), hiddenCases });
  assert.equal(outcome(evidence), "REJECTED types");
  assert.match(detail(evidence), /server.ts.*TS2322/);
});

test("a service that does not start is rejected by the public tests, with the reason", async (t) => {
  const { repo, base, candidate } = makeRepo(t);
  const evidence = await checkCandidate({ repo, base, candidate: candidate('throw new Error("broken start");'), hiddenCases });
  assert.equal(outcome(evidence), "REJECTED public-tests");
  assert.match(detail(evidence), /broken start/);
});

test("missing evidence is never a pass", async (t) => {
  const { repo, base, candidate } = makeRepo(t);
  const input = { repo, base, candidate: candidate(good), hiddenCases };
  assert.equal(outcome(await checkCandidate({ ...input, hiddenCases: undefined })), "NOT_PROVEN hidden-tests");
  assert.equal(outcome(await checkCandidate({ ...input, hiddenCases: "[]" })), "NOT_PROVEN hidden-tests");
  assert.equal(outcome(await checkCandidate({ ...input, candidate: "0".repeat(40) })), "NOT_PROVEN scope");
  assert.equal(outcome(await checkCandidate({ ...input, base: "" })), "NOT_PROVEN scope");
});

test("a service that stops during a hidden test is rejected, and the evidence does not show the case", async (t) => {
  const { repo, base, candidate } = makeRepo(t);
  const crash = good.replace("if (!message)", 'if (message?.text === "secret-value") process.exit(1);\n    if (!message)');
  const secret = JSON.stringify([{ name: "secret-name", steps: [
    { method: "POST", path: "/messages", json: { messageId: "x", text: "secret-value" }, expect: { status: 201 } },
  ] }]);
  const evidence = await checkCandidate({ repo, base, candidate: candidate(crash), hiddenCases: secret });
  assert.equal(outcome(evidence), "REJECTED hidden-tests");
  assert.equal(detail(evidence), "0/1 passed");
  assert.doesNotMatch(JSON.stringify(evidence), /secret-/);
});

test("a comment that turns off the type check is rejected", async (t) => {
  const { repo, base, candidate } = makeRepo(t);
  for (const word of ["nocheck", "ignore", "expect-error"]) {
    const evidence = await checkCandidate({ repo, base, candidate: candidate(`// @ts-${word}\n${good}`), hiddenCases });
    assert.equal(outcome(evidence), "REJECTED types");
    assert.match(detail(evidence), new RegExp(`server.ts turns off the type check with @ts-${word}`));
  }
});

test("the evidence identifies the hidden cases by hash", async (t) => {
  const { repo, base } = makeRepo(t);
  const hash = async (text: string | undefined) =>
    (await checkCandidate({ repo, base, candidate: base, hiddenCases: text })).hiddenCasesSha256;
  assert.equal(await hash("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(await hash(undefined), null);
});

test("a failed hidden test shows only the count", async (t) => {
  const { repo, base, candidate } = makeRepo(t);
  const wrong = JSON.stringify([{ name: "secret-name", steps: [{ method: "GET", path: "/", expect: { status: 418 } }] }]);
  const evidence = await checkCandidate({ repo, base, candidate: candidate(good), hiddenCases: wrong });
  assert.equal(outcome(evidence), "REJECTED hidden-tests");
  assert.equal(detail(evidence), "0/1 passed");
});

test("the candidate cannot read the checker's environment or start a process", async (t) => {
  const { repo, base, candidate } = makeRepo(t);
  const spy = `import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
if (Object.keys(process.env).join() !== "PORT") throw new Error("extra environment");
let denied = 0;
try { readFileSync(\`/proc/\${process.ppid}/environ\`); } catch { denied += 1; }
try { spawnSync("/bin/true"); } catch { denied += 1; }
if (denied !== 2) throw new Error("not isolated");
${good}`;
  const evidence = await checkCandidate({ repo, base, candidate: candidate(spy), hiddenCases });
  assert.equal(outcome(evidence), "ACCEPTED null", detail(evidence));
});

test("the command writes the evidence file and sets the exit code", (t) => {
  const { repo, base, candidate } = makeRepo(t);
  const run = (env: NodeJS.ProcessEnv) => spawnSync(
    process.execPath,
    [join(import.meta.dirname, "../check.ts"), "--base", base, "--candidate", sha, "--out", "out"],
    { cwd: repo, encoding: "utf8", env: { PATH: process.env.PATH, ...env } },
  );
  const sha = candidate(good);
  assert.equal(run({}).status, 2);
  const accepted = run({ HOLDOUT_CASES: hiddenCases });
  assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
  const evidence = JSON.parse(readFileSync(join(repo, "out/evidence.json"), "utf8")) as Evidence;
  assert.equal(evidence.verdict, "ACCEPTED");
  assert.equal(evidence.candidate, sha);
  assert.deepEqual(evidence.checks.map((check) => check.name), ["scope", "types", "public-tests", "hidden-tests", "uat"]);
});
