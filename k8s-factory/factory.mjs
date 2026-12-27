// Контролер. Лише він змінює статус: слова агента «готово» нічого не вирішують.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EnvironmentFailure, exec, productGate, runCases, staticGate } from './gates.mjs';

export const LIMITS = { attempts: 2, builderUsd: 0.5, reviewerUsd: 1, runUsd: 2, agentMs: 240000, waitingRelease: 2 };
// Людина погоджує все, від чого залежить рішення: вимоги, приклади, код перевірок, залежності.
const LOCKED = ['contract/task.md', 'contract/public.json', 'control/holdout.json', 'control/replay.json', 'control/product.json', 'seed/policy.mjs',
  'factory.mjs', 'gates.mjs', 'runner.mjs', 'agents.mjs', 'cli.mjs', 'product/guard.mjs', 'product/examples/bad.yaml', 'product/examples/good.yaml', 'product/examples/tricky.yaml', 'product/examples/unclear-syntax.yaml', 'product/examples/unclear-text.yaml', 'product/examples/unclear-tag.yaml', 'product/examples/unclear-merge.yaml', 'package-lock.json'];
const GATE_COVERS = { R7: 'static' };
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function createFactory({ home, builder, reviewer, limits = LIMITS, log = () => {} }) {
  const at = (...parts) => join(home, ...parts);
  const json = path => JSON.parse(readFileSync(path, 'utf8'));
  const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
  const stopped = () => existsSync(at('STOP'));
  const fingerprint = () => Object.fromEntries(LOCKED.map(path => [path, existsSync(at(path)) ? digest(readFileSync(at(path))) : null]));
  const approval = () => existsSync(at('contract/approval.json')) ? json(at('contract/approval.json')) : null;
  const releases = () => existsSync(at('release/releases.json')) ? json(at('release/releases.json')) : [];
  function journal(run, role, stage, status, extra = {}) {
    mkdirSync(at('runs'), { recursive: true });
    appendFileSync(at('runs/journal.jsonl'), JSON.stringify({ ts: new Date().toISOString(), run, role, stage, status, ...extra }) + '\n');
    log(`${role.padEnd(10)} ${stage.padEnd(9)} ${status}${extra.note ? ` · ${extra.note}` : ''}`);
  }
  const reports = () => !existsSync(at('runs')) ? [] : readdirSync(at('runs'), { recursive: true }).filter(name => /report\.json$/.test(name))
    .map(name => ({ ...json(at('runs', name)), path: `runs/${name.replaceAll('\\', '/')}` })).sort((a, b) => a.started.localeCompare(b.started));

  // via описує, як передано рішення. Особу людини фабрика не автентифікує.
  function approve(by, via = 'термінал') {
    const files = fingerprint();
    const missing = LOCKED.filter(path => !files[path]);
    if (!by || missing.length) throw Error(`Погодження неможливе: ${by ? `немає ${missing.join(', ')}` : 'вкажіть --by'}`);
    const record = { task: 'K8S-01', by, via, at: new Date().toISOString(), id: digest(JSON.stringify(files)).slice(0, 12), files };
    save(at('contract/approval.json'), record);
    journal(null, 'людина', 'approve', 'APPROVED', { note: `контракт ${record.id}` });
    return record;
  }

  // Допуск до роботи: погоджена версія, перевірка для кожної вимоги, вільна черга, немає STOP.
  function admission({ hidden = 'holdout', queue = false } = {}) {
    const approved = approval()?.files ?? {}, now = fingerprint(), problems = [];
    const changed = LOCKED.filter(path => !(hidden === 'replay' && path === 'control/holdout.json') && (!now[path] || approved[path] !== now[path]));
    if (changed.length) problems.push(`не погоджено людиною: ${changed.join(', ')}`);
    const cases = existsSync(at(`control/${hidden}.json`)) ? json(at(`control/${hidden}.json`)) : [];
    const covered = new Set([...cases.map(item => item.req), ...Object.keys(GATE_COVERS)]);
    const bare = [...readFileSync(at('contract/task.md'), 'utf8').matchAll(/^- \*\*(R\d+)\*\*/gm)].map(match => match[1]).filter(id => !covered.has(id));
    if (bare.length) problems.push(`вимоги без перевірки: ${bare.join(', ')}`);
    const done = new Set(releases().map(item => item.sha256));
    // Версії за старим контрактом випустити вже не можна, тому черги вони не займають.
    const waiting = new Set(reports().filter(item => item.verdict === 'ACCEPTED' && item.contract === approval()?.id && !done.has(item.sha256)).map(item => item.sha256));
    if (queue && waiting.size >= limits.waitingRelease) problems.push(`черга на рішення людини заповнена: ${waiting.size}/${limits.waitingRelease}`);
    if (stopped()) problems.push('файл STOP');
    return problems;
  }

  // Детерміновані шари. Наступний стартує лише після успіху попереднього. without — для досліду «що пропустимо без шару».
  async function runGates(candidate, { hidden = 'holdout', without, onGate = () => {} } = {}) {
    const layers = { static: () => staticGate(readFileSync(candidate, 'utf8')), public: () => runCases(candidate, json(at('contract/public.json'))),
      hidden: () => runCases(candidate, json(at(`control/${hidden}.json`))), product: () => productGate(candidate, home) };
    const gates = [];
    for (const [name, layer] of Object.entries(layers)) {
      if (name === without) continue;
      if (stopped()) throw new EnvironmentFailure('STOP');
      const start = performance.now(), rows = await layer(), failed = rows.filter(row => !row.ok);
      const gate = { name, passed: rows.length - failed.length, total: rows.length, failedReqs: [...new Set(failed.map(row => row.req))], ms: Math.round(performance.now() - start) };
      gates.push(gate);
      onGate(gate, failed);
      if (failed.length) break;
    }
    return gates;
  }

  async function patch(candidate) {
    const { status, stdout, killed } = await exec('git', ['diff', '--no-index', '--no-ext-diff', '--no-textconv', '--text', '--no-color', at('seed/policy.mjs'), candidate]);
    const changed = digest(readFileSync(at('seed/policy.mjs'))) !== digest(readFileSync(candidate));
    // Порожній diff через збій git приховав би код від рев’юера.
    if (killed || ![0, 1].includes(status) || changed !== Boolean(stdout)) throw new EnvironmentFailure('diff не отримано');
    return stdout.replace(/^diff .*$/m, 'diff seed/policy.mjs policy.mjs').replace(/^--- .*$/m, '--- a/policy.mjs').replace(/^\+\+\+ .*$/m, '+++ b/policy.mjs');
  }

  async function review(run, dir, candidate, gates) {
    const packet = { task: readFileSync(at('contract/task.md'), 'utf8'), diff: await patch(candidate), gates: gates.map(({ name, passed, total }) => `${name} ${passed}/${total}`) };
    save(join(dir, 'review-packet.json'), packet);
    const cwd = mkdtempSync(join(tmpdir(), 'k8s-review-'));
    journal(run, 'рев’юер', 'review', 'STARTED');
    let answer;
    try { answer = await reviewer({ packet, cwd, usd: limits.reviewerUsd, timeout: limits.agentMs, stopped }); } finally { rmSync(cwd, { recursive: true, force: true }); }
    const { data, failure, usd, model } = answer;
    if (failure || !data) return { status: 'MISSING', reason: `рев’ю не отримано: ${failure ?? 'немає даних'}`, usd, model };
    const result = { status: 'NOT_REFUTED', usd, model, ...data };
    if (data.refuted) {
      let input;
      try { input = JSON.parse(data.manifest); } catch { return { ...result, status: 'MISSING', reason: 'контрприклад не є JSON' }; }
      const [row] = await runCases(candidate, [{ id: 'review', req: data.requirement, input, expected: data.expected }]);
      Object.assign(result, { status: row.ok ? 'NOT_REPRODUCED' : 'REPRODUCED', got: row.got });
    }
    return result;
  }

  // Оцінює збережений файл. Спільний шлях для агента, дефекту й відновленого запуску.
  async function judge({ run, dir, maker, builderUsd, prior = [] }) {
    const candidate = join(dir, 'policy.mjs'), bytes = readFileSync(candidate), begin = performance.now();
    const report = { run, task: 'K8S-01', maker, started: new Date().toISOString(), contract: approval()?.id ?? null, base: digest(readFileSync(at('seed/policy.mjs'))),
      sha256: digest(bytes), gates: [], review: null, verdict: 'NOT_EARNED', reason: null, release: 'WAIT_FOR_HUMAN', usd: { builder: builderUsd, reviewer: 0 } };
    let feedback = null;
    try {
      writeFileSync(join(dir, 'change.patch'), await patch(candidate));
      const problems = [...prior, ...admission()];
      if (problems.length) throw new EnvironmentFailure(problems.join('; '));
      await runGates(candidate, { onGate(gate, failed) {
        report.gates.push(gate);
        journal(run, 'контролер', gate.name, failed.length ? 'FAILED' : 'PASSED', { note: `${gate.passed}/${gate.total}${failed.length ? ` · ${gate.failedReqs.join(', ')}` : ''} · ${gate.ms} мс` });
        if (!failed.length) return;
        save(join(dir, 'private.json'), failed);
        report.verdict = 'REJECTED';
        report.reason = `${gate.name} ${gate.passed}/${gate.total}, порушено ${gate.failedReqs.join(', ')}`;
        // Агент бачить деталі лише публічних шарів. Для прихованого — тільки кількість.
        feedback = gate.name === 'hidden' || gate.name === 'product' ? `Шар ${gate.name}: ${gate.passed}/${gate.total}. Деталі приховано.` : `Шар ${gate.name}: ${JSON.stringify(failed)}`;
      } });
      if (report.verdict !== 'REJECTED') {
        if (stopped()) throw new EnvironmentFailure('STOP');
        report.review = await review(run, dir, candidate, report.gates);
        report.usd.reviewer = report.review.usd;
        const { status, requirement, reason } = report.review;
        [report.verdict, report.reason] = status === 'REPRODUCED' ? ['NEEDS_HUMAN', `рев’юер відтворив контрприклад до ${requirement}`]
          : status === 'MISSING' ? ['NOT_EARNED', reason] : ['ACCEPTED', 'усі шари пройдено, рев’юер не спростував'];
        journal(run, 'рев’юер', 'review', status, { usd: report.review.usd });
      }
    } catch (error) {
      if (!(error instanceof EnvironmentFailure)) throw error;
      [report.verdict, report.reason] = ['NOT_EARNED', error.message];
    }
    report.ms = Math.round(performance.now() - begin);
    save(join(dir, 'report.json'), report);
    journal(run, 'контролер', 'verdict', report.verdict, { sha: report.sha256.slice(0, 12), note: `${report.reason} · SHA ${report.sha256.slice(0, 12)}` });
    return { report, feedback };
  }

  const newRun = () => `${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}-${randomUUID().slice(0, 6)}`;
  function attemptDir(run, number) {
    const dir = at('runs', run, `attempt-${number}`);
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  async function check(file, maker = 'фіксований файл') {
    const run = newRun(), dir = attemptDir(run, 1);
    copyFileSync(file, join(dir, 'policy.mjs'));
    journal(run, 'контролер', 'start', 'CHECK', { note: maker });
    return (await judge({ run, dir, maker, builderUsd: 0 })).report;
  }

  async function build() {
    const run = newRun(), problems = admission({ queue: true });
    if (problems.length) {
      journal(run, 'контролер', 'admission', 'REFUSED', { note: problems.join('; ') });
      return { run, verdict: 'REFUSED', reason: problems.join('; ') };
    }
    journal(run, 'контролер', 'admission', 'PASSED', { note: `контракт ${approval().id}` });
    let feedback = '', spent = 0, last;
    for (let number = 1; number <= limits.attempts; number++) {
      if (spent + limits.builderUsd + limits.reviewerUsd > limits.runUsd) { journal(run, 'контролер', 'budget', 'STOPPED', { note: `$${spent.toFixed(2)}` }); break; }
      const dir = attemptDir(run, number), cwd = mkdtempSync(join(tmpdir(), 'k8s-build-')), prior = [];
      const inputs = { 'task.md': 'contract/task.md', 'public.json': 'contract/public.json', 'policy.mjs': 'seed/policy.mjs' };
      for (const [name, source] of Object.entries(inputs)) copyFileSync(at(source), join(cwd, name));
      if (feedback) copyFileSync(at('runs', run, `attempt-${number - 1}`, 'policy.mjs'), join(cwd, 'policy.mjs'));
      journal(run, 'виконавець', 'build', 'STARTED', { note: `спроба ${number}/${limits.attempts}` });
      let answer;
      try {
        answer = await builder({ cwd, feedback, usd: limits.builderUsd, timeout: limits.agentMs, stopped });
        if (answer.failure) prior.push(`виконавець: ${answer.failure}`);
        const extra = readdirSync(cwd).filter(name => !inputs[name]);
        const touched = ['task.md', 'public.json'].filter(name => !existsSync(join(cwd, name)) || digest(readFileSync(join(cwd, name))) !== digest(readFileSync(at(inputs[name]))));
        if (extra.length || touched.length) prior.push(`зміни поза policy.mjs: ${[...extra, ...touched].join(', ')}`);
        const { usd, model, turns, denied, message } = answer;
        // Спершу запис про порушення, потім код: інакше після збою resume не знав би про них.
        save(join(dir, 'builder.json'), { model, turns, usd, denied, prior, feedback, message });
        copyFileSync(join(cwd, 'policy.mjs'), join(dir, 'policy.mjs'));
      } finally { rmSync(cwd, { recursive: true, force: true }); }
      const { usd, model } = answer;
      journal(run, 'виконавець', 'build', answer.failure ?? 'RETURNED', { usd, note: `${model} · $${usd?.toFixed(4) ?? 'н/д'}` });
      ({ report: last, feedback } = await judge({ run, dir, maker: `агент ${model}`, builderUsd: usd, prior }));
      spent += (last.usd.builder ?? limits.builderUsd) + (last.usd.reviewer ?? limits.reviewerUsd);
      if (last.verdict !== 'REJECTED') break;
    }
    if (last?.verdict === 'REJECTED') journal(run, 'контролер', 'escalate', 'NEEDS_HUMAN', { note: 'спроби або бюджет вичерпано' });
    return last;
  }

  // Відновлення після збою: код агента вже збережено, тому повторно за нього не платимо.
  async function resume(run) {
    const root = at('runs', run), pending = readdirSync(root).filter(name => existsSync(join(root, name, 'policy.mjs')) && !existsSync(join(root, name, 'report.json')));
    if (!pending.length) return null;
    const dir = join(root, pending.at(-1)), saved = existsSync(join(dir, 'builder.json')) ? json(join(dir, 'builder.json')) : null;
    journal(run, 'контролер', 'resume', 'STARTED', { note: pending.at(-1) });
    return (await judge({ run, dir, maker: saved ? `агент ${saved.model}` : 'фіксований файл', builderUsd: saved ? saved.usd : 0, prior: saved?.prior })).report;
  }

  function release(sha, by, via = 'термінал') {
    const refuse = reason => { journal(null, 'людина', 'release', 'REFUSED', { note: reason }); return { released: false, reason }; };
    if (!by) return refuse('вкажіть --by');
    if (!/^[0-9a-f]{64}$/.test(sha ?? '')) return refuse('потрібен повний SHA-256');
    if (releases().at(-1)?.sha256 === sha) return refuse('цю версію вже випущено');
    if (stopped()) return refuse('файл STOP');
    const report = reports().findLast(item => item.sha256 === sha && item.verdict === 'ACCEPTED');
    if (!report) return refuse('для цього SHA немає звіту ACCEPTED');
    if (report.contract !== approval()?.id || admission({ hidden: existsSync(at('control/holdout.json')) ? 'holdout' : 'replay' }).length) return refuse('контракт змінився після приймання');
    const candidate = at(report.path.replace('report.json', 'policy.mjs'));
    if (digest(readFileSync(candidate)) !== sha) return refuse('файл не збігається зі звітом');
    mkdirSync(at('release'), { recursive: true });
    copyFileSync(candidate, at('release/policy.mjs'));
    save(at('release/releases.json'), [...releases(), { sha256: sha, by, via, at: new Date().toISOString(), report: report.path }]);
    journal(report.run, 'людина', 'release', 'RELEASED', { note: `SHA ${sha.slice(0, 12)}` });
    return { released: true };
  }

  // Контроль самого рев’юера: чи знайде він відомий дефект без підказки.
  async function reviewControl(file) {
    const run = `${newRun()}-control`, dir = attemptDir(run, 1), candidate = join(dir, 'policy.mjs');
    // Коментар у першому рядку називає дефект, тому рев’юер його не отримує.
    writeFileSync(candidate, readFileSync(file, 'utf8').replace(/^\/\/.*\n/, ''));
    const result = await review(run, dir, candidate, []);
    const control = { run, defect: file.replaceAll('\\', '/').split('/').at(-1), sha256: digest(readFileSync(candidate)), caught: result.status === 'REPRODUCED', review: result };
    save(join(dir, 'control.json'), control);
    journal(run, 'рев’юер', 'control', control.caught ? 'CAUGHT' : 'MISSED', { usd: result.usd, note: `${control.defect} · ${result.requirement || '—'}` });
    return control;
  }

  const controls = () => !existsSync(at('runs')) ? [] : readdirSync(at('runs'), { recursive: true }).filter(name => /control\.json$/.test(name)).map(name => json(at('runs', name)));
  return { approve, admission, runGates, check, build, resume, release, reviewControl, reports, controls, releases, home };
}
