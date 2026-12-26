// The products that the factory can change. Commands live here, never in a ticket.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { startService, type Service } from "../product/test/service.ts";
import { failed, notProven, passed, runNode, type Outcome } from "./run.ts";

/** Files that a case puts into a new data folder. A value that is not text is written as JSON. */
export type DataFiles = Record<string, unknown>;
export type Target = {
  repository: string | null; // null: this repository
  node: string;
  source: string[]; // what the builder and the reviewer see
  mayChange: string[]; // the widest scope that a ticket can ask for
  uat: string;
  notes: string; // extra rules for the builder
  install: (source: string) => void;
  checks: [string, (folder: string) => Promise<Outcome>][];
  start: (folder: string, files: DataFiles) => Promise<Service>;
};
export type TicketTarget = { name: string; target: Target; allowed: string[] };

async function tsc(folder: string, args: string[], env?: NodeJS.ProcessEnv): Promise<Outcome> {
  const { status, output } = await runNode(folder, ["node_modules/typescript/bin/tsc", ...args], 120, env);
  if (status === 0) return passed("no type errors");
  return output.includes("error TS") ? failed(output) : notProven("the type check did not finish");
}

const product: Target = {
  repository: null,
  node: "22.24.0",
  source: ["product", "package.json", "tsconfig.json"],
  mayChange: ["product/src/"],
  uat: "uat.json",
  notes: `- The service starts from \`product/src/server.ts\`.
- Node.js 22 runs the TypeScript files directly, so use only syntax that can be removed:
  no \`enum\`, no \`namespace\`, no constructor parameter properties. Imports of local files end with \`.ts\`.`,
  install: () => {},
  checks: [
    ["types", (folder) => tsc(folder, ["-p", "product"])],
    ["public-tests", async (folder) => {
      const { status, output } = await runNode(folder, ["--disable-sigusr1", "--test", "--test-reporter=spec", "product/test/*.test.ts"], 120);
      const count = (name: string) => Number(new RegExp(`^ℹ ${name} (\\d+)$`, "m").exec(output)?.[1] ?? 0);
      if (status === null || count("tests") === 0) return notProven("the public tests did not finish");
      if (status === 0 && count("pass") === count("tests")) return passed(`${count("pass")}/${count("tests")} passed`);
      const start = output.indexOf("✖ failing tests:");
      return failed(`${count("pass")}/${count("tests")} passed\n${output.slice(Math.max(start, 0))}`);
    }],
  ],
  start: async (folder, files) => {
    if (Object.keys(files).length > 0) throw new Error("Request Inbox has no data files");
    return startService(join(folder, "product/src"));
  },
};

/** The dashboard needs PATH for its tools. It gets no secret and no private data folder. */
const dashboardEnv = (folder: string, data = join(folder, "test/fixtures/development")): NodeJS.ProcessEnv => ({
  PATH: process.env.PATH, HOME: tmpdir(), CI: "1", NO_COLOR: "1", NEXT_TELEMETRY_DISABLED: "1",
  TOKEN_BURN_DATA_ROOT: data, TOKEN_BURN_DEMO: "synthetic",
});

/** Runs a command of the dashboard. `defect` finds the text that shows a defect and not a broken tool. */
const dashboardCheck = (args: string[], defect: RegExp, summary: RegExp) => async (folder: string): Promise<Outcome> => {
  const { status, output } = await runNode(folder, args, 240, dashboardEnv(folder));
  if (status === 0) return passed(summary.exec(output)?.[0].trim() ?? "no problem found");
  const start = output.search(defect);
  return status === null || start < 0 ? notProven("the command did not finish") : failed(output.slice(start));
};

const dashboard: Target = {
  repository: "ybilodray/token-burn-dashboard",
  node: "26.15.1",
  source: ["app", "lib", "test", "package.json", "tsconfig.json"],
  mayChange: ["app/", "lib/", "test/"],
  uat: "uat-dashboard.json",
  notes: `- This is a part of a Next.js project. Files that you do not see still exist.
- Lines have at most 100 characters, with double quotes and semicolons. A formatter checks this.`,
  // The setup script comes from the base commit, so the builder cannot change it.
  install: (source) => {
    if (!existsSync(join(source, "node_modules"))) {
      execFileSync("bash", [".agents/setup"], { cwd: source, stdio: "ignore", env: { PATH: process.env.PATH, HOME: process.env.HOME } });
    }
  },
  checks: [
    ["types", (folder) => tsc(folder, ["--noEmit"], dashboardEnv(folder))],
    ["format", dashboardCheck(["scripts/code-quality.mjs", "format:check"], /^.*\(\d+ms\)$/m, /All matched files.*/)],
    ["lint", dashboardCheck(["scripts/code-quality.mjs", "lint"], /^.*(error|warning|×)/m, /Found 0 warnings and 0 errors/)],
    ["public-tests", dashboardCheck(["scripts/development.mjs", "test", "run"], /^.*Failed (Tests|Suites) \d+/m, /Tests +\d+ passed.*/)],
    ["build", dashboardCheck(["scripts/development.mjs", "build"], /Failed to compile|Build error|Error:/, /Compiled successfully/)],
  ],
  start: async (folder, files) => {
    if (!existsSync(join(folder, ".next/BUILD_ID"))) await runNode(folder, ["scripts/development.mjs", "build"], 240, dashboardEnv(folder));
    return startPage(folder, files);
  },
};

export async function startPage(folder: string, files: DataFiles, args = ["node_modules/next/dist/bin/next", "start"]): Promise<Service> {
  const data = mkdtempSync(join(tmpdir(), "data-"));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(data, name)), { recursive: true });
    writeFileSync(join(data, name), typeof content === "string" ? content : JSON.stringify(content));
  }
  const child = spawn(process.execPath, [...args, "--hostname", "127.0.0.1", "--port", "0"], {
    cwd: folder, env: dashboardEnv(folder, data), detached: true, stdio: ["ignore", "pipe", "ignore"],
  });
  const closed = once(child, "close");
  const stop = async () => {
    try { process.kill(-child.pid!, "SIGKILL"); } catch { /* It already stopped. */ }
    await closed;
    rmSync(data, { recursive: true, force: true });
  };
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  for (const deadline = Date.now() + 30_000; Date.now() < deadline && child.exitCode === null;) {
    const url = /http:\/\/127\.0\.0\.1:[1-9]\d*/.exec(output)?.[0];
    if (url && /ready/i.test(output)) return { url, stop };
    await new Promise((done) => setTimeout(done, 50));
  }
  await stop();
  throw new Error("the page did not start");
}

export const targets: Record<string, Target> = { product, dashboard };

/** The candidate gets the packages of the base commit. */
export function linkPackages(target: Target, source: string, folder: string): void {
  target.install(source);
  if (!existsSync(join(source, "node_modules"))) throw new Error("node_modules is missing, run npm ci");
  symlinkSync(join(source, "node_modules"), join(folder, "node_modules"));
}

export const isAllowed = (path: string, allowed: string[]) =>
  allowed.some((entry) => (entry.endsWith("/") ? path.startsWith(entry) : path === entry));

export function ticketTarget(ticket: { target?: string; allowedFiles?: string[] }): TicketTarget {
  const name = ticket.target ?? "product";
  if (!Object.hasOwn(targets, name)) throw new Error(`the factory has no target "${name}"`);
  const target = targets[name]!;
  return { name, target, allowed: ticket.allowedFiles ?? target.mayChange };
}

export const readTicketTarget = (root: string, id: string): TicketTarget =>
  ticketTarget(JSON.parse(readFileSync(join(root, "tickets", id, "ticket.json"), "utf8")));
