// Small helpers to run Git and Node, and the result of one check.
import { execFileSync, spawn } from "node:child_process";

export type Outcome = { result: "passed" | "failed" | "not_proven"; detail: string };
export const passed = (detail: string): Outcome => ({ result: "passed", detail });
export const failed = (detail: string): Outcome => ({ result: "failed", detail: detail.slice(0, 3000) });
export const notProven = (detail: string): Outcome => ({ result: "not_proven", detail });

export const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** Runs Node with only the given environment. After the time limit it stops the whole process group. */
export function runNode(cwd: string, args: string[], seconds: number, env: NodeJS.ProcessEnv = {}): Promise<{ status: number | null; output: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, args, { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (data) => { output += data; });
    child.stderr.on("data", (data) => { output += data; });
    const timer = setTimeout(() => process.kill(-child.pid!, "SIGKILL"), seconds * 1000);
    child.on("error", fail);
    child.on("close", (status) => {
      clearTimeout(timer);
      done({ status, output: output.replaceAll(cwd, "").trim() });
    });
  });
}
