// Records that are kept: ledgers of paid or one-time steps, and the published proof.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Refusal, assertNotStopped, isObject, readJson, walk, writeJson } from './control.mjs';
import { runDemo } from './check.mjs';
import { qualify } from './qualify.mjs';

export { writeJson };

// Records <name>-1.json, <name>-2.json, ... without gaps. Nothing deletes or moves them.
export function readLedger(folder, name) {
  if (!existsSync(folder)) return [];
  const numbers = readdirSync(folder).filter(file => file.startsWith(`${name}-`) && file.endsWith('.json'))
    .map(file => {
      const number = file.slice(name.length + 1, -'.json'.length);
      if (!/^[1-9]\d*$/.test(number)) throw new Refusal('RECORD_INVALID', file);
      return Number(number);
    }).sort((left, right) => left - right);
  return numbers.map((number, index) => {
    const file = `${name}-${number}.json`;
    if (number !== index + 1) throw new Refusal('RECORD_INVALID', `gap before ${file}`);
    let record;
    try { record = readJson(join(folder, file)); } catch { throw new Refusal('RECORD_INVALID', file); }
    if (!isObject(record) || !['STARTED', 'FINISHED'].includes(record.state)) throw new Refusal('RECORD_INVALID', file);
    return record;
  });
}

const recordFile = (folder, name, number) => join(folder, `${name}-${number}.json`);

export const startRecord = (folder, name, number, record) =>
  writeJson(recordFile(folder, name, number), { ...record, state: 'STARTED' }, { flag: 'wx' });

export const finishRecord = (folder, name, number, record) =>
  writeJson(recordFile(folder, name, number), { ...record, state: 'FINISHED' });

// The ledger of paid executor attempts.
export const attemptLedger = root => [join(root, 'proof', 'executor'), 'attempt'];

// The attempts, after a look at the whole folder: an entry that belongs to no record means that
// a record was renamed or removed, and then neither the count nor the cost can be trusted.
export function readAttempts(root) {
  const [folder, name] = attemptLedger(root);
  const records = readLedger(folder, name);
  if (!existsSync(folder)) return records;
  const known = new Set(records.flatMap((record, index) => [`${name}-${index + 1}.json`, `${name}-${index + 1}`]));
  const odd = readdirSync(folder, { withFileTypes: true })
    .filter(entry => !known.has(entry.name) || entry.isDirectory() === entry.name.endsWith('.json'))
    .map(entry => entry.name);
  if (odd.length) throw new Refusal('RECORD_INVALID', `no record for: ${odd.sort().join(', ')}`);
  return records;
}

// Money spent on all paid attempts, failed ones included, per accepted change: one change is one
// requirement with an accepted result of the real CLI. The stand-in never counts. An unknown
// cost or nothing accepted gives no number, only the reason.
export function price(root) {
  const paid = readAttempts(root).filter(record => {
    if (record.state !== 'FINISHED') return true;
    if (!['claude-code', 'stand-in'].includes(record.executor?.kind)) {
      throw new Refusal('RECORD_INVALID', `attempt ${record.attempt} does not say which CLI ran`);
    }
    return record.executor.kind === 'claude-code';
  });
  const cost = record => record.state === 'FINISHED' && Number.isFinite(record.executor.costUsd) && record.executor.costUsd > 0
    ? record.executor.costUsd : null;
  const known = paid.every(record => cost(record) !== null);
  const accepted = new Set(paid.filter(record => record.state === 'FINISHED' && record.verdict === 'ACCEPTED')
    .map(record => record.requirement)).size;
  const totalUsd = known ? paid.reduce((total, record) => total + cost(record), 0) : null;
  const reason = !known ? 'COST_UNKNOWN' : accepted === 0 ? 'NO_ACCEPTED_CHANGES' : null;
  return { usd: reason ? null : totalUsd / accepted, reason, totalUsd, accepted, calls: paid.length };
}

// Everything `demo` needs from the repository, and nothing else.
const CLEAN_COPY = ['factory.mjs', 'lib', 'pack', 'permits/approval.json'];
const outcome = report => `${report.verdict} ${report.candidateDigest} ${report.controlDigest}`;
const failed = detail => new Refusal('CLEAN_COPY_FAILED', detail);

// Runs `demo` as a new process in an empty folder that holds only the listed files.
function cleanCopyDemo(root) {
  const copy = mkdtempSync(join(realpathSync(tmpdir()), 'factory-clean-'));
  try {
    for (const part of CLEAN_COPY) {
      if (!existsSync(join(root, part))) throw failed(`${part} is missing`);
      cpSync(join(root, part), join(copy, part), { recursive: true });
    }
    const child = spawnSync(process.execPath, [join(copy, 'factory.mjs'), 'demo'], { encoding: 'utf8', timeout: 120000, windowsHide: true });
    const runs = join(copy, 'runs', 'demo');
    const reports = existsSync(runs) ? walk(runs).filter(({ path }) => dirname(path) !== '.' && path.endsWith('/report.json')) : [];
    return { code: child.status, outcomes: reports.map(({ path }) => outcome(JSON.parse(readFileSync(join(runs, path), 'utf8')))).sort() };
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

const isPublished = file => file === 'drills.json' || (file.startsWith('demo-') && file.endsWith('.json'));

function removePublished(proof) {
  for (const file of existsSync(proof) ? readdirSync(proof) : []) {
    if (isPublished(file)) rmSync(join(proof, file));
  }
}

// Whether proof/ holds a complete passed run of the current digests with the same demo verdicts.
function holdsCurrent(proof, demo, drills) {
  try {
    const record = readJson(join(proof, 'drills.json'));
    return record.controlDigest === drills.controlDigest && record.factoryDigest === drills.factoryDigest &&
      record.failed === 0 && record.notRun === 0 && record.total === drills.total && record.passed === drills.total &&
      demo.results.every(result => outcome(readJson(join(proof, `demo-${result.version}.json`))) === outcome(result.report));
  } catch {
    return false;
  }
}

// Decides once, at the end. A failure or an error removes the published demo and drill results,
// so that no older passing result is left behind. When the only gap is what could not run on this
// machine and the published results are of these very files, nothing is changed. `publication` is
// 'written', 'kept' or 'removed'. The qualification has its own rule of keeping (lib/qualify.mjs).
export async function publishEvidence(root) {
  const { runDrills } = await import('./drills.mjs');
  const { checkReleased } = await import('./release.mjs');
  assertNotStopped(root);
  const proof = join(root, 'proof');
  let demo;
  let drills;
  let qualification;
  try {
    const clean = cleanCopyDemo(root);
    demo = await runDemo(root);
    if (clean.code !== (demo.ok ? 0 : 1) || clean.outcomes.join() !== demo.results.map(result => outcome(result.report)).sort().join()) {
      throw failed('the demo of the clean copy differs from the demo here');
    }
    drills = await runDrills(root);
    qualification = await qualify(root);
  } catch (error) {
    removePublished(proof);
    throw error;
  }
  const agreed = demo.ok && drills.failed === 0 && qualification.passed;
  const skipped = qualification.versions.some(version => version.status === 'not-run-here');
  // Published results stay only while the record still holds what could not run here.
  const publication = !agreed ? 'removed' : drills.notRun === 0 && !skipped ? 'written'
    : holdsCurrent(proof, demo, drills) && (!skipped || qualification.kept) ? 'kept' : 'removed';
  const written = ['proof/qualification.json'];
  if (publication !== 'kept') removePublished(proof);
  let released = null;
  if (publication !== 'removed') {
    if (publication === 'written') {
      const publish = (name, value) => {
        writeJson(join(proof, name), value);
        written.push(`proof/${name}`);
      };
      for (const result of demo.results) publish(`demo-${result.version}.json`, result.report);
      publish('drills.json', drills);
    }
    // Last, and only after a run that is as expected. A refusal of the released code is a
    // recorded fact, not a failure here.
    released = await checkReleased(root);
    if (released?.written) written.push(`proof/released/check-${released.check}.json`);
  }
  return { agreed, publication, demo, drills, qualification, released, written };
}
