import { command } from '../runs/budget.mjs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { directory, openControl } from './control.mjs';
import { assess, assessFile, beforeGate, ensure, json, sha256 } from './gates.mjs';
import { candidateSource, harness } from './search/adapter.mjs';
import { inspect } from '../storage/tasks.mjs';
import { read } from '../workspace/files.mjs';

function runIsolated(source, input, timeout) {
  const result = command(process.execPath, ['--permission', '--input-type=module', '--eval', source], {
    input: JSON.stringify(input), encoding: 'utf8', timeout, maxBuffer: 1024 * 1024,
    env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {},
    windowsHide: true,
  });
  ensure(result.status === 0, 'Не вдалося виконати ізольований навчальний процес.');
  return JSON.parse(result.stdout);
}

/** Перевіряємо реальну відмову читання еталона та відсутність дозволу на запис. */
export function preflight(id, state, anchor = state.control) {
  try {
    return checkEnvironment(id, state, anchor);
  } catch (error) {
    throw new Error(`G0 BLOCKED · ${error.message}`, { cause: error });
  }
}

function checkEnvironment(id, state, anchor) {
  const bundle = openControl(id, state, anchor);
  const files = [
    join(directory(['control', id, 'v' + anchor.version]), 'references', 'holdout.json'),
    join(directory(['tasks', id]), 'state.json'),
    join(directory(['tasks', id]), 'history.jsonl'),
  ];
  const probe = runIsolated(`
    import { readFileSync } from 'node:fs';
    const denied = ${JSON.stringify(files)}.every(file => {
      try { readFileSync(file); return false; } catch (error) { return error.code === 'ERR_ACCESS_DENIED'; }
    });
    console.log(denied && !process.permission.has('fs.write') && !process.permission.has('child'));
  `, [], bundle.manifest.checks[0].timeoutMs);
  ensure(probe === true, 'Немає підтвердження обмежень навчального процесу.');
  return bundle;
}

function save(dir, name, value) {
  const file = join(dir, name);
  const data = json(value);
  if (inspect(file)) ensure(read(file).equals(Buffer.from(data)), 'Звіт попередньої перевірки відрізняється.');
  else writeFileSync(file, data, { flag: 'wx', flush: true });
  return { file, receipt: sha256(data) };
}

export function runSuite(cases, check, source, identity, dir) {
  const outputs = runIsolated(source + '\n' + harness, cases.map(row => row.input), check.timeoutMs);
  const results = outputs.map((actual, index) => ({ id: cases[index]?.id, actual }));
  if (!dir) return assess({ identity, results }, identity, cases);
  const { file, receipt } = save(dir, check.id + '.json', { identity, results });
  const verdict = assessFile(file, receipt, identity, cases);
  return { ...verdict, receipt };
}

/** Стенд кроку 4. Не створює Run та не виносить вердикт за G1–G3 або G6–G8. */
export function demonstrate(id, state) {
  ensure(state.status === 'READY', 'Для демонстрації потрібен READY.');
  const { anchor, manifest, suites, coverage } = preflight(id, state);
  ensure(manifest.profile.name === 'search-model', 'Демонстрація доступна лише для прикладу пошуку.');
  const executionId = randomUUID();
  const base = ['logs', 'verification', id, executionId];
  const dir = directory(base, true);
  const summary = {
    taskId: id, executionId, profile: manifest.profile.name, control: anchor,
    createdAt: new Date().toISOString(), criteria: coverage.length, candidates: [],
  };
  for (const variant of ['defect', 'fixed']) {
    const source = candidateSource(variant);
    const candidateHash = sha256(source);
    const results = { G0: { status: 'PASSED' } };
    const out = directory([...base, variant], true);
    writeFileSync(join(out, 'candidate.mjs'), source, { flag: 'wx' });
    for (const check of manifest.checks.slice(1)) {
      const gate = check.id;
      const prerequisite = beforeGate(check, manifest.profile, results);
      if (!prerequisite.ready) {
        results[gate] = prerequisite;
        continue;
      }
      const identity = { taskId: id, executionId, candidateHash, controlHash: anchor.sha256, gate };
      const target = gate === 'G5' ? directory(['control', id, 'evidence', executionId, variant], true) : out;
      results[gate] = runSuite(suites[gate], check, source, identity, target);
    }
    summary.candidates.push({ variant, candidateHash, results });
  }
  openControl(id, state);
  save(dir, 'summary.json', summary);
  return { summary, path: base.join('/') + '/summary.json' };
}

export function formatDemo({ summary, path }) {
  const lines = [`G0 PASSED · Control v${summary.control.version} · ${summary.control.sha256}`];
  for (const { variant, results } of summary.candidates) {
    const row = results.G4.rows?.find(item => item.id === 'case-fold');
    const count = row?.actual.frames[0].count;
    const expected = row?.expected.frames[0].count;
    const comparison = row ? ` · AC-001 · ${count} ${count === expected ? '=' : '≠'} ${expected}` : '';
    lines.push(`${variant} · G4 ${results.G4.status}${comparison} · G5 ${results.G5.status}`);
  }
  return [...lines, path].join('\n');
}
