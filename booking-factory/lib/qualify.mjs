// Qualification: before the factory starts an agent or releases anything, it has shown that the
// current engine and control package give the known verdict for every version of the sealed
// list, each time they are asked.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  ADAPTERS, Refusal, assertNotStopped, factoryDigest, isObject, loadControl, readJson, toRefusal, versionFiles, writeBytes, writeJson
} from './control.mjs';
import { asExpected, checkCandidate } from './check.mjs';
import { assertAvailable, containerOf } from './isolation.mjs';

const recordFile = root => join(root, 'proof', 'qualification.json');
const readRecord = root => {
  try { return readJson(recordFile(root)); } catch { return null; }
};

// Whether the container of another adapter can be had on this machine.
function availableHere(policy, adapter) {
  const box = containerOf(policy, {}, adapter);
  if (!box) return false;
  try {
    assertAvailable(box);
    return true;
  } catch (error) {
    if (toRefusal(error).reason !== 'ISOLATION_UNAVAILABLE') throw error;
    return false;
  }
}

// Whether an entry of a record holds the sealed expected result, every repeat of it.
const ran = (item, version, repeats) => item?.name === version.name && item.adapter === version.adapter &&
  Array.isArray(item.observed) && item.observed.length === repeats &&
  item.observed.every(seen => Array.isArray(seen?.failedChecks) && asExpected(seen, version.expect));

// The word `passed` is not enough: the listed results must be the sealed expected ones. Only a
// version of another adapter may be one that did not run; `complete` allows none.
const bearsOut = (record, { versions, policy }, complete = false) => Array.isArray(record.versions) &&
  record.versions.length === versions.length && versions.every((version, index) => {
    const item = record.versions[index];
    if (!complete && version.adapter !== undefined && item?.status === 'not-run-here') {
      return item.name === version.name && item.adapter === version.adapter;
    }
    return ran(item, version, policy.qualification.repeats);
  });

const isCurrent = (record, root, control) => isObject(record) && record.controlDigest === control.controlDigest &&
  record.factoryDigest === factoryDigest(root);

// Checks every version `repeats` times and writes the record, also when it fails. A version of an
// adapter whose container cannot be had here is listed as not run; a record on disk that holds
// its results for these files is then kept, and `kept` says so.
export async function qualify(root) {
  assertNotStopped(root);
  const control = await loadControl(root);
  const { repeats } = control.policy.qualification;
  const factory = factoryDigest(root);
  const work = join(root, 'runs', 'qualification', randomUUID());
  const versions = [];
  let passed = true;
  for (const version of control.versions) {
    const { name, adapter, expect: expected } = version;
    if (adapter !== undefined && !availableHere(control.policy, adapter)) {
      versions.push({ name, adapter, status: 'not-run-here', expected, observed: [], differing: 0 });
      continue;
    }
    const observed = [];
    let isolation = null;
    for (let repeat = 1; repeat <= repeats; repeat += 1) {
      const source = join(work, name, `repeat-${repeat}`);
      for (const [path, bytes] of versionFiles(control.files, version)) writeBytes(join(source, path), bytes, { flag: 'wx' });
      const { report } = await checkCandidate({ root, source, role: 'qualification', dir: 'qualification', adapter: adapter ?? ADAPTERS[0] });
      assertNotStopped(root);
      const { verdict, reason, failedChecks } = report;
      if (!asExpected(report, expected) || report.controlDigest !== control.controlDigest) passed = false;
      ({ isolation } = report);
      // The counts of the groups, without their times, show which cases of another adapter ran.
      const groups = adapter === undefined ? {} : { groups: report.groups.map(({ name: group, passed: count, total }) => ({ name: group, passed: count, total })) };
      observed.push({ verdict, reason, failedChecks, ...groups });
    }
    const differing = observed.filter(item => JSON.stringify(item) !== JSON.stringify(observed[0])).length;
    if (differing > 0) passed = false;
    versions.push({ name, ...(adapter === undefined ? {} : { adapter, isolation }), expected, observed, differing });
  }
  const record = { controlDigest: control.controlDigest, factoryDigest: factory, repeats, passed, versions };
  if (passed && versions.some(item => item.status === 'not-run-here')) {
    const held = readRecord(root);
    if (isCurrent(held, root, control) && held.passed === true && bearsOut(held, control, true)) return { ...record, kept: true };
  }
  writeJson(recordFile(root), record);
  return record;
}

export function assertQualified(root, control) {
  const record = readRecord(root);
  if (!isCurrent(record, root, control)) {
    throw new Refusal('QUALIFICATION_STALE', 'there is no qualification of the current engine and control package');
  }
  if (record.passed !== true || !bearsOut(record, control)) throw new Refusal('QUALIFICATION_FAILED', 'a version of the set did not get its known verdict');
}

// Another adapter is used only when the qualification of these files shows it giving both
// verdicts: one version it accepts and one it refuses, each as expected.
export function assertSupported(root, control, adapter) {
  const record = readRecord(root);
  const shown = isCurrent(record, root, control) && record.passed === true
    ? control.versions.filter((version, index) => version.adapter === adapter &&
      ran(record.versions?.[index], version, control.policy.qualification.repeats)).map(version => version.expect.verdict)
    : [];
  if (!shown.includes('ACCEPTED') || !shown.includes('REJECTED')) {
    throw new Refusal('ADAPTER_NOT_SUPPORTED', 'the qualification of these files does not show both verdicts for this adapter; run: qualify');
  }
}
