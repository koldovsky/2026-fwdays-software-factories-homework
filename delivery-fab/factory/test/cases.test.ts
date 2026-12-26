import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { matches, parseCases, runCases, type Case } from "../cases.ts";
import { ticketTarget, type DataFiles } from "../targets.ts";
import { good, makeRepo } from "./repo.ts";

test("a service that does not answer in time fails the case, but one that cannot start is an error", async (t) => {
  const { repo, candidate } = makeRepo(t);
  const start = (files: object) => ticketTarget({}).target.start(repo, files as DataFiles);
  const cases: Case[] = [{ name: "slow", steps: [{ method: "GET", path: "/", expect: { status: 200 } }] }];
  candidate(good.replace('if (route === "GET /") {', 'if (route === "GET /") {\n    await new Promise(() => {});'));
  const { passed, failures } = await runCases(start, cases);
  assert.equal(passed, 0);
  assert.match(failures[0]!, /got no answer/);
  candidate('throw new Error("broken start");');
  await assert.rejects(runCases(start, cases), /did not start/);
});

test("a typo in a case is an error, not a weaker case", () => {
  const step = { method: "GET", path: "/", expect: { status: 200 } };
  const wrap = (changed: object) => JSON.stringify([{ name: "x", steps: [changed] }]);
  assert.equal(parseCases(wrap(step)).length, 1);
  for (const bad of [{ ...step, bodi: 1 }, { ...step, expect: { status: 200, jsn: [] } }, { ...step, expect: {} }]) {
    assert.throws(() => parseCases(wrap(bad)), /^Error: the cases are not valid$/);
  }
  for (const bad of ["", "secret", "[]", '[{"name":"x","steps":[]}]']) {
    assert.throws(() => parseCases(bad), /^Error: the cases are not valid$/);
  }
});

test("JSON is compared exactly", () => {
  const same = (expected: unknown, actual: unknown) => matches(expected, actual, new Map());
  assert.ok(same({ a: 1, b: [null, "x"] }, { b: [null, "x"], a: 1 }));
  assert.ok(!same({ a: 1 }, { a: 1, b: 2 }));
  assert.ok(!same({ a: 1 }, { a: "1" }));
  assert.ok(!same([1], { 0: 1 }));
  assert.ok(!same([1, 2], [2, 1]));
  assert.ok(same(["{{x}}", "{{y}}", "{{x}}"], ["1", "2", "1"]));
  assert.ok(!same(["{{x}}", "{{x}}"], ["1", "2"]), "the same name needs the same ID");
  assert.ok(!same(["{{x}}", "{{y}}"], ["1", "1"]), "two names need two IDs");
  assert.ok(!same("{{x}}", 5));
});
