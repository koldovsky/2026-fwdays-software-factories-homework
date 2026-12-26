// AI review. "prepare" makes the reviewer's folder. "judge" repeats each high finding on a new service.
// Usage: node factory/review.ts prepare --ticket <ID> [--source <folder>] --evidence <folder> --out <folder>
//        node factory/review.ts judge --ticket <ID> [--source <folder>] --evidence <folder> --result <file> --reviewer <text>
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { parseCases, runCases } from "./cases.ts";
import { writeEvidence, type Evidence } from "./check.ts";
import { git, type Outcome } from "./run.ts";
import { linkPackages, readTicketTarget, ticketTarget } from "./targets.ts";

type Finding = { severity: string; file: string; quote: string; problem: string; steps: unknown[]; files?: object; status?: string };

const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));

/** The reviewer gets the spec, the change and the check results, but never the builder's messages. */
export async function prepareReview(repo: string, evidence: Evidence, spec: { name: string; file: string }, out: string, { target } = ticketTarget({})): Promise<void> {
  const work = join(out, "work");
  mkdirSync(work, { recursive: true });
  await withCandidate(repo, evidence.candidate, (folder) => {
    for (const path of target.source) cpSync(join(folder, path), join(work, path), { recursive: true });
  });
  mkdirSync(dirname(join(work, spec.name)), { recursive: true });
  cpSync(spec.file, join(work, spec.name));
  writeFileSync(join(work, "change.diff"), git(repo, "diff", evidence.base, evidence.candidate));
  writeFileSync(join(work, "checks.json"), JSON.stringify(evidence.checks, null, 2));
  const prompt = readFileSync(join(import.meta.dirname, "prompts/review.md"), "utf8");
  writeFileSync(join(out, "prompt.md"), prompt.replaceAll("{{spec}}", spec.name).replaceAll("{{code}}", target.source.map((path) => `\`${path}\``).join(", ")));
}

async function withCandidate(repo: string, candidate: string, run: (folder: string) => void | Promise<void>): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), "review-"));
  try {
    git(repo, "worktree", "add", "--detach", folder, candidate);
    await run(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
    git(repo, "worktree", "prune");
  }
}

/** Bad output is an error, and the caller turns it into NOT_PROVEN. It is never "zero findings". */
function readFindings(result: any): Finding[] {
  const findings = result?.structured_output?.findings;
  if (result?.is_error || !Array.isArray(findings)) throw new Error("the reviewer gave no valid result");
  for (const finding of findings) {
    const texts = [finding?.file, finding?.quote, finding?.problem];
    if (!["high", "medium", "low"].includes(finding?.severity) || !texts.every((text) => typeof text === "string" && text.trim())) {
      throw new Error("a finding has a missing field");
    }
  }
  return findings;
}

export async function judge(repo: string, evidence: Evidence, result: any, { target } = ticketTarget({})): Promise<Outcome & { findings: Finding[] }> {
  let findings: Finding[] = [];
  try {
    findings = readFindings(result);
    const files = git(repo, "ls-tree", "-r", "--name-only", evidence.candidate).split("\n");
    const problems: string[] = [];
    await withCandidate(repo, evidence.candidate, async (folder) => {
      for (const finding of findings) {
        const quoted = files.includes(finding.file) && readFileSync(join(folder, finding.file), "utf8").includes(finding.quote);
        if (finding.severity !== "high") {
          finding.status = quoted ? "for the person who merges" : "the quote is not in the file";
          continue;
        }
        if (target.repository && !existsSync(join(folder, "node_modules"))) linkPackages(target, repo, folder);
        const cases = parseCases(JSON.stringify([{ name: "review", files: finding.files, steps: finding.steps }]));
        const { failures } = await runCases((data) => target.start(folder, data), cases);
        // The requests are the proof. A quote with a small copy mistake does not change the result.
        finding.status = (failures.length > 0 ? "reproduced" : "not reproduced") + (quoted ? "" : ", the quote is not in the file");
        if (failures.length > 0) problems.push(`${finding.problem}\n${failures[0]}`);
      }
    });
    if (problems.length > 0) return { result: "failed", detail: problems.join("\n\n"), findings };
    return { result: "passed", detail: `${findings.length} findings, no high finding was reproduced`, findings };
  } catch (error) {
    return { result: "not_proven", detail: `the review is not usable: ${(error as Error).message}`, findings };
  }
}

export async function addReview(repo: string, evidence: Evidence, result: any, reviewer: string, on = ticketTarget({})): Promise<void> {
  if (evidence.decidedBy !== "ai-review") throw new Error("this evidence does not wait for a review");
  const startedAt = new Date();
  const { findings, ...outcome } = await judge(repo, evidence, result, on);
  evidence.checks[evidence.checks.length - 1] = {
    name: "ai-review", ...outcome, startedAt: startedAt.toISOString(), milliseconds: Date.now() - startedAt.getTime(),
  };
  evidence.review = { reviewer, costUsdEstimate: result?.total_cost_usd ?? null, findings };
  evidence.verdict = ({ passed: "ACCEPTED", failed: "REJECTED", not_proven: "NOT_PROVEN" } as const)[outcome.result];
  evidence.decidedBy = outcome.result === "passed" ? null : "ai-review";
}

if (import.meta.main) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      evidence: { type: "string", default: ".local/check" }, out: { type: "string", default: ".local/review" },
      result: { type: "string", default: ".local/reviewer.json" }, reviewer: { type: "string", default: "" }, ticket: { type: "string", default: "" },
      source: { type: "string", default: "." },
    },
  });
  const evidence: Evidence = readJson(join(values.evidence, "evidence.json"));
  const on = readTicketTarget(".", values.ticket);
  if (positionals[0] === "prepare") {
    const name = `tickets/${values.ticket}/spec.md`;
    await prepareReview(values.source, evidence, { name, file: name }, values.out, on);
  } else {
    let result: unknown;
    try { result = readJson(values.result); } catch { result = undefined; }
    await addReview(values.source, evidence, result, values.reviewer, on);
    writeEvidence(values.evidence, evidence);
    console.log(`${evidence.verdict}: ${evidence.checks.at(-1)!.detail}`);
  }
}
