import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { freezeHash, runGate, ticketProblems } from "../gate.ts";
import { goodSpec, goodTicket } from "./ticket.ts";

const SCRIPTS = ["test", "typecheck"];
const problemsOf = (change: (ticket: any) => void, spec = goodSpec): string[] => {
  const ticket = goodTicket();
  change(ticket);
  return ticketProblems(ticket, spec, "ABC-1", SCRIPTS);
};

function project(t: TestContext, ticket: unknown = goodTicket()): string {
  const root = mkdtempSync(join(tmpdir(), "gate-"));
  t.after(() => rmSync(root, { recursive: true }));
  mkdirSync(join(root, "tickets/ABC-1"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { test: "x", typecheck: "x" } }));
  writeFileSync(join(root, "tickets/ABC-1/ticket.json"), JSON.stringify(ticket));
  writeFileSync(join(root, "tickets/ABC-1/spec.md"), goodSpec);
  return root;
}

test("a complete ticket is ready", () => {
  assert.deepEqual(problemsOf(() => {}), []);
});

// Remove each field in turn, so that a field the gate forgets makes this test fail.
function paths(value: object, prefix = ""): string[] {
  return Object.entries(value).flatMap(([key, child]) =>
    typeof child === "object" && !Array.isArray(child) ? paths(child, `${prefix}${key}.`) : [prefix + key]);
}
for (const path of paths(goodTicket())) {
  test(`a ticket without ${path} is refused`, () => {
    const problems = problemsOf((ticket) => {
      const keys = path.split(".");
      const last = keys.pop()!;
      delete keys.reduce((at, key) => at[key], ticket)[last];
    });
    assert.equal(problems.length, 1, problems.join("; "));
    assert.ok(problems[0]!.includes(path), problems[0]);
  });
}

for (const field of ["id", "text", "check", "expected", "responsible"]) {
  test(`a criterion without ${field} is refused`, () => {
    const problems = problemsOf((ticket) => delete ticket.criteria[1][field]);
    assert.equal(problems.length, 1);
    assert.match(problems[0]!, new RegExp(`has no ${field}$`));
  });
}

const refusals: [string, (ticket: any) => void, RegExp][] = [
  ["placeholder text", (t) => { t.rollback = "TODO"; }, /missing field: rollback/],
  ["blank text", (t) => { t.owner = "  "; }, /missing field: owner/],
  ["an empty list", (t) => { t.forbiddenActions = []; }, /missing field: forbiddenActions/],
  ["no criteria", (t) => { t.criteria = []; }, /missing field: criteria/],
  ["a check that is not a command", (t) => { t.criteria[0].check = "it looks good"; }, /not an npm script/],
  ["a check that does not exist", (t) => { t.criteria[0].check = "npm run magic"; }, /not an npm script/],
  ["a repeated criterion ID", (t) => { t.criteria[1].id = "AC-1"; }, /appears twice/],
  ["a criterion that the spec does not name", (t) => { t.criteria[1].id = "AC-9"; }, /AC-9 is not in spec.md/],
  ["the ID of another ticket", (t) => { t.id = "ABC-2"; }, /does not match the folder/],
  ["a short commit SHA", (t) => { t.baseCommit = "0123456"; }, /full commit SHA/],
  ["version 0", (t) => { t.version = 0; }, /version/],
  ["too little total time", (t) => { t.limits.minutesTotal = 20; }, /conflicting limits: 2 attempts need 30 minutes/],
  ["too little total money", (t) => { t.limits.usdTotal = 3; }, /conflicting limits: 2 attempts need 4 usd/],
  ["too many attempts", (t) => { t.limits.attempts = 3; t.limits.minutesTotal = t.limits.usdTotal = 99; }, /factory maximum is 2/],
  ["half an attempt", (t) => { t.limits.attempts = 1.5; }, /whole number/],
  ["a limit written as text", (t) => { t.limits.usdTotal = "4"; }, /limits.usdTotal/],
];
for (const [name, change, expected] of refusals) {
  test(`a ticket with ${name} is refused`, () => {
    const problems = problemsOf(change);
    assert.equal(problems.length, 1, problems.join("; "));
    assert.match(problems[0]!, expected);
  });
}

test("an empty spec is refused", () => {
  assert.ok(problemsOf(() => {}, " \n").includes("spec.md is empty"));
});

test("a change to the ticket or the spec makes the approval invalid", (t) => {
  for (const file of ["ticket.json", "spec.md"]) {
    const root = project(t);
    const { hash } = runGate(root, "ABC-1");
    assert.match(hash, /^[0-9a-f]{64}$/);
    assert.deepEqual(runGate(root, "ABC-1", hash).problems, []);
    appendFileSync(join(root, "tickets/ABC-1", file), " ");
    assert.match(runGate(root, "ABC-1", hash).problems.join(), /approval is not valid/);
  }
});

test("an empty approval is not an approval", (t) => {
  assert.match(runGate(project(t), "ABC-1", "").problems.join(), /approval is not valid/);
});

test("text that moves from the ticket to the spec changes the hash", () => {
  assert.notEqual(freezeHash(Buffer.from("ab"), Buffer.from("c")), freezeHash(Buffer.from("a"), Buffer.from("bc")));
});

test("a bad ID or a missing or broken ticket is refused", (t) => {
  const root = project(t);
  assert.match(runGate(root, "../ABC-1").problems.join(), /not a ticket ID/);
  assert.match(runGate(root, "ABC-2").problems.join(), /cannot read the ticket/);
  writeFileSync(join(root, "tickets/ABC-1/ticket.json"), "{");
  assert.match(runGate(root, "ABC-1").problems.join(), /cannot read the ticket/);
});

test("the command prints the result and sets the exit code", (t) => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [join(import.meta.dirname, "../gate.ts"), ...args], { encoding: "utf8" });
  const root = project(t);
  const ready = run("ABC-1", "--root", root);
  assert.equal(ready.status, 0, ready.stderr);
  assert.match(ready.stdout, /^READY ABC-1\nhash [0-9a-f]{64}\n$/);
  const refused = run("ABC-1", "--root", root, "--approved", "0".repeat(64));
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, /^REFUSED ABC-1\n- the approval is not valid/);
});

test("the empty template is refused", () => {
  const template = join(import.meta.dirname, "../../tickets/TEMPLATE");
  const ticket = JSON.parse(readFileSync(join(template, "ticket.json"), "utf8"));
  const problems = ticketProblems(ticket, readFileSync(join(template, "spec.md"), "utf8"), "ABC-1", SCRIPTS);
  for (const path of paths(goodTicket())) {
    if (path !== "criteria") assert.ok(problems.some((problem) => problem.includes(path)), `${path} is not refused`);
  }
});
