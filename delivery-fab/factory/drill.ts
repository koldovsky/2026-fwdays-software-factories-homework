// Tests the check line: the good fixture must pass, and the expected check must reject each planted defect.
// It uses the committed state (HEAD) of the public tests. Usage: npm run drill
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkCandidate, commitAll, writeEvidence } from "./check.ts";
import { controlCases, fixtureCode, fixtures } from "./fixtures.ts";
import { git } from "./run.ts";

const repo = process.cwd();
const folder = mkdtempSync(join(tmpdir(), "drill-"));
const rows = ["| Fixture | Expected | Result | |", "| --- | --- | --- | --- |"];
try {
  git(repo, "worktree", "add", "--detach", folder, "HEAD");
  const source = join(folder, "product/src");
  rmSync(source, { recursive: true });
  const base = commitAll(folder, "Drill base: no product code");
  for (const fixture of fixtures.filter((entry) => !entry.target)) {
    git(folder, "checkout", "--quiet", "--detach", base);
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, "server.ts"), fixtureCode(fixture.name));
    const candidate = commitAll(folder, `Drill fixture: ${fixture.name}`);
    const evidence = await checkCandidate({ repo, base, candidate, hiddenCases: controlCases() });
    writeEvidence(`.local/drill/${fixture.name}`, evidence);
    const expected = `${fixture.verdict} ${fixture.check ?? ""}`.trim();
    const actual = `${evidence.verdict} ${evidence.decidedBy ?? ""}`.trim();
    if (actual !== expected) {
      process.exitCode = 1;
      console.log(evidence.checks.find((check) => check.name === evidence.decidedBy)?.detail);
    }
    rows.push(`| ${fixture.about} | ${expected} | ${actual} | ${actual === expected ? "OK" : "WRONG"} |`);
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
  git(repo, "worktree", "prune");
}
console.log(rows.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Check line drill\n\n${rows.join("\n")}\n`);
