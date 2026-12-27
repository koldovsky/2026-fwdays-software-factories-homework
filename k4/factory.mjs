import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { MAX_ATTEMPTS, attemptReports, attemptsExhausted, cases, changedSinceApproval, digest, evaluate } from './control/evaluate.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const [mode] = process.argv.slice(2);
if (!['demo', 'check'].includes(mode)) throw new Error('usage: node factory.mjs demo | check');

const changed = changedSinceApproval('.');
if (changed.length) {
  console.log(`NOT_APPROVED: ${changed.join(', ')} changed after approval`);
  process.exit(3);
}

const stopped = () => existsSync('STOP');
const contract = digest(readFileSync('target/task.md'));
const oracle = digest(JSON.stringify(cases));
// A new requirement or new examples start a new series, so old results do not mix in.
const series = `runs/${mode}/${contract.slice(0, 12)}-${oracle.slice(0, 12)}`;
mkdirSync(series, { recursive: true });

function run(source, maker) {
  const id = randomUUID();
  const bytes = readFileSync(source);
  // Check a frozen copy, so the SHA in the report is exactly the code that ran.
  const candidate = resolve(series, `${id}.mjs`);
  writeFileSync(candidate, bytes, { flag: 'wx' });
  const report = { id, started: new Date().toISOString(), maker, task: 'K4-01', contract, oracle,
    sha256: digest(bytes), ...evaluate(candidate, cases, stopped) };
  writeFileSync(`${series}/${id}.json`, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(maker.padEnd(24), report.verdict.padEnd(10),
    report.gates.map(gate => `${gate.name} ${gate.passed ?? '?'}/${gate.total}`).join(' · '),
    report.sha256.slice(0, 12), report.release);
  return report.verdict;
}

if (mode === 'demo') {
  const verdicts = ['broken-first-price', 'broken-simple-average', 'broken-no-validation', 'fixed']
    .map(name => run(`control/${name}.mjs`, name));
  if (verdicts.join() !== 'REJECTED,REJECTED,REJECTED,ACCEPTED') process.exitCode = 1;
} else if (attemptsExhausted(attemptReports('runs/check', 'K4-01'))) {
  console.log(`ESCALATE_TO_HUMAN: ${MAX_ATTEMPTS} attempts failed`);
  process.exitCode = 2;
} else if (run('target/calculate.mjs', 'agent') !== 'ACCEPTED') {
  process.exitCode = 1;
}
