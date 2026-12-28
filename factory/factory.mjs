// Generic checker. It knows only project.json and cases {id, input, expected}.
// Usage: node factory/factory.mjs check <domainDir> [--candidate <file>] [--runs <dir>] [--teacher]
//        (--teacher runs the public and repeat cases only and never reads the hidden file)
//        node factory/factory.mjs approve <domainDir> --by <name>
//        node factory/factory.mjs release <reportFile> --by <name>
//        node factory/factory.mjs make-agent-copy <domainDir> <outDir> --start <file> --instructions <file>
// Add [--approvals <file>] to any command to use another approvals file.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const fileHash = file => sha256(readFileSync(file));

// ---- Spec gate: task.md must line up with the cases (no case is run before this passes) ----
// partial = true when some cases (the hidden ones) are not available, so a scenario without a case is not an error.
export function specGate(taskText, cases, partial = false) {
  const scenarios = []; // {id, req}
  const reqs = [];
  for (const line of taskText.split(/\r?\n/)) {
    let m = /^### Requirement: (\S+)/.exec(line);
    if (m) reqs.push(m[1]);
    m = /^#### Scenario: (\S+)/.exec(line);
    if (m) {
      if (!reqs.length) return `${m[1]} has no requirement`;
      scenarios.push({ id: m[1], req: reqs[reqs.length - 1] });
    }
  }
  for (const r of reqs) if (!scenarios.some(s => s.req === r)) return `${r} has no scenario`;
  for (const s of scenarios) {
    const n = cases.filter(c => c.scenario === s.id).length;
    if (n === 0 && !partial) return `${s.id} has no case`;   // at least one case per scenario
  }
  for (const c of cases) if (!scenarios.some(s => s.id === c.scenario)) return `case ${c.id} names unknown scenario ${c.scenario}`;
  return null;
}

// ---- Run one case in its own child process, sandboxed to the temp folder ----
function runCase(project, tmp, testCase) {
  const [exe, ...args] = project.command.trim().split(/\s+/);
  if (exe !== 'node') return { status: 'not_earned', reason: 'command must start with node' };
  const child = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${tmp}`, ...args], {
    cwd: tmp, input: JSON.stringify(testCase.input), encoding: 'utf8', env: {},
    timeout: (project.limits?.seconds ?? 5) * 1000, killSignal: 'SIGKILL', maxBuffer: 1 << 20, windowsHide: true
  });
  if (child.error?.code === 'ETIMEDOUT') return { status: 'not_earned', reason: 'timeout' };
  if (child.error || child.status !== 0) return { status: 'not_earned', reason: 'crash or non-zero exit' };
  let actual;
  try { actual = JSON.parse(child.stdout); } catch { return { status: 'not_earned', reason: 'output is not JSON' }; }
  return isDeepStrictEqual(actual, testCase.expected)
    ? { status: 'passed' }
    : { status: 'failed', reason: 'output differs from expected' };
}

// Path for the log: relative to the repo root with forward slashes if inside the repo, else only the file name.
const repoRoot = resolve(here, '..');
export function safePath(p) {
  const rel = relative(repoRoot, resolve(p));
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.replaceAll('\\', '/') : basename(p);
}

// ---- Time stamps (only for report and log, never part of a verdict) ----
function stamps() {
  const d = new Date();
  const when = d.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const p = n => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off < 0 ? '-' : '+';
  const whenLocal = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ` +
    `${sign}${p(Math.trunc(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
  return { when, whenLocal, fileStamp: when.replace('T', '_').replaceAll(':', '-') };
}

// Append-only log, one JSON object per line. Also used later by approve and release.
export function appendLog(runsDir, entry) {
  mkdirSync(runsDir, { recursive: true });
  appendFileSync(join(runsDir, 'log.jsonl'), JSON.stringify(entry) + '\n');
}

// ---- Human approvals: factory/approvals.json holds the approved requirement and the release records ----
const defaultApprovals = join(here, 'approvals.json');
const readApprovals = file => (existsSync(file) ? readJson(file) : null);
const writeApprovals = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const needName = by => { if (!by || !by.trim()) throw new Error('--by <name> is required'); return by.trim(); };

// Hashes of task.md and the hidden cases file, plus the number of hidden cases (never their content).
function requirementHashes(domain) {
  const project = readJson(join(domain, 'project.json'));
  const taskFile = join(domain, 'task.md');
  const hiddenFile = join(domain, project.hidden);
  if (!existsSync(taskFile)) throw new Error('task.md not found');
  if (!existsSync(hiddenFile)) throw new Error('hidden cases file not found');
  return { taskSha: fileHash(taskFile), hiddenSha: fileHash(hiddenFile), hiddenCount: readJson(hiddenFile).length };
}

// A human approves the requirement as it is now. This replaces older approvals and release records.
export function approve(domainDir, opts = {}) {
  const domain = resolve(domainDir);
  const by = needName(opts.by);
  const file = resolve(opts.approvalsFile ?? defaultApprovals);
  const t = stamps();
  const data = { ...requirementHashes(domain), approvedBy: by, approvedAt: t.when, releases: [] };
  mkdirSync(dirname(file), { recursive: true });
  writeApprovals(file, data);
  appendLog(opts.runsDir ?? join(here, 'runs'), { when: t.when, whenLocal: t.whenLocal, command: 'approve', domain: safePath(domain), role: 'human', who: by });
  return data;
}

// A human releases one accepted report. Only that exact candidate sha is released.
export function release(reportFile, opts = {}) {
  const by = needName(opts.by);
  const file = resolve(opts.approvalsFile ?? defaultApprovals);
  const reportPath = resolve(reportFile);
  if (!existsSync(reportPath)) throw new Error('report file not found: no report, no acceptance');
  const report = readJson(reportPath);
  if (report.mode === 'teacher') throw new Error('a teacher report cannot be released');
  if (report.verdict !== 'ACCEPTED') throw new Error(`report verdict is ${report.verdict}, only ACCEPTED can be released`);
  if (!/^[0-9a-f]{64}$/.test(report.candidateSha ?? '')) throw new Error('report has no candidate sha');
  const data = readApprovals(file);
  if (!data) throw new Error('requirement not approved');
  if (report.taskSha !== data.taskSha || report.hiddenSha !== data.hiddenSha) throw new Error('report was not made against the approved requirement');
  const t = stamps();
  data.releases = [...(data.releases ?? []), { candidateSha: report.candidateSha, report: basename(reportPath), releasedBy: by, releasedAt: t.when }];
  writeApprovals(file, data);
  appendLog(opts.runsDir ?? dirname(reportPath), { when: t.when, whenLocal: t.whenLocal, command: 'release', sha: report.candidateSha.slice(0, 12), role: 'human', who: by, report: basename(reportPath) });
  return data;
}

// ---- Clean copy for the agent: only what it may see (no control/, no hidden cases, no hidden path) ----
export function makeAgentCopy(domainDir, outDir, opts = {}) {
  const domain = resolve(domainDir);
  if (!opts.start || !existsSync(opts.start)) throw new Error('--start <file> is required and must exist');
  if (!opts.instructions || !existsSync(opts.instructions)) throw new Error('--instructions <file> is required and must exist');
  if (!outDir) throw new Error('<outDir> is required');
  const out = resolve(outDir);
  const rel = relative(repoRoot, out);
  if (!rel || (!rel.startsWith('..') && !isAbsolute(rel))) throw new Error('<outDir> must be outside this repo');
  if (existsSync(out) && readdirSync(out).length) throw new Error('<outDir> must be empty or new');
  const project = readJson(join(domain, 'project.json'));
  // Keep only these keys. "hidden" and "repeat" are dropped on purpose.
  const slim = { id: project.id, command: project.command, writable: project.writable, public: project.public, limits: project.limits };
  for (const name of [slim.writable, slim.public]) {
    const r = relative(domain, resolve(domain, name));
    if (!r || r.startsWith('..') || isAbsolute(r)) throw new Error(`path leaves the domain folder: ${name}`);
  }
  const files = [
    ['task.md', join(domain, 'task.md')],
    [slim.public, join(domain, slim.public)],
    [slim.writable, resolve(opts.start)],
    ['CLAUDE.md', resolve(opts.instructions)]
  ];
  for (const [name, from] of files) if (!existsSync(from)) throw new Error(`file not found: ${name}`);
  for (const [name, from] of files) {
    mkdirSync(dirname(join(out, name)), { recursive: true });
    copyFileSync(from, join(out, name));
  }
  writeFileSync(join(out, 'project.json'), JSON.stringify(slim, null, 2) + '\n');
  return ['project.json', ...files.map(f => f[0])];
}

// ---- The check command ----
// opts.candidate: file to check. opts.runsDir: where reports go. opts.afterCase: test hook, called after each case.
export function check(domainDir, opts = {}) {
  const domain = resolve(domainDir);
  const runsDir = resolve(opts.runsDir ?? join(here, 'runs'));
  const project = readJson(join(domain, 'project.json'));
  const candidate = resolve(opts.candidate ?? join(domain, project.writable));
  const taskFile = join(domain, 'task.md');
  const teacher = opts.teacher === true;                    // teacher mode never touches the hidden file
  const hiddenFile = teacher ? null : join(domain, project.hidden);
  const report = { candidateSha: null, project: project.id, taskSha: null, hiddenSha: null, cases: [], failures: [], verdict: 'NOT_EARNED', reason: null, release: 'WAIT_FOR_HUMAN' };
  const counts = teacher
    ? { public: { passed: 0, total: 0 }, repeat: { passed: 0, total: 0 } }
    : { public: { passed: 0, total: 0 }, hidden: { passed: 0, total: 0 } };
  if (teacher) report.mode = 'teacher';
  let tmp;

  try {
    if (!existsSync(candidate)) throw new Error('candidate file not found');
    const before = fileHash(candidate);                       // step 2
    report.candidateSha = before;
    report.taskSha = existsSync(taskFile) ? fileHash(taskFile) : null;
    report.hiddenSha = !teacher && existsSync(hiddenFile) ? fileHash(hiddenFile) : null;
    if (!report.taskSha) throw new Error('task.md not found');
    if (!teacher && !report.hiddenSha) throw new Error('hidden cases file not found');
    const repeatFile = teacher && project.repeat ? join(domain, project.repeat) : null;
    if (teacher && (!repeatFile || !existsSync(repeatFile))) throw new Error('repeat cases file not found');

    // Human approval: the requirement must be approved and must not have changed since.
    const approved = readApprovals(resolve(opts.approvalsFile ?? defaultApprovals));
    if (!approved) throw new Error('requirement not approved');
    // Teacher mode can only compare task.md (it must not read the hidden file).
    if (approved.taskSha !== report.taskSha || (!teacher && approved.hiddenSha !== report.hiddenSha)) throw new Error('requirement changed after approval');

    const all = [
      ...readJson(join(domain, project.public)).map(c => ({ ...c, gate: 'public' })),
      ...(teacher ? readJson(repeatFile).map(c => ({ ...c, gate: 'repeat' })) : readJson(hiddenFile).map(c => ({ ...c, gate: 'hidden' })))
    ];
    const ids = all.map(c => c.id);
    if (new Set(ids).size !== ids.length) throw new Error('duplicate case id');
    const gap = specGate(readFileSync(taskFile, 'utf8'), all, teacher);  // step 10
    if (gap) throw new Error(`spec gate: ${gap}`);

    tmp = realpathSync(mkdtempSync(join(tmpdir(), 'factory-')));  // step 3
    const copy = join(tmp, project.writable);
    mkdirSync(dirname(copy), { recursive: true });
    copyFileSync(candidate, copy);

    const results = new Map();                                // step 4 and 5: results by case id
    for (const c of all) {                                    // fixed order: public first, then hidden
      results.set(c.id, runCase(project, tmp, c));
      opts.afterCase?.(c);
    }
    for (const c of all) {
      const r = results.get(c.id) ?? { status: 'not_earned', reason: 'no result' };
      report.cases.push({ id: c.id, gate: c.gate, status: r.status });
      counts[c.gate].total++;
      if (r.status === 'passed') counts[c.gate].passed++;
      // Failed cases keep only id, rule and a short reason. Never the input or expected.
      else report.failures.push({ id: c.id, gate: c.gate, rule: c.rule ?? null, scenario: c.scenario ?? null, status: r.status, reason: r.reason });
    }

    // step 6: the candidate (and its sandbox copy) must be unchanged
    if (fileHash(candidate) !== before || fileHash(copy) !== before) throw new Error('candidate changed');
    // step 7: verdict from results only
    const statuses = report.cases.map(c => c.status);
    report.verdict = statuses.includes('not_earned') ? 'NOT_EARNED' : statuses.includes('failed') ? 'REJECTED' : 'ACCEPTED';
    // Only a release record for exactly this candidate sha counts. Any other sha does not.
    if (teacher) report.release = 'NOT_FOR_RELEASE';          // a teacher check is never a release
    else if (report.verdict === 'ACCEPTED' && approved.releases?.some(r => r.candidateSha === before)) report.release = 'RELEASED';
  } catch (err) {
    report.verdict = 'NOT_EARNED';
    report.reason = err.message;
    if (err.message === 'candidate changed') {
      for (const c of report.cases) c.status = 'not_earned';
      for (const g of Object.values(counts)) g.passed = 0;
    }
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }

  // step 8: write the report (never overwrite an existing one)
  const t = stamps();
  mkdirSync(runsDir, { recursive: true });
  const base = `${t.fileStamp}-${(report.candidateSha ?? '00000000').slice(0, 8)}`;
  let reportName = `${base}.json`;
  for (let i = 2; existsSync(join(runsDir, reportName)); i++) reportName = `${base}-${i}.json`;
  writeFileSync(join(runsDir, reportName), JSON.stringify({ when: t.when, whenLocal: t.whenLocal, ...report }, null, 2) + '\n');
  appendLog(runsDir, {
    when: t.when, whenLocal: t.whenLocal, command: 'check', domain: safePath(domain),
    candidate: safePath(candidate),
    sha: (report.candidateSha ?? '').slice(0, 12), verdict: report.verdict, counts,
    ...(teacher ? { mode: 'teacher' } : {}), role: 'checker', who: null, report: reportName
  });
  return { ...report, counts, reportName };
}

// ---- Command line ----
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, domainDir, ...rest] = process.argv.slice(2);
  const flag = name => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
  const approvalsFile = flag('--approvals');
  if (cmd === 'approve' || cmd === 'release') {
    try {
      if (cmd === 'approve') approve(domainDir, { by: flag('--by'), approvalsFile, runsDir: flag('--runs') });
      else release(domainDir, { by: flag('--by'), approvalsFile, runsDir: flag('--runs') });
      console.log(cmd === 'approve' ? 'requirement approved' : 'release recorded');
    } catch (err) { console.error(`${cmd} refused: ${err.message}`); process.exit(2); }
    process.exit(0);
  }
  if (cmd === 'make-agent-copy') {
    try {
      const list = makeAgentCopy(domainDir, rest[0], { start: flag('--start'), instructions: flag('--instructions') });
      console.log(`agent copy made in ${resolve(rest[0])}:\n` + list.map(f => `  ${f}`).join('\n'));
    } catch (err) { console.error(`make-agent-copy refused: ${err.message}`); process.exit(2); }
    process.exit(0);
  }
  if (cmd !== 'check' || !domainDir) {
    console.error('Usage: node factory/factory.mjs check|approve <domainDir> | release <reportFile> | make-agent-copy <domainDir> <outDir>');
    process.exit(2);
  }
  const teacher = rest.includes('--teacher');
  const r = check(domainDir, { candidate: flag('--candidate'), runsDir: flag('--runs'), approvalsFile, teacher });
  const second = teacher ? 'repeat' : 'hidden';
  if (teacher) console.log('TEACHER MODE: hidden cases not run');
  console.log(`public ${r.counts.public.passed}/${r.counts.public.total}, ${second} ${r.counts[second].passed}/${r.counts[second].total}, verdict ${r.verdict}` +
    (r.reason ? ` (${r.reason})` : ''));
  process.exit(r.verdict === 'ACCEPTED' ? 0 : r.verdict === 'REJECTED' ? 1 : 2);
}
