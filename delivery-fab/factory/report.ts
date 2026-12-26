// Final evidence of a delivery, the pull request text, and the release check.
// Usage: node factory/report.ts finish --ticket <ID> --run <folder> --results <result,result> [--out <folder>]
//        node factory/report.ts guard --ticket <ID> --source <folder> --base <sha> --head <sha> [--out <folder>]
//        node factory/report.ts release --evidence <file> --head <sha>
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { pushProblem, type Evidence } from "./check.ts";
import { readTicketTarget } from "./targets.ts";

type Attempt = {
  attempt: number; verdict: string; decidedBy: string | null; candidate: string | null;
  builderCostUsdEstimate: number | null; reviewCostUsdEstimate: number | null;
};
export type FinalEvidence = Omit<Evidence, "context" | "review"> & {
  ticket: string; target: string | null; repository: string | null; approvedHash: string | null; startedBy: string | null; event: string | null; runAttempt: number;
  builder: string | null; builderModel: string | null; review: any; attempts: Attempt[];
  costUsdEstimate: { known: number; complete: boolean }; release: { state: string; branch: string | null };
  linear: { url: string | null; claim: string; finish: string };
};

const readJson = (file: string): any => {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return undefined; }
};
const cost = (value: unknown) => (typeof value === "number" ? value : null);

/** `results` has the GitHub result of each attempt. An attempt counts only when all its jobs succeeded. */
export function finalEvidence(ticket: string, run: string, results: string[], env: NodeJS.ProcessEnv): FinalEvidence {
  let last: any, context: any;
  const attempts: Attempt[] = [];
  results.forEach((result, index) => {
    if (result === "skipped" || result === "") return;
    const attempt = index + 1;
    const evidence = readJson(join(run, `attempt-${attempt}`, "evidence.json"));
    const complete = result === "success" && evidence !== undefined;
    last = evidence;
    context ??= evidence?.context;
    attempts.push({
      attempt,
      verdict: complete ? evidence.verdict : "NOT_PROVEN",
      decidedBy: complete ? evidence.decidedBy : `attempt ${attempt} did not finish`,
      candidate: evidence?.candidate ?? null,
      builderCostUsdEstimate: cost(readJson(join(run, `builder-${attempt}`, "builder.json"))?.total_cost_usd),
      // No review ran when another check stopped the attempt. A review without a stored result has an unknown cost.
      reviewCostUsdEstimate: evidence?.review ? cost(evidence.review.costUsdEstimate) : evidence?.decidedBy === "ai-review" ? null : 0,
    });
  });
  const final = attempts.at(-1);
  const costs = attempts.flatMap((entry) => [entry.builderCostUsdEstimate, entry.reviewCostUsdEstimate]);
  const accepted = final?.verdict === "ACCEPTED";
  return {
    ticket,
    target: context?.target ?? null,
    repository: context?.repository || env.GITHUB_REPOSITORY || null,
    verdict: (final?.verdict ?? "NOT_PROVEN") as Evidence["verdict"],
    decidedBy: final ? final.decidedBy : "the approval or an earlier step stopped the delivery",
    approvedHash: context?.approvedHash ?? null,
    startedBy: env.GITHUB_ACTOR ?? null,
    event: env.GITHUB_EVENT_NAME ?? null,
    base: last?.base ?? env.GITHUB_SHA ?? "",
    candidate: last?.candidate ?? "",
    builder: context?.builder ?? null,
    builderModel: context?.builderModel ?? null,
    checkerVersion: last?.checkerVersion ?? "",
    hiddenCasesSha256: last?.hiddenCasesSha256 ?? null,
    node: last?.node ?? process.version,
    run: env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : null,
    runAttempt: Number(env.GITHUB_RUN_ATTEMPT ?? 1),
    checks: last?.checks ?? [],
    review: last?.review ?? null,
    attempts,
    costUsdEstimate: {
      known: Number(costs.reduce<number>((sum, value) => sum + (value ?? 0), 0).toFixed(4)),
      complete: attempts.length > 0 && !costs.includes(null),
    },
    linear: { url: env.LINEAR_URL || null, claim: env.LINEAR_CLAIM || "not used", finish: "not used" },
    release: {
      state: accepted ? "not released, a person decides" : "not released, a person takes over",
      branch: accepted ? `factory/${ticket}-${env.GITHUB_RUN_ID ?? "local"}-${env.GITHUB_RUN_ATTEMPT ?? 1}` : null,
    },
  };
}

const isTest = (evidence: FinalEvidence) =>
  (evidence.builder !== null && evidence.builder !== "claude") || /fixture/.test(evidence.review?.reviewer ?? "");
const cell = (value: unknown) => String(value ?? "unknown").split("\n")[0]!.replaceAll("|", "\\|").replaceAll("@", "@\u200b");
const table = (head: string[], rows: unknown[][]) =>
  [head, head.map(() => "---"), ...rows].map((row) => `| ${row.map(cell).join(" | ")} |`).join("\n");

export function describeDelivery(evidence: FinalEvidence): string {
  const { known, complete } = evidence.costUsdEstimate;
  const findings = (evidence.review?.findings ?? []).map((finding: any) => [finding.severity, finding.file, finding.problem, finding.status]);
  return `${isTest(evidence) ? "**Test run. A fixture replaced at least one AI agent. Do not merge.**\n\n" : ""}\
**${evidence.verdict}**${evidence.decidedBy ? `, decided by: ${evidence.decidedBy}` : ""}

${table(["Fact", "Value"], [
    ["Linear", evidence.linear.url ? `[${evidence.ticket}](${evidence.linear.url})` : `${evidence.ticket}, ${evidence.linear.claim}`],
    ["Hash of ticket and spec", evidence.approvedHash],
    ["Started by account", `${evidence.startedBy ?? "unknown"}, event ${evidence.event ?? "unknown"}`],
    ["Target", `${evidence.target ?? "unknown"}, repository ${evidence.repository ?? "unknown"}`],
    ["Base commit", evidence.base],
    ["Candidate commit", evidence.candidate || "none"],
    ["Builder", `${evidence.builder ?? "unknown"} ${evidence.builderModel ?? ""}`.trim()],
    ["Reviewer", evidence.review?.reviewer ?? "no result"],
    ["Checker version", evidence.checkerVersion || "unknown"],
    ["Cost of all attempts, estimate", `US$${known}${complete ? "" : " or more, because one cost is unknown"}`],
    ["Run", `${evidence.run ?? "local"}, run attempt ${evidence.runAttempt}`],
    ["Release", evidence.release.state],
  ])}

### Checks of the last attempt

${table(["Check", "Result", "Detail", "Started", "Seconds"], evidence.checks.map((check) =>
    [check.name, check.result, check.detail, check.startedAt ?? "-", ((check.milliseconds ?? 0) / 1000).toFixed(1)]))}

### Attempts

${table(["Attempt", "Verdict", "Decided by", "Builder US$", "Review US$"], evidence.attempts.map((entry) =>
    [entry.attempt, entry.verdict, entry.decidedBy ?? "all checks", entry.builderCostUsdEstimate, entry.reviewCostUsdEstimate]))}

### Review findings

${findings.length > 0 ? table(["Severity", "File", "Problem", "Status"], findings) : "None."}
`;
}

/** A candidate that changes more than the ticket allows is never pushed, whatever the evidence says. */
export function guardPush(evidence: FinalEvidence, problem: string | undefined): FinalEvidence {
  if (!problem) return evidence;
  return {
    ...evidence, verdict: "NOT_PROVEN", decidedBy: `before the push: ${problem}`,
    release: { state: "not released, a person takes over", branch: null },
  };
}

/** Only the exact commit that the factory accepted may be released. */
export function releaseProblems(evidence: FinalEvidence, head: string): string[] {
  const problems: string[] = [];
  if (evidence?.verdict !== "ACCEPTED") problems.push(`the verdict is ${evidence?.verdict ?? "missing"}, not ACCEPTED`);
  if (!/^[0-9a-f]{40}$/.test(head) || evidence?.candidate !== head) {
    problems.push(`the pull request head is ${head || "missing"}, but the accepted commit is ${evidence?.candidate || "missing"}`);
  }
  if (evidence?.event !== "workflow_dispatch") problems.push(`the run was started by the event ${evidence?.event ?? "missing"}, not by hand`);
  if (evidence && isTest(evidence)) problems.push("this was a test run without real agents");
  return problems;
}

if (import.meta.main) {
  const text = { type: "string", default: "" } as const;
  const write = (folder: string, evidence: FinalEvidence) => {
    writeFileSync(join(folder, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
    writeFileSync(join(folder, "summary.md"), describeDelivery(evidence));
  };
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { ticket: text, run: text, results: text, evidence: text, head: text, base: text, source: text, out: { type: "string", default: ".local/delivery" } },
  });
  if (positionals[0] === "guard") {
    const { allowed } = readTicketTarget(".", values.ticket);
    const problem = pushProblem({ repo: values.source, base: values.base, candidate: values.head, hiddenCases: undefined }, allowed);
    const evidence = guardPush(readJson(join(values.out, "evidence.json")), problem);
    write(values.out, evidence);
    console.log(problem ? `::error title=Push refused::${problem}` : "The candidate changes only allowed files.");
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `verdict=${evidence.verdict}\n`);
  } else if (positionals[0] === "release") {
    const problems = releaseProblems(readJson(values.evidence), values.head.trim());
    console.log(problems.length > 0 ? `REFUSED\n- ${problems.join("\n- ")}` : `OK to release ${values.head}`);
    process.exitCode = problems.length > 0 ? 1 : 0;
  } else {
    const evidence = finalEvidence(values.ticket, values.run, values.results.split(","), process.env);
    const ticket = join("tickets", values.ticket, "ticket.json");
    const goal = existsSync(ticket) ? readJson(ticket)?.visibleResult : "";
    mkdirSync(values.out, { recursive: true });
    write(values.out, evidence);
    writeFileSync(join(values.out, "title.txt"), `${isTest(evidence) ? "Test run, do not merge: " : ""}${values.ticket}: ${goal}`);
    console.log(describeDelivery(evidence));
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, [
        `verdict=${evidence.verdict}`, `attempt=${evidence.attempts.length}`, `candidate=${evidence.candidate}`, `branch=${evidence.release.branch ?? ""}`, "",
      ].join("\n"));
    }
  }
}
