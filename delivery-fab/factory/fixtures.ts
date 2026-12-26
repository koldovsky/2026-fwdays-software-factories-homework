// The known good version and the planted defects. The drill and the fixture builder use them.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** `target` and `file` are only for a defect in another repository. */
export type Fixture = {
  name: string; about: string; target?: string; file?: string; find?: string; replace?: string; verdict: string; check?: string;
};

const read = (file: string) => readFileSync(join(import.meta.dirname, "../control", file), "utf8");
export const fixtures: Fixture[] = JSON.parse(read("fixtures.json"));
export const controlCases = (target = "product") => read(target === "product" ? "holdout.json" : `holdout-${target}.json`);

export function findFixture(name: string): Fixture {
  const fixture = fixtures.find((entry) => entry.name === name);
  if (!fixture) throw new Error(`no fixture has the name ${name}`);
  return fixture;
}

/** `original` is the file to break. For Request Inbox it is the good fixture. */
export function fixtureCode(name: string, original = read("good/server.ts")): string {
  const { find, replace } = findFixture(name);
  if (find === undefined || replace === undefined) return original;
  if (original.split(find).length !== 2) throw new Error(`${name}: the text to replace must appear exactly once`);
  return original.replace(find, () => replace);
}
