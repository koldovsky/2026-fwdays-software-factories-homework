// Qualification: before the factory starts an agent or releases anything, it has shown that the
// current engine and control package give the known verdict for every version of the sealed
// list, each time they are asked.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  Refusal, assertNotStopped, factoryDigest, isObject, loadControl, readJson, versionFiles, writeBytes, writeJson
} from './control.mjs';
import { asExpected, checkCandidate } from './check.mjs';

const recordFile = root => join(root, 'proof', 'qualification.json');

// Checks every version `repeats` times and writes the record, also when it fails.
export async function qualify(root) {
  assertNotStopped(root);
  const control = await loadControl(root);
  const { repeats } = control.policy.qualification;
  const factory = factoryDigest(root);
  const work = join(root, 'runs', 'qualification', randomUUID());
  const versions = [];
  let passed = true;
  for (const version of control.versions) {
    const observed = [];
    for (let repeat = 1; repeat <= repeats; repeat += 1) {
      const source = join(work, version.name, `repeat-${repeat}`);
      for (const [path, bytes] of versionFiles(control.files, version)) writeBytes(join(source, path), bytes, { flag: 'wx' });
      const { report } = await checkCandidate({ root, source, role: 'qualification', dir: 'qualification' });
      assertNotStopped(root);
      const { verdict, reason, failedChecks } = report;
      if (!asExpected(report, version.expect) || report.controlDigest !== control.controlDigest) passed = false;
      observed.push({ verdict, reason, failedChecks });
    }
    const differing = observed.filter(item => JSON.stringify(item) !== JSON.stringify(observed[0])).length;
    if (differing > 0) passed = false;
    versions.push({ name: version.name, expected: version.expect, observed, differing });
  }
  const record = { controlDigest: control.controlDigest, factoryDigest: factory, repeats, passed, versions };
  writeJson(recordFile(root), record);
  return record;
}

// The word `passed` is not enough: the listed results must be the sealed expected ones.
const bearsOut = (record, { versions, policy }) => Array.isArray(record.versions) &&
  record.versions.length === versions.length && versions.every((version, index) => {
    const item = record.versions[index];
    return item?.name === version.name && Array.isArray(item.observed) &&
      item.observed.length === policy.qualification.repeats &&
      item.observed.every(seen => Array.isArray(seen?.failedChecks) && asExpected(seen, version.expect));
  });

export function assertQualified(root, control) {
  const { controlDigest } = control;
  let record;
  try { record = readJson(recordFile(root)); } catch { record = null; }
  if (!isObject(record) || record.controlDigest !== controlDigest || record.factoryDigest !== factoryDigest(root)) {
    throw new Refusal('QUALIFICATION_STALE', 'there is no qualification of the current engine and control package');
  }
  if (record.passed !== true || !bearsOut(record, control)) throw new Refusal('QUALIFICATION_FAILED', 'a version of the set did not get its known verdict');
}
