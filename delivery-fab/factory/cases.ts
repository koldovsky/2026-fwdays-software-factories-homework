// Runs HTTP cases from JSON against the service. Hidden tests and UAT use the same format.
// "{{name}}" in an expected value matches any new ID, and then only the same ID.
// `files` puts invented data into a new folder, for targets that read data files.
import type { Service } from "../product/test/service.ts";
import type { DataFiles } from "./targets.ts";

type Expect = { status: number; json?: unknown; includes?: string[]; excludes?: string[] };
type Step = { method: string; path: string; json?: unknown; raw?: string; expect: Expect };
export type Case = { name: string; files?: DataFiles; steps: Step[] };
export type Start = (files: DataFiles) => Promise<Service>;

const STEP_KEYS = ["method", "path", "json", "raw", "expect"];
const EXPECT_KEYS = ["status", "json", "includes", "excludes"];
// Plain relative names only, so a case cannot write outside its data folder.
const FILE_NAME = /^(?!.*(^|\/)\.{1,2}(\/|$))[\w.-]+(\/[\w.-]+)*$/;
const isList = (value: unknown): value is unknown[] => Array.isArray(value) && value.length > 0;
const onlyKeys = (value: object, keys: string[]) => Object.keys(value).every((key) => keys.includes(key));

/** Throws without details, because the text can be secret. A typo must not make a case weaker. */
export function parseCases(text: string): Case[] {
  try {
    const cases = JSON.parse(text) as Case[];
    const valid = isList(cases) && cases.every((entry) =>
      typeof entry.name === "string" && Object.keys(entry.files ?? {}).every((name) => FILE_NAME.test(name)) && isList(entry.steps) && entry.steps.every((step) =>
        typeof step.method === "string" && step.path.startsWith("/") && onlyKeys(step, STEP_KEYS) &&
        Number.isInteger(step.expect.status) && onlyKeys(step.expect, EXPECT_KEYS) &&
        [step.expect.includes, step.expect.excludes].every((list) => list === undefined || isList(list))));
    if (valid) return cases;
  } catch {
    // The error below replaces the parser message, which can quote the text.
  }
  throw new Error("the cases are not valid");
}

export function matches(expected: unknown, actual: unknown, ids: Map<string, string>): boolean {
  const name = typeof expected === "string" ? /^\{\{(\w+)\}\}$/.exec(expected)?.[1] : undefined;
  if (name !== undefined) {
    if (ids.has(name)) return ids.get(name) === actual;
    if (typeof actual !== "string" || actual === "" || [...ids.values()].includes(actual)) return false;
    ids.set(name, actual);
    return true;
  }
  if (typeof expected !== "object" || expected === null) return expected === actual;
  if (typeof actual !== "object" || actual === null || Array.isArray(expected) !== Array.isArray(actual)) return false;
  const keys = Object.keys(expected);
  return keys.length === Object.keys(actual).length && keys.every((key) =>
    Object.hasOwn(actual, key) &&
    matches((expected as Record<string, unknown>)[key], (actual as Record<string, unknown>)[key], ids));
}

/** Returns the first difference, or undefined when the case passes. Throws only when the service cannot start. */
async function runCase(start: Start, entry: Case): Promise<string | undefined> {
  const service = await start(entry.files ?? {});
  const ids = new Map<string, string>();
  try {
    for (const { method, path, json, raw, expect } of entry.steps) {
      const body = raw ?? (json === undefined ? undefined : JSON.stringify(json));
      const request = `${entry.name}: ${method} ${path} ${body ?? ""}`;
      let response: Response, text: string;
      try {
        response = await fetch(service.url + path, {
          method, body, redirect: "manual", signal: AbortSignal.timeout(5_000),
          headers: body === undefined ? {} : { "content-type": "application/json" },
        });
        text = await response.text();
      } catch {
        return `${request} got no answer: the service stopped or needed more than 5 seconds`;
      }
      const answer = `${request} answered ${response.status} ${text.slice(0, 500)}`;
      if (response.status !== expect.status) return `${answer}, expected status ${expect.status}`;
      if (expect.json !== undefined) {
        let actual: unknown;
        try { actual = JSON.parse(text); } catch { return `${answer}, expected JSON`; }
        if (!matches(expect.json, actual, ids)) return `${answer}, expected ${JSON.stringify(expect.json)}`;
      }
      for (const part of expect.includes ?? []) if (!text.includes(part)) return `${answer}, expected to contain ${part}`;
      for (const part of expect.excludes ?? []) if (text.includes(part)) return `${answer}, must not contain ${part}`;
    }
    return undefined;
  } finally {
    await service.stop();
  }
}

export async function runCases(start: Start, cases: Case[]): Promise<{ passed: number; failures: string[] }> {
  const failures: string[] = [];
  for (const entry of cases) {
    const failure = await runCase(start, entry);
    if (failure !== undefined) failures.push(failure);
  }
  return { passed: cases.length - failures.length, failures };
}
