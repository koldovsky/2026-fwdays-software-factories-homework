// A very small invented target in its own repository. It has no code of a real product.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { parseCases, runCases } from "../cases.ts";
import { checkCandidate, commitAll, commitWork, pushProblem } from "../check.ts";
import { runGate } from "../gate.ts";
import { git, passed } from "../run.ts";
import { startPage, targets, ticketTarget, type Target } from "../targets.ts";
import { locateTask, prepareTask } from "../task.ts";
import { goodSpec, goodTicket } from "./ticket.ts";

const PAGE = `import { createServer } from "node:http";
import { readFileSync } from "node:fs";
const server = createServer((request, response) => response.end(readFileSync(process.env.TOKEN_BURN_DATA_ROOT + "/word.txt", "utf8")));
server.listen(0, "127.0.0.1", () => console.log("Ready on http://127.0.0.1:" + server.address().port));
`;
const invented: Target = {
  ...targets.dashboard!,
  source: ["app", "lib"],
  uat: "uat-dashboard.json",
  install: (source) => mkdirSync(join(source, "node_modules"), { recursive: true }),
  checks: [["format", async () => passed("fine")]],
  start: (folder, files) => startPage(folder, files, ["app/server.mjs"]),
};
const word = (text: string) => [{ name: "page", files: { "word.txt": text }, steps: [{ method: "GET", path: "/", expect: { status: 200, includes: [text] } }] }];

function folderWith(t: TestContext, files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), "target-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), content);
  }
  git(folder, "init", "--quiet");
  return folder;
}

test("a case puts its data files where the page reads them", async (t) => {
  const folder = folderWith(t, { "app/server.mjs": PAGE });
  const result = await runCases((files) => startPage(folder, files, ["app/server.mjs"]), parseCases(JSON.stringify(word("seven"))));
  assert.deepEqual(result, { passed: 1, failures: [] });
});

test("a data file cannot leave its folder", () => {
  for (const name of ["../x", "/x", "a/../../x", "."]) {
    assert.throws(() => parseCases(JSON.stringify([{ ...word("a")[0], files: { [name]: "a" } }])), /not valid/, name);
  }
});

test("only the allowed file of another repository can change, and the spec is not a part of the change", async (t) => {
  const source = folderWith(t, { "app/server.mjs": PAGE, "lib/word.ts": "export const word = 1;\n" });
  const base = commitAll(source, "base");
  const on = { name: "dashboard", target: invented, allowed: ["lib/word.ts"] };
  const work = folderWith(t, { "app/server.mjs": PAGE, "lib/word.ts": "export const word = 2;\n", "tickets/ABC-1/spec.md": "x" });
  rmSync(join(work, ".git"), { recursive: true });
  const check = (candidate: string) => checkCandidate({ repo: source, base, candidate, on, hiddenCases: JSON.stringify(word("two")) });
  const candidate = commitWork(source, base, work, "test", on);
  assert.equal(git(source, "diff", "--name-only", base, candidate), "lib/word.ts");
  const evidence = await check(candidate);
  assert.equal(evidence.checks.find((entry) => entry.name === "hidden-tests")?.result, "passed");
  const push = (commit: string) => pushProblem({ repo: source, base, candidate: commit, hiddenCases: undefined }, on.allowed);
  assert.equal(push(candidate), undefined);
  assert.match(push("HEAD") ?? "", /not a commit/);
  writeFileSync(join(work, "app/server.mjs"), "// changed\n");
  assert.match(push(commitWork(source, base, work, "test", on)) ?? "", /outside lib\/word.ts/);
  writeFileSync(join(work, "app/server.mjs"), PAGE);
  git(source, "checkout", "--quiet", "--detach", candidate);
  assert.match(push(commitAll(source, "second")) ?? "", /not one commit on the base/);
  writeFileSync(join(work, "app/server.mjs"), "// changed\n");
  assert.equal((await check(commitWork(source, base, work, "test", on))).decidedBy, "scope");
});

test("a dashboard ticket needs the allowed files and the exact source commit", (t) => {
  const source = folderWith(t, {
    "lib/token-math.ts": "if (value >= 1_000_000) return;\n", "app/a.ts": "", "test/a.ts": "", "package.json": "{}", "tsconfig.json": "{}",
  });
  const base = commitAll(source, "base");
  const repo = folderWith(t, { "tickets/ABC-1/spec.md": goodSpec, "package.json": JSON.stringify({ scripts: { test: "true", typecheck: "true" } }) });
  const ticket = (extra: object) => {
    writeFileSync(join(repo, "tickets/ABC-1/ticket.json"), JSON.stringify({ ...goodTicket(), baseCommit: base, ...extra }));
    commitAll(repo, "ticket");
    return runGate(repo, "ABC-1");
  };
  assert.match(ticket({ target: "dashboard" }).problems.join(), /allowedFiles/);
  assert.match(ticket({ target: "dashboard", allowedFiles: ["package.json"] }).problems.join(), /may change/);
  assert.match(ticket({ target: "dashboard", allowedFiles: ["lib/../x"] }).problems.join(), /may change/);
  assert.match(ticket({ target: "other", allowedFiles: ["lib/a.ts"] }).problems.join(), /no target/);
  const { hash } = ticket({ target: "dashboard", allowedFiles: ["lib/token-math.ts"] });
  assert.deepEqual(locateTask(repo, "ABC-1", hash), { target: "dashboard", repository: "ybilodray/token-burn-dashboard", node: "26.15.1", base });

  const out = join(repo, "out");
  const task = prepareTask(repo, "ABC-1", hash, "dashboard-only-first-border", out, source);
  assert.equal(task.edit, "Edit(./lib/token-math.ts)");
  assert.equal(readFileSync(join(out, "fixture/1/lib/token-math.ts"), "utf8"), "if (value >= 999_500) return;\n");
  assert.ok(existsSync(join(out, "work/tickets/ABC-1/spec.md")) && !existsSync(join(out, "work/.git")));
  assert.throws(() => prepareTask(repo, "ABC-1", hash, "empty-id-accepted", out, source), /not for the target/);
  commitAll(source, "later");
  assert.throws(() => prepareTask(repo, "ABC-1", hash, "claude", out, source), /not at the base commit/);
});

test("a ticket without a target is for Request Inbox", () => {
  assert.deepEqual(ticketTarget({}).allowed, ["product/src/"]);
});
