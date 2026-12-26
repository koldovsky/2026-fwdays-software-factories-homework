// Input gate: refuses an unclear ticket and prints the hash that Yuriy approves.
// Usage: node factory/gate.ts <TICKET-ID> [--approved <hash>] [--root <dir>]
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { isAllowed, targets } from "./targets.ts";

// The factory never goes above these limits, whatever the ticket says.
export const FACTORY_LIMITS = { attempts: 2, minutesPerAttempt: 15, usdPerAttempt: 2 };

const TEXT_FIELDS = [
  "id", "owner", "baseCommit", "beneficiary", "visibleResult",
  "publicExample.input", "publicExample.output", "edgeCondition",
  "knownDefect.description", "knownDefect.howToGetRefusal",
  "limits.humanTakesOver", "acceptedChange",
  "roles.approvesPlan", "roles.accepts", "roles.releases", "rollback",
];
const LIST_FIELDS = ["unchanged", "allowedData", "forbiddenActions"];
const CRITERION_FIELDS = ["id", "text", "check", "expected", "responsible"];
const LIMIT_FIELDS = ["attempts", "minutesPerAttempt", "minutesTotal", "usdPerAttempt", "usdTotal"];
const PLACEHOLDER = /^(todo|tbd|tbc|n\/?a|none|fixme|[-?.…\s]*|<.*>)$/i;

export type GateResult = { hash: string; problems: string[] };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string =>
  typeof value === "string" && !PLACEHOLDER.test(value.trim());
const get = (value: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((at, key) => (isObject(at) ? at[key] : undefined), value);

/** One hash for the ticket and the spec. The lengths stop text from moving between the files. */
export function freezeHash(ticket: Buffer, spec: Buffer): string {
  return createHash("sha256")
    .update(`ticket ${ticket.length}\n`).update(ticket)
    .update(`spec ${spec.length}\n`).update(spec)
    .digest("hex");
}

export function ticketProblems(ticket: unknown, spec: string, id: string, scripts: string[]): string[] {
  if (!isObject(ticket)) return ["ticket.json must hold one JSON object"];
  const problems: string[] = [];

  for (const field of TEXT_FIELDS) {
    if (!isText(get(ticket, field))) problems.push(`missing field: ${field}`);
  }
  for (const field of LIST_FIELDS) {
    const list = ticket[field];
    if (!Array.isArray(list) || list.length === 0 || !list.every(isText)) {
      problems.push(`missing field: ${field} (a list with at least one text)`);
    }
  }
  if (isText(ticket.id) && ticket.id !== id) problems.push(`id "${ticket.id}" does not match the folder "${id}"`);
  if (!Number.isInteger(ticket.version) || Number(ticket.version) < 1) {
    problems.push("missing field: version (a whole number from 1)");
  }
  if (isText(ticket.baseCommit) && !/^[0-9a-f]{40}$/.test(ticket.baseCommit)) {
    problems.push("baseCommit must be a full commit SHA (40 characters)");
  }

  problems.push(...targetProblems(ticket));
  problems.push(...criteriaProblems(ticket.criteria, spec, scripts), ...limitProblems(ticket.limits));
  if (!isText(spec)) problems.push("spec.md is empty");
  return problems;
}

/** A ticket without a target is for Request Inbox, and may change all of its source folder. */
function targetProblems({ target = "product", allowedFiles }: Record<string, unknown>): string[] {
  if (typeof target !== "string" || !Object.hasOwn(targets, target)) return [`the factory has no target "${target}"`];
  if (allowedFiles === undefined) return target === "product" ? [] : ["missing field: allowedFiles"];
  if (!Array.isArray(allowedFiles) || allowedFiles.length === 0) return ["missing field: allowedFiles (a list with at least one file)"];
  return allowedFiles
    .filter((file) => typeof file !== "string" || !/^[\w.-]+(\/[\w.-]+)*$/.test(file) || /(^|\/)\.\.?(\/|$)/.test(file) || !isAllowed(file, targets[target]!.mayChange))
    .map((file) => `allowedFiles: "${file}" is not a file that the factory may change in the target ${target}`);
}

function criteriaProblems(criteria: unknown, spec: string, scripts: string[]): string[] {
  if (!Array.isArray(criteria) || criteria.length === 0) return ["missing field: criteria (at least one)"];
  const problems: string[] = [];
  const seen = new Set<string>();
  criteria.forEach((criterion: unknown, index) => {
    const id = get(criterion, "id");
    const name = isText(id) ? id : `number ${index + 1}`;
    for (const field of CRITERION_FIELDS) {
      if (!isText(get(criterion, field))) problems.push(`criterion ${name} has no ${field}`);
    }
    if (isText(id)) {
      if (seen.has(id)) problems.push(`criterion ${id} appears twice`);
      seen.add(id);
      const words = spec.split(/[^\w-]+/);
      if (!words.includes(id)) problems.push(`criterion ${id} is not in spec.md`);
    }
    const check = get(criterion, "check");
    if (isText(check)) {
      const script = /^npm (?:run (?=\S)|(?=test$))([\w:-]+)$/.exec(check.trim())?.[1];
      if (!script || !scripts.includes(script)) {
        problems.push(`criterion ${name}: "${check}" is not an npm script of this repository`);
      }
    }
  });
  return problems;
}

function limitProblems(limits: unknown): string[] {
  const bad = LIMIT_FIELDS.filter((field) => {
    const value = get(limits, field);
    return typeof value !== "number" || !Number.isFinite(value) || value <= 0;
  });
  if (bad.length > 0) return bad.map((field) => `missing field: limits.${field} (a number above 0)`);

  const limit = limits as Record<string, number>;
  const attempts = limit.attempts!;
  const problems: string[] = [];
  if (!Number.isInteger(attempts)) problems.push("limits.attempts must be a whole number");
  for (const [field, maximum] of Object.entries(FACTORY_LIMITS)) {
    if (limit[field]! > maximum) problems.push(`limits.${field} is ${limit[field]}, the factory maximum is ${maximum}`);
  }
  for (const unit of ["minutes", "usd"]) {
    const needed = attempts * limit[`${unit}PerAttempt`]!;
    const total = limit[`${unit}Total`]!;
    if (needed > total) {
      problems.push(`conflicting limits: ${attempts} attempts need ${needed} ${unit}, but ${unit}Total is ${total}`);
    }
  }
  return problems;
}

export function runGate(root: string, id: string, approved?: string): GateResult {
  if (!/^[A-Z][A-Z0-9]*-[0-9]+$/.test(id)) return { hash: "", problems: [`"${id}" is not a ticket ID`] };
  let ticketBytes: Buffer, specBytes: Buffer, ticket: unknown, scripts: string[];
  try {
    ticketBytes = readFileSync(join(root, "tickets", id, "ticket.json"));
    specBytes = readFileSync(join(root, "tickets", id, "spec.md"));
    ticket = JSON.parse(ticketBytes.toString("utf8"));
    scripts = Object.keys(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts ?? {});
  } catch (error) {
    return { hash: "", problems: [`cannot read the ticket: ${(error as Error).message}`] };
  }
  const hash = freezeHash(ticketBytes, specBytes);
  const problems = ticketProblems(ticket, specBytes.toString("utf8"), id, scripts);
  if (approved !== undefined && approved.trim() !== hash) {
    problems.push("the approval is not valid: the approved hash is different from the current ticket and spec");
  }
  return { hash, problems };
}

if (import.meta.main) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { approved: { type: "string" }, root: { type: "string", default: "." } },
  });
  const { hash, problems } = runGate(values.root, positionals[0] ?? "", values.approved);
  if (problems.length > 0) {
    console.log(`REFUSED ${positionals[0] ?? ""}`);
    for (const problem of problems) console.log(`- ${problem}`);
    process.exitCode = 1;
  } else {
    console.log(`${values.approved === undefined ? "READY" : "APPROVED"} ${positionals[0]}\nhash ${hash}`);
  }
}
