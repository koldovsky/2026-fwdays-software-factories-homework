// Check line without AI. It runs the checks in order, stops at the first failure and writes evidence.
// Usage: HOLDOUT_CASES=<json> npm run check -- --base <sha> (--candidate <sha> | --work <folder>)
//        [--ticket <ID>] [--source <folder>] [--context <file>] [--before-review] [--out <folder>]
// With --hidden-fd <number> the hidden cases come from an open file, so no process has them in its environment.
import { createHash } from "node:crypto";
import { closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parseCases, runCases, type Start } from "./cases.ts";
import { failed, git, notProven, passed, type Outcome } from "./run.ts";
import { isAllowed, linkPackages, readTicketTarget, ticketTarget, type TicketTarget } from "./targets.ts";

export type Verdict = "ACCEPTED" | "REJECTED" | "NOT_PROVEN";
export type CheckRecord = { name: string; result: Outcome["result"] | "not_run"; detail: string; startedAt?: string; milliseconds?: number };
export type Evidence = {
  verdict: Verdict; decidedBy: string | null; base: string; candidate: string;
  checkerVersion: string; hiddenCasesSha256: string | null; node: string; context?: unknown; review?: unknown; run: string | null; checks: CheckRecord[];
};
export type Input = { repo: string; base: string; candidate: string; hiddenCases: string | undefined; on?: TicketTarget };

export function commitAll(folder: string, message: string): string {
  git(folder, "add", "--all", "--force");
  git(folder, "-c", "user.name=delivery-fab", "-c", "user.email=delivery-fab@localhost", "commit", "--quiet", "--allow-empty", "-m", message);
  return git(folder, "rev-parse", "HEAD");
}

/** Makes one commit on the base from the builder's folder. A file that the builder adds or deletes shows in the scope check. */
export function commitWork(repo: string, base: string, work: string, message: string, { target } = ticketTarget({})): string {
  const folder = mkdtempSync(join(tmpdir(), "work-"));
  try {
    if (existsSync(join(work, ".git"))) throw new Error("the builder's folder must not contain .git");
    git(repo, "worktree", "add", "--detach", folder, base);
    for (const path of target.source) rmSync(join(folder, path), { recursive: true, force: true });
    cpSync(work, folder, { recursive: true });
    // The spec is in this repository. In another repository it must not be a part of the change.
    if (target.repository) rmSync(join(folder, "tickets"), { recursive: true, force: true });
    return commitAll(folder, message);
  } finally {
    rmSync(folder, { recursive: true, force: true });
    git(repo, "worktree", "prune");
  }
}

/** What the builder may read before its next attempt. Hidden tests give only the count. */
export function feedback(evidence: Evidence): string {
  const check = evidence.checks.find((entry) => entry.name === evidence.decidedBy);
  return check ? `The check "${check.name}" gave this result:\n\n${check.detail}\n` : "";
}

/** The verdict stays NOT_PROVEN until the AI review has a result, also when its job crashes. */
export function waitForReview(evidence: Evidence): void {
  const waiting = evidence.verdict === "ACCEPTED";
  evidence.checks.push({ name: "ai-review", result: "not_run", detail: waiting ? "no result yet" : `stopped after ${evidence.decidedBy}` });
  if (waiting) Object.assign(evidence, { verdict: "NOT_PROVEN", decidedBy: "ai-review" });
}

function checkScope({ repo, base, candidate }: Input, allowed: string[]): { outcome: Outcome; files: string[] } {
  const parts = git(repo, "diff", "--raw", "--no-renames", "-z", base, candidate).split("\0");
  const files: string[] = [];
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const mode = parts[index]!.split(" ")[1];
    const path = parts[index + 1]!;
    if (!isAllowed(path, allowed)) return { outcome: failed(`${path} is outside ${allowed.join(", ")}`), files };
    if (mode === "000000") continue;
    if (mode !== "100644") return { outcome: failed(`${path} is not a plain file`), files };
    files.push(path);
  }
  return { outcome: parts.length > 1 ? passed(`changed: ${files.join(", ") || "only deleted files"}`) : failed("no file changed"), files };
}

/** The finish job calls this before a push. It reads Git only and runs no candidate code. */
export function pushProblem(input: Input, allowed: string[]): string | undefined {
  const { repo, base, candidate } = input;
  if (!/^[0-9a-f]{40}$/.test(candidate)) return "the candidate is not a commit";
  if (git(repo, "rev-list", "--parents", "-n", "1", candidate) !== `${candidate} ${base}`) return "the candidate is not one commit on the base";
  const { outcome } = checkScope(input, allowed);
  return outcome.result === "passed" ? undefined : outcome.detail;
}

function checkComments(folder: string, files: string[]): Outcome | undefined {
  for (const file of files) {
    const comment = /@ts-(nocheck|ignore|expect-error)/.exec(readFileSync(join(folder, file), "utf8"));
    if (comment) return failed(`${file} turns off the type check with ${comment[0]}`);
  }
  return undefined;
}

async function checkHiddenTests(start: Start, text: string | undefined): Promise<Outcome> {
  if (!text) return notProven("the hidden cases are missing");
  try {
    const cases = parseCases(text);
    const result = await runCases(start, cases);
    const detail = `${result.passed}/${cases.length} passed`;
    return result.failures.length === 0 ? passed(detail) : failed(detail);
  } catch {
    return notProven("the hidden tests did not finish"); // The error can quote a hidden case.
  }
}

async function checkUat(start: Start, file: string): Promise<Outcome> {
  const cases = parseCases(readFileSync(join(import.meta.dirname, file), "utf8"));
  const result = await runCases(start, cases);
  const detail = [`${result.passed}/${cases.length} passed`, ...result.failures].join("\n");
  return result.failures.length === 0 ? passed(detail) : failed(detail);
}

export async function checkCandidate(input: Input): Promise<Evidence> {
  const folder = mkdtempSync(join(tmpdir(), "candidate-"));
  const { target, allowed } = input.on ?? ticketTarget({});
  const start: Start = (files) => target.start(folder, files);
  let changed: string[] = [];
  const steps: [string, () => Outcome | Promise<Outcome>][] = [
    ["scope", () => {
      const { outcome, files } = checkScope(input, allowed);
      changed = files;
      if (outcome.result !== "passed") return outcome;
      git(input.repo, "worktree", "add", "--detach", folder, input.candidate);
      linkPackages(target, input.repo, folder);
      return outcome;
    }],
    ...target.checks.map(([name, run]): [string, () => Outcome | Promise<Outcome>] =>
      [name, () => (name === "types" && checkComments(folder, changed)) || run(folder)]),
    ["hidden-tests", () => checkHiddenTests(start, input.hiddenCases)],
    ["uat", () => checkUat(start, target.uat)],
  ];

  const checks: CheckRecord[] = [];
  let stopped: CheckRecord | undefined;
  for (const [name, run] of steps) {
    if (stopped) {
      checks.push({ name, result: "not_run", detail: `stopped after ${stopped.name}` });
      continue;
    }
    const start = Date.now();
    let outcome: Outcome;
    try {
      outcome = await run();
    } catch (error) {
      outcome = notProven(`the check did not finish: ${(error as Error).message}`.slice(0, 3000));
    }
    const record = { name, ...outcome, startedAt: new Date(start).toISOString(), milliseconds: Date.now() - start };
    checks.push(record);
    if (record.result !== "passed") stopped = record;
  }
  rmSync(folder, { recursive: true, force: true });
  git(input.repo, "worktree", "prune");

  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: runId } = process.env;
  return {
    verdict: !stopped ? "ACCEPTED" : stopped.result === "failed" ? "REJECTED" : "NOT_PROVEN",
    decidedBy: stopped?.name ?? null,
    base: input.base,
    candidate: input.candidate,
    checkerVersion: git(import.meta.dirname, "describe", "--always", "--dirty", "--abbrev=40", "--exclude=*"),
    // The hash shows that two runs used the same hidden cases. The cases stay secret.
    hiddenCasesSha256: input.hiddenCases ? createHash("sha256").update(input.hiddenCases).digest("hex") : null,
    node: process.version,
    run: runId ? `${server}/${repository}/actions/runs/${runId}` : null,
    checks,
  };
}

export function writeEvidence(folder: string, evidence: Evidence): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  writeFileSync(join(folder, "feedback.md"), feedback(evidence));
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      base: { type: "string", default: "" }, candidate: { type: "string", default: "" }, work: { type: "string" },
      ticket: { type: "string" }, source: { type: "string", default: "." }, "hidden-fd": { type: "string" },
      context: { type: "string" }, "before-review": { type: "boolean" }, out: { type: "string", default: ".local/check" },
    },
  });
  const hiddenCases = values["hidden-fd"] ? readFileSync(Number(values["hidden-fd"]), "utf8").trim() : process.env.HOLDOUT_CASES;
  if (values["hidden-fd"]) closeSync(Number(values["hidden-fd"])); // No child process can read them again.
  delete process.env.HOLDOUT_CASES;
  const repo = resolve(values.source);
  const on = values.ticket ? readTicketTarget(".", values.ticket) : ticketTarget({});
  const candidate = values.work ? commitWork(repo, values.base, values.work, "Candidate from the delivery factory", on) : values.candidate;
  const evidence = await checkCandidate({ repo, base: values.base, candidate, hiddenCases, on });
  if (values.context) evidence.context = JSON.parse(readFileSync(values.context, "utf8"));
  if (values["before-review"]) waitForReview(evidence);
  writeEvidence(values.out, evidence);
  for (const { name, result, detail } of evidence.checks) console.log(`${name}: ${result}. ${detail}`);
  console.log(`${evidence.verdict}${evidence.decidedBy ? ` by ${evidence.decidedBy}` : ""}`);
  process.exitCode = { ACCEPTED: 0, REJECTED: 1, NOT_PROVEN: 2 }[evidence.verdict];
}
