import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cases, digest, evaluate } from './control/evaluate.mjs';
import { TARGET, TASK, short, versions, words } from './control/store.mjs';
import { accept } from './control/accept.mjs';
import { writePage } from './control/page.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const [mode, cost] = process.argv.slice(2);
if (!['demo', 'check', 'reset', 'accept'].includes(mode) || (cost !== undefined && (mode !== 'check' || !/^\d+(\.\d+)?$/.test(cost) || !Number.isFinite(Number(cost))))) {
  throw new Error('node factory.mjs demo | check [USD] | reset | accept');
}
const stopped = () => existsSync('STOP');

function run(source, maker, usd) {
  const { contract, oracle } = versions();
  const series = `runs/${mode}/${short(contract)}-${short(oracle)}`;
  mkdirSync(series, { recursive: true });
  const id = randomUUID();
  const bytes = readFileSync(source);
  const candidate = resolve(series, `${id}.mjs`);
  writeFileSync(candidate, bytes, { flag: 'wx' });
  const report = { id, started: new Date().toISOString(), maker, task: TASK, contract, oracle,
    sha256: digest(bytes), usd, ...evaluate(candidate, cases, stopped) };
  writeFileSync(`${series}/${id}.json`, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(report.verdict, report.gates.map(gate => `${gate.name} ${gate.passed ?? '?'}/${gate.total}`).join(' · '), report.release);
  console.log(`sha256 ${report.sha256}`);
  // Only demo prints the reasons. The output of check is seen by the agents, so it stays counts only.
  if (mode === 'demo') for (const { title, expected, actual } of report.gates.flatMap(gate => gate.failures)) {
    console.log(`  ✗ ${title}\n      очікували ${words(expected)}\n      отримали  ${words(actual)}`);
  }
  return report.verdict;
}

// Puts the stub back before a new run. The previous code is kept in runs/saved/.
function reset() {
  const stub = readFileSync('control/stub.mjs');
  const current = existsSync(TARGET) ? readFileSync(TARGET) : Buffer.alloc(0);
  if (current.toString().trim() && digest(current) !== digest(stub)) {
    const saved = `runs/saved/${short(digest(current))}.mjs`;
    mkdirSync('runs/saved', { recursive: true });
    writeFileSync(saved, current);
    console.log(`previous code saved: ${saved}`);
  }
  writeFileSync(TARGET, stub);
  console.log(`${TARGET} is the stub again`);
}

if (mode === 'demo') {
  const bad = run('control/broken.mjs', 'scripted:no-dedupe', 0);
  const good = stopped() ? null : run('control/fixed.mjs', 'scripted:dedupe', 0);
  if (bad !== 'REJECTED' || good !== 'ACCEPTED') process.exitCode = 1;
} else if (mode === 'check') {
  if (run(TARGET, 'external', cost === undefined ? null : Number(cost)) !== 'ACCEPTED') process.exitCode = 1;
} else if (mode === 'reset') {
  reset();
} else if (!await accept()) {
  process.exitCode = 1;
}
console.log(writePage());
