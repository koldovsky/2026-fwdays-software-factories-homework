// Runs Stryker for a story and records the result. It is not a gate: it always exits 0
// once the result, or the reason why there is none, is recorded. From homework/:
//   node factory/scripts/mutation.mjs US-001 [--full]
// A full run mutates new files completely, and in existing files only the changed statements.
// If only tests changed since the last full run, just the mutants that survived are checked again.
// --full forces a full run.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { print, redact } from '../hooks/shared.mjs';
import { APP, FACTORY, WORKSPACE, change, git, short, story, writeJson } from './gate-lib.mjs';

const [id, flag] = process.argv.slice(2);
if (!/^US-\d+$/.test(id ?? '') || (flag && flag !== '--full')) {
  print('Usage: mutation.mjs US-<number> [--full]\n');
  process.exit(64);
}
const started = Date.now();
const us = story(id);
const diff = change();
const app = join(WORKSPACE, APP);

// The changed statements of a file as lines [first, last], or null for a new file.
// Stryker only mutates code that lies completely inside a range, so each changed line brings its whole statement.
function changedStatements(path) {
  if (!git('ls-tree', '--name-only', 'HEAD', '--', path).trim()) return null;
  const hunks = [...git('diff', '-U0', 'HEAD', '--', path).matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)]
    .map((m) => [Number(m[1]), Number(m[1]) + Number(m[2] ?? 1) - 1])
    .filter(([from, to]) => to >= from);
  const ts = createRequire(join(app, 'package.json'))('typescript');
  const source = ts.createSourceFile(path, readFileSync(join(WORKSPACE, path), 'utf8'), ts.ScriptTarget.Latest, true);
  const line = (position) => source.getLineAndCharacterOfPosition(position).line + 1;
  const widen = ([from, to]) => {
    let best = [from, to];
    const visit = (node) => {
      const [first, last] = [line(node.getStart(source)), line(node.end)];
      if (first > from || last < to) return;
      if (!ts.isBlock(node) && !ts.isSourceFile(node) && (ts.isStatement(node) || ts.isClassElement(node))) best = [first, last];
      ts.forEachChild(node, visit);
    };
    visit(source);
    return best;
  };
  const merged = [];
  for (const [from, to] of hunks.map(widen).sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
}

// main.ts and the app's configuration files hold no behaviour of their own.
const files = diff.files
  .filter((f) => f.sha256 && /^alerts-statistic\/src\/.*\.ts$/.test(f.path) && !/(\.spec|\.config|\.routes|\/main)\.ts$/.test(f.path))
  .map((f) => ({ name: f.path.slice(APP.length + 1), sha256: f.sha256, lines: changedStatements(f.path) }))
  .filter((f) => f.lines === null || f.lines.length);
const sources = Object.fromEntries(files.map((f) => [f.name, f.sha256]));
const tests = Object.fromEntries(diff.files.filter((f) => /\.spec\.ts$/.test(f.path)).map((f) => [f.path, f.sha256]));

// The last full run, with what later rechecks caught. It only helps while the code is exactly the same.
const stateFile = `factory/logs/mutation-state/${id}.json`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const saved = existsSync(join(WORKSPACE, stateFile)) ? JSON.parse(readFileSync(join(WORKSPACE, stateFile), 'utf8')) : null;
const previous = !flag && saved?.baseCommit === diff.baseCommit && same(saved.sources, sources) ? saved : null;

const lines = [
  `## ${id}, change ${short(diff.sha256)}`, '',
  `- **Date:** ${new Date().toISOString()}`,
  `- **Story hash:** ${us.sha256}`,
  `- **Change hash:** ${diff.sha256}`,
];
const record = (text) => {
  mkdirSync(join(FACTORY, 'logs'), { recursive: true });
  const file = join(FACTORY, 'logs', 'mutation.md');
  if (!existsSync(file)) appendFileSync(file, '# Mutation runs\n');
  appendFileSync(file, `\n${lines.concat(text).join('\n')}\n`);
  print(`${text.join('\n')}\n[mutation] recorded in factory/logs/mutation.md\n`);
  process.exit(0);
};
if (!files.length) record(['- **Result:** not run, because no code with behaviour changed']);
if (files.some((f) => !/^[\w./-]+$/.test(f.name))) record(['- **Result:** could not run, because a file name has unusual characters']);

if (previous) {
  const changed = Object.keys({ ...previous.tests, ...tests }).filter((p) => previous.tests[p] !== tests[p]);
  lines.push(`- **Run:** Recheck of ${previous.survivors.length} survivors of the full run for change ${short(previous.change)}. The code is the same. Test files changed since then: ${changed.join(', ') || 'none'}`);
  if (!previous.survivors.length) record(['- **Result:** not run, because no mutant had survived']);
} else {
  lines.push(`- **Run:** Full run of ${files.map((f) => `${f.name}${f.lines ? ` (changed statements, lines ${f.lines.map((l) => l.join('-')).join(', ')})` : ' (new file)'}`).join('; ')}`);
}
// Stryker counts columns from 0 in a range and from 1 in its report.
const at = ({ line, column }) => `${line}:${column - 1}`;
const mutate = previous
  ? previous.survivors.map((m) => `${m.file}:${at(m.location.start)}-${at(m.location.end)}`)
  : files.flatMap((f) => (f.lines ? f.lines.map(([from, to]) => `${f.name}:${from}-${to}`) : [f.name]));

const report = join(app, 'reports', 'mutation.json');
rmSync(report, { force: true });
// A surviving mutant runs all its tests. With Stryker's default limit a busy computer stopped it early,
// and Stryker counts a timeout as caught, so real survivors were hidden.
const run = spawnSync(`npx --no -- stryker run --timeoutMS 15000 --timeoutFactor 4 --mutate "${[...new Set(mutate)].join(',')}"`, { cwd: app, shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
print(output);
if (!existsSync(report)) {
  const reason = redact(output.replace(/\u001b\[[0-9;]*m/g, '')).split('\n').filter((l) => /error/i.test(l)).slice(0, 3).join(' ').replace(/\s+/g, ' ');
  record([`- **Result:** Stryker could not run (exit code ${run.status}). ${reason.slice(0, 500)}`]);
}

const result = JSON.parse(readFileSync(report, 'utf8'));
const names = Object.fromEntries(Object.values(result.testFiles ?? {}).flatMap((f) => f.tests).map((t) => [t.id, t.name]));
const key = (m) => JSON.stringify([m.file, m.location, m.mutatorName, m.replacement]);
const all = Object.entries(result.files).flatMap(([file, f]) => f.mutants.map((m) => ({ file, ...m })));
// A recheck looks only at the earlier survivors, even if Stryker also tried others inside the same range.
const wanted = previous && new Set(previous.survivors.map(key));
const mutants = wanted ? all.filter((m) => wanted.has(key(m))) : all;
// A timeout usually means an endless loop. A recheck needs proof that a test catches the mutant, so there it is not enough.
const timeouts = mutants.filter((m) => m.status === 'Timeout');
const caught = mutants.filter((m) => m.status === 'Killed' || (m.status === 'Timeout' && !previous));
const missed = mutants.filter((m) => ['Survived', 'NoCoverage'].includes(m.status) || (m.status === 'Timeout' && previous));
if (previous && mutants.length !== previous.survivors.length) record([`- **Result:** the recheck found only ${mutants.length} of the ${previous.survivors.length} survivors. Run it again with --full`]);

const total = (previous?.caught ?? 0) + caught.length;
const valid = total + missed.length;
const survivors = missed.map(({ file, location, mutatorName, replacement }) => ({ file, location, mutatorName, replacement }));
writeJson(stateFile, previous
  ? { ...previous, caught: total, survivors }
  : { change: diff.sha256, baseCommit: diff.baseCommit, sources, tests, caught: total, survivors });

const cell = (text) => String(text).replace(/\s+/g, ' ').slice(0, 120).replaceAll('\\', '\\\\').replaceAll('|', '\\|');
const place = (m) => `| ${APP}/${m.file}:${m.location.start.line} | ${cell(m.mutatorName)}: \`${cell(m.replacement)}\``;
record([
  `- **Score:** ${valid ? `${((100 * total) / valid).toFixed(1)}% (${total} of ${valid} mutants caught)` : 'none, because there was nothing to mutate'}`,
  `- **Not usable:** ${mutants.length - caught.length - missed.length}`,
  ...(timeouts.length ? [`- **Stopped by the time limit:** ${timeouts.map((m) => `${APP}/${m.file}:${m.location.start.line}`).join(', ')}`] : []),
  `- **Time:** ${Math.round((Date.now() - started) / 1000)} seconds`,
  ...(previous && caught.length
    ? ['', 'Caught now. This is the red run of the guard test that caught it:', '', '| Place | Change | Caught by |', '| --- | --- | --- |',
       ...caught.map((m) => `${place(m)} | ${cell(m.killedBy?.map((t) => names[t] ?? t).join('; ') || m.status)} |`)]
    : []),
  ...(missed.length
    ? ['', 'Surviving mutants. For each, FE-maker adds a test or notes why none is needed:', '', '| Place | Change | Status | What was done |', '| --- | --- | --- | --- |',
       ...missed.map((m) => `${place(m)} | ${m.status} | |`)]
    : []),
]);
