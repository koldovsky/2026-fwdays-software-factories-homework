// Makes a small temporary repository with the public tests, for tests of the check line.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { git } from "../run.ts";

const ROOT = join(import.meta.dirname, "../..");
export const good = readFileSync(join(ROOT, "control/good/server.ts"), "utf8");
export const hiddenCases = readFileSync(join(ROOT, "control/holdout.json"), "utf8");

export function makeRepo(t: TestContext) {
  const repo = mkdtempSync(join(tmpdir(), "repo-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  mkdirSync(join(repo, "product/src"), { recursive: true });
  cpSync(join(ROOT, "product/test"), join(repo, "product/test"), { recursive: true });
  for (const file of ["product/tsconfig.json", "tsconfig.json", "package.json"]) cpSync(join(ROOT, file), join(repo, file));
  writeFileSync(join(repo, ".gitignore"), "node_modules\n.local\n");
  symlinkSync(join(ROOT, "node_modules"), join(repo, "node_modules"));
  git(repo, "init", "--quiet");
  const commit = (): string => {
    git(repo, "add", "-A");
    git(repo, "-c", "user.name=test", "-c", "user.email=test@localhost", "commit", "--quiet", "-m", "test");
    return git(repo, "rev-parse", "HEAD");
  };
  const base = commit();
  const candidate = (server: string): string => {
    writeFileSync(join(repo, "product/src/server.ts"), server);
    return commit();
  };
  return { repo, base, commit, candidate };
}
