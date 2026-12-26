import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.FACTORY_DASHBOARD_PORT || 4173);
const dataDirectory = join(root, 'runs/dashboard');
const statePath = join(dataDirectory, 'state.json');
const logDirectory = join(dataDirectory, 'logs');
const history = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { runs: [], approvedPlanId: null };
let busy = false;
let activeChild = null;
let manualStop = false;

const actions = {
  'gate-1.4': { title: 'Перевірка повноти опису задачі', args: ['factory.mjs', 'test', '1.4'] },
  'gate-1.1': { title: 'Перевірка погодженої версії вимоги', args: ['factory.mjs', 'test', '1.1'] },
  'gate-1.2': { title: 'Перевірка тестового договору', args: ['factory.mjs', 'test', '1.2'] },
  'gate-1.3': { title: 'Перевірка ризику', args: ['factory.mjs', 'test', '1.3'] },
  'maker-plan': { title: 'Maker складає план', args: ['maker.mjs', 'plan'] },
  'public-tests-defect': { title: 'Публічні тести зупинили дефектний код', args: ['--test', 'target/projection.test.mjs'] },
  'public-tests': { title: 'Публічні тести', args: ['--test', 'target/projection.test.mjs'] },
  checker: { title: 'Незалежний Checker', args: ['factory.mjs', 'check'] },
  'checker-defect': { title: 'Checker на навмисному дефекті', args: ['factory.mjs', 'check', 'evidence/rejected-projection.mjs'] },
};

async function saveState() {
  await mkdir(dataDirectory, { recursive: true });
  await writeFile(statePath, JSON.stringify(history, null, 2) + '\n');
}

async function createRollbackSnapshot(id, candidateBytes, mode = 'normal', savedBaseline = null) {
  const targetPath = join(root, 'target/projection.mjs');
  const baselineBytes = savedBaseline || await readFile(targetPath);
  const directory = join(root, 'runs/dashboard/rollbacks', id);
  await mkdir(directory, { recursive: true });
  const baselineSha256 = createHash('sha256').update(baselineBytes).digest('hex');
  const candidateSha256 = createHash('sha256').update(candidateBytes).digest('hex');
  await writeFile(join(directory, 'before.mjs'), baselineBytes);
  await writeFile(join(directory, 'record.json'), JSON.stringify({ id, mode, baselineSha256, candidateSha256, created: new Date().toISOString() }, null, 2) + '\n');
  await writeFile(targetPath, candidateBytes);
  history.lastAppliedRunId = id;
  history.rollbackState = { appliedRunId: id, mode, baselineSha256, candidateSha256, status: 'SNAPSHOT_SAVED' };
  return { baselineSha256, candidateSha256 };
}

async function rollbackAppliedCandidate(appliedRunId, reason) {
  const directory = join(root, 'runs/dashboard/rollbacks', appliedRunId);
  const recordPath = join(directory, 'record.json');
  const baselinePath = join(directory, 'before.mjs');
  if (!existsSync(recordPath) || !existsSync(baselinePath)) return { ok: false, message: 'Rollback snapshot is missing.' };
  const snapshot = JSON.parse(await readFile(recordPath, 'utf8'));
  const targetPath = join(root, 'target/projection.mjs');
  const currentSha = createHash('sha256').update(await readFile(targetPath)).digest('hex');
  if (currentSha !== snapshot.candidateSha256) return { ok: false, message: 'Current file changed after review; rollback stopped to avoid overwriting new work.' };
  const baselineBytes = await readFile(baselinePath);
  const restoredSha = createHash('sha256').update(baselineBytes).digest('hex');
  await writeFile(targetPath, baselineBytes);
  const result = { appliedRunId, status: 'ROLLED_BACK', reason, restoredSha, finished: new Date().toISOString() };
  await writeFile(join(directory, 'rollback.json'), JSON.stringify(result, null, 2) + '\n');
  history.rollbackState = { ...snapshot, status: 'ROLLED_BACK', restoredSha, reason };
  history.runs.push({ id: new Date().toISOString(), action: 'automatic-rollback', title: 'Reviewer не погодив зміну — відновлено попередній файл', status: 'ROLLED_BACK', sha256: restoredSha, output: `Відновлено попередній target/projection.mjs · SHA ${restoredSha}` });
  await saveState();
  return { ok: true, message: `Rollback completed · restored SHA ${restoredSha}` };
}

async function latestMakerPlan() {
  const directory = join(root, 'runs/maker');
  if (!existsSync(directory)) return null;
  const names = await readdir(directory);
  const statuses = await Promise.all(names.map(async name => {
    const statusFile = join(directory, name, 'status.json');
    if (!existsSync(statusFile)) return null;
    try { return JSON.parse(await readFile(statusFile, 'utf8')); } catch { return null; }
  }));
  const demoStart = history.demoStartedAt ? Date.parse(history.demoStartedAt) : NaN;
  return statuses.filter(status => {
    if (status?.phase !== 'PLAN_READY') return false;
    if (!Number.isFinite(demoStart)) return true;
    return Date.parse(status.finished || '') >= demoStart;
  }).sort((a, b) => b.id.localeCompare(a.id))[0] || null;
}

async function allMakerRuns() {
  const directory = join(root, 'runs/maker');
  if (!existsSync(directory)) return [];
  const names = await readdir(directory);
  const statuses = await Promise.all(names.map(async name => {
    const runDirectory = join(directory, name);
    const statusFile = join(runDirectory, 'status.json');
    const eventsFile = join(runDirectory, 'events.jsonl');
    if (!existsSync(statusFile)) return null;
    try {
      const status = JSON.parse(await readFile(statusFile, 'utf8'));
      if (!['PLAN_READY', 'MAKER_IMPLEMENTED', 'PLAN_FAILED', 'IMPLEMENT_FAILED'].includes(status.phase)) return null;
      const usage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, turns: 0 };
      if (existsSync(eventsFile)) {
        for (const line of (await readFile(eventsFile, 'utf8')).split('\n').filter(Boolean)) {
          try {
            const event = JSON.parse(line);
            if (event.type !== 'turn.completed' || !event.usage) continue;
            usage.inputTokens += event.usage.input_tokens || 0;
            usage.cachedInputTokens += event.usage.cached_input_tokens || 0;
            usage.outputTokens += event.usage.output_tokens || 0;
            usage.turns += 1;
          } catch {}
        }
      }
      const startMatch = status.id?.match(/^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z/);
      const startedAt = startMatch ? Date.parse(`${startMatch[1]}T${startMatch[2]}:${startMatch[3]}:${startMatch[4]}.${startMatch[5]}Z`) : NaN;
      const finishedAt = status.finished ? Date.parse(status.finished) : NaN;
      const durationMs = status.durationMs || (Number.isFinite(startedAt) && Number.isFinite(finishedAt) ? finishedAt - startedAt : null);
      return { id: status.id, phase: status.phase, workspace: status.workspace || null, usage: usage.turns ? usage : null, durationMs, finished: status.finished || null, approvedPlan: status.approvedPlan || null };
    } catch { return null; }
  }));
  return statuses.filter(Boolean).sort((a, b) => a.id.localeCompare(b.id));
}

async function allReviewerRuns() {
  const directory = join(root, 'runs/reviewer');
  if (!existsSync(directory)) return [];
  const names = await readdir(directory);
  const results = await Promise.all(names.map(async name => {
    const runDirectory = join(directory, name);
    const statusFile = join(runDirectory, 'status.json');
    const eventsFile = join(runDirectory, 'events.jsonl');
    if (!existsSync(statusFile)) return null;
    try {
      const status = JSON.parse(await readFile(statusFile, 'utf8'));
      const usage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, turns: 0 };
      if (existsSync(eventsFile)) {
        for (const line of (await readFile(eventsFile, 'utf8')).split('\n').filter(Boolean)) {
          try {
            const event = JSON.parse(line);
            if (event.type !== 'turn.completed' || !event.usage) continue;
            usage.inputTokens += event.usage.input_tokens || 0;
            usage.cachedInputTokens += event.usage.cached_input_tokens || 0;
            usage.outputTokens += event.usage.output_tokens || 0;
            usage.turns += 1;
          } catch {}
        }
      }
      return { id: status.id, phase: status.phase, verdict: status.verdict, mode: status.mode, appliedRunId: status.appliedRunId, result: status.result || null, durationMs: status.durationMs || null, usage: usage.turns ? usage : null, finished: status.finished || null };
    } catch { return null; }
  }));
  return results.filter(Boolean).sort((a, b) => a.id.localeCompare(b.id));
}

async function publicState() {
  const plan = await latestMakerPlan();
  const allMakerHistory = await allMakerRuns();
  const allReviewerHistory = await allReviewerRuns();
  const demoStart = history.demoStartedAt ? Date.parse(history.demoStartedAt) : NaN;
  const makerRuns = allMakerHistory.filter(item => !Number.isFinite(demoStart) || Date.parse(item.finished || '') >= demoStart);
  const reviewerRuns = allReviewerHistory.filter(item => !Number.isFinite(demoStart) || Date.parse(item.finished || '') >= demoStart);
  const demoMakerAttempts = makerRuns.filter(item => ['MAKER_IMPLEMENTED', 'IMPLEMENT_FAILED'].includes(item.phase) && (!Number.isFinite(demoStart) || Date.parse(item.finished || '') >= demoStart)).length;
  const latestReviewer = reviewerRuns.filter(item => !Number.isFinite(demoStart) || Date.parse(item.finished || '') >= demoStart).at(-1) || null;
  const latestImplementation = makerRuns.filter(item => item.phase === 'MAKER_IMPLEMENTED' && history.approvedPlanId && item.approvedPlan === history.approvedPlanId).at(-1) || null;
  let candidate = null;
  if (latestImplementation?.workspace) {
    const candidatePath = join(latestImplementation.workspace, 'target/projection.mjs');
    if (existsSync(candidatePath)) candidate = { runId: latestImplementation.id, approvedPlan: latestImplementation.approvedPlan, text: await readFile(candidatePath, 'utf8'), sha256: createHash('sha256').update(await readFile(candidatePath)).digest('hex') };
  }
  const currentCodeSha = createHash('sha256').update(await readFile(join(root, 'target/projection.mjs'))).digest('hex');
  const reportsDirectory = join(root, 'runs/check');
  let reports = [];
  if (existsSync(reportsDirectory)) {
    const files = (await readdir(reportsDirectory)).filter(name => name.endsWith('.json')).sort();
    reports = await Promise.all(files.map(async name => {
      try { return { file: `runs/check/${name}`, report: JSON.parse(await readFile(join(reportsDirectory, name), 'utf8')) }; }
      catch { return null; }
    }));
    const reportTime = id => {
      const m = String(id || '').match(/^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z/);
      return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`) : Date.parse(id || '');
    };
    reports = reports.filter(item => item?.report?.caseBankSha256 && item?.report?.checkerSha256 && (!Number.isFinite(demoStart) || reportTime(item.report.id) >= demoStart));
  }
  return {
    busy,
    task: await readFile(join(root, 'target/task.md'), 'utf8'),
    plan: plan ? { id: plan.id, text: await readFile(plan.plan, 'utf8') } : null,
    approvedPlanId: history.approvedPlanId,
    approvalSource: history.approvalSource || null,
    runs: history.runs.slice().reverse(),
    makerRuns,
    reviewerRuns,
    latestReviewer: latestReviewer ? { ...latestReviewer, text: latestReviewer.result && existsSync(latestReviewer.result) ? await readFile(latestReviewer.result, 'utf8') : null } : null,
    candidate,
    currentCodeSha,
    lastAppliedRunId: history.lastAppliedRunId || null,
    rollbackState: history.rollbackState || null,
    reports: reports.reverse(),
    appUrl: '/app',
    limits: { perStepTimeoutMinutes: 5, makerImplementAttemptsMax: 3, attemptsUsed: demoMakerAttempts },
    cost: { note: 'Грошову вартість не показуємо. Токени обліковуються окремо.' },
  };
}

function respond(response, status, body, type = 'application/json; charset=utf-8') {
  response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  if (type.startsWith('application/json')) return response.end(JSON.stringify(redactMachinePaths(body)));
  response.end(type.startsWith('text/plain') ? redactMachinePaths(body) : body);
}

function redactMachinePaths(value) {
  if (typeof value === 'string') {
    return value
      .replace(/(?:\/Users\/|\/home\/)[^\s"'<>]+/g, '[локальний шлях приховано]')
      .replace(/(?<![:/])\/(?:var|private|tmp|Applications|Library|Volumes|System|opt|usr|etc|bin|sbin)\/[^\s"'<>]+/g, '[системний шлях приховано]')
      .replace(/(?:[A-Za-z]:\\Users\\)[^\s"'<>]+/g, '[локальний шлях приховано]');
  }
  if (Array.isArray(value)) return value.map(redactMachinePaths);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactMachinePaths(item)]));
  return value;
}

function allowedProjectFile(name) {
  if (['target/index.html', 'target/styles.css', 'target/projection.mjs', 'target/task.md', 'docs/CALC-001-handoff.md', 'checklist.md', 'task-template.md', 'proof-pack.md'].includes(name)) return true;
  if (/^runs\/maker\/[\w.-]+\/(plan\.md|maker-result\.md)$/.test(name)) return true;
  if (/^runs\/check\/[\w.-]+\.json$/.test(name)) return true;
  if (/^runs\/dashboard\/logs\/[\w.-]+\.log$/.test(name)) return true;
  return false;
}

async function runCommand(action, args, title, metadata = {}) {
  if (busy) return { status: 409, body: { error: 'Інший крок ще виконується.' } };
  busy = true;
  const id = `${new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')}-${Math.random().toString(16).slice(2, 8)}`;
  const logName = `${id}-${action}.log`;
  const record = { id, action, title, status: 'RUNNING', started: new Date().toISOString(), log: `runs/dashboard/logs/${logName}` };
  history.runs.push(record);
  await mkdir(logDirectory, { recursive: true });
  await saveState();

  return await new Promise(resolveRun => {
    const child = spawn(process.execPath, args, { cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    activeChild = child;
    manualStop = false;
    const chunks = [`$ node ${args.join(' ')}\n`];
    const timer = setTimeout(() => child.kill('SIGTERM'), 5 * 60 * 1000);
    const append = chunk => { chunks.push(chunk.toString()); record.output = chunks.join('').slice(-5000); };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('error', error => chunks.push(`\n${error.message}\n`));
    child.on('close', async code => {
      clearTimeout(timer);
      const output = chunks.join('');
      await writeFile(join(logDirectory, logName), output);
      const planId = output.match(/Run ID: ([\w.-]+)/)?.[1];
      const reviewerVerdict = action === 'reviewer-run' ? output.match(/^REVIEW VERDICT: (APPROVE|REQUEST_CHANGES|REVIEW_FAILED)\b/m)?.[1] || 'NEEDS_HUMAN' : null;
      const expectedRejection = (action === 'checker-defect' && code === 1 && output.includes('REJECTED')) ||
        (action === 'public-tests-defect' && code === 1 && output.includes('not ok'));
      Object.assign(record, { status: manualStop ? 'STOPPED' : expectedRejection ? 'EXPECTED_REJECTION' : code === 0 ? 'PASS' : 'FAIL', exitCode: code, finished: new Date().toISOString(), output: output.slice(0, 5000), ...(planId ? { makerRunId: planId } : {}), ...(metadata.planId ? { approvedPlanId: metadata.planId } : {}), ...(reviewerVerdict ? { reviewerVerdict } : {}) });
      if (action === 'maker-plan' && code === 0 && planId) history.latestPlanId = planId;
      if (action === 'reviewer-run' && (code !== 0 || reviewerVerdict !== 'APPROVE' || metadata.mode === 'challenge')) {
        const shouldRollback = code !== 0 || reviewerVerdict !== 'APPROVE' || metadata.mode === 'challenge';
        if (shouldRollback) {
          const rollback = await rollbackAppliedCandidate(metadata.appliedRunId, `Reviewer verdict: ${reviewerVerdict}`);
          record.status = rollback.ok ? metadata.mode === 'challenge' && reviewerVerdict === 'REQUEST_CHANGES' ? 'DEFECT_FOUND_AND_ROLLED_BACK' : 'REVIEW_FAILED_AND_ROLLED_BACK' : 'ROLLBACK_BLOCKED';
          record.output += `\n${rollback.message}`;
        }
      }
      await saveState();
      busy = false;
      activeChild = null;
      resolveRun({ status: 200, body: { record, output: record.output } });
    });
  });
}

const server = createServer(async (request, response) => {
  try {
    const origin = request.headers.origin;
    if (origin && ![`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(origin)) {
      return respond(response, 403, { error: 'Панель приймає команди лише з цього локального сайту.' });
    }
    const url = new URL(request.url, `http://127.0.0.1:${port}`);
    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/factory-dashboard.html')) {
      return respond(response, 200, await readFile(join(root, 'factory-dashboard.html'), 'utf8'), 'text/html; charset=utf-8');
    }
    if (request.method === 'GET' && url.pathname === '/app') {
      response.writeHead(302, { Location: '/target/index.html' });
      return response.end();
    }
    if (request.method === 'GET' && url.pathname.startsWith('/target/')) {
      const name = url.pathname.slice(1);
      if (!allowedProjectFile(name)) return respond(response, 404, { error: 'Файл не доступний через панель.' });
      const type = extname(name) === '.html' ? 'text/html; charset=utf-8' : extname(name) === '.css' ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8';
      return respond(response, 200, await readFile(join(root, name), 'utf8'), type);
    }
    if (request.method === 'GET' && url.pathname.startsWith('/api/file/')) {
      const name = decodeURIComponent(url.pathname.slice('/api/file/'.length));
      if (!allowedProjectFile(name)) return respond(response, 404, { error: 'Файл не доступний через панель.' });
      return respond(response, 200, await readFile(join(root, name), 'utf8'), 'text/plain; charset=utf-8');
    }
    if (request.method === 'GET' && url.pathname === '/api/state') return respond(response, 200, await publicState());
    if (request.method === 'POST' && url.pathname === '/api/stop') {
      if (!activeChild) return respond(response, 409, { error: 'Зараз немає запущеного процесу.' });
      manualStop = true;
      activeChild.kill('SIGTERM');
      return respond(response, 200, { status: 'STOP_REQUESTED' });
    }
    if (request.method !== 'POST' || !url.pathname.startsWith('/api/run/')) return respond(response, 404, { error: 'Невідомий запит.' });

    const action = url.pathname.slice('/api/run/'.length);
    let body = '';
    for await (const chunk of request) body += chunk;
    const payload = body ? JSON.parse(body) : {};
    if (busy) return respond(response, 409, { error: 'Інший крок ще виконується.' });

    const prerequisites = {
      'view-task': 'gate-1.4', 'gate-1.1': 'view-task', 'gate-1.2': 'gate-1.1',
      'gate-1.3': 'gate-1.2', 'maker-plan': 'gate-1.3', 'approve-plan': 'maker-plan',
      'maker-implement': 'maker-plan', 'apply-candidate': 'maker-implement',
      'public-demo-inject': 'apply-candidate', 'public-tests-defect': 'public-demo-inject',
      'maker-repair': 'public-tests-defect', 'apply-repair': 'maker-repair', 'public-tests': 'apply-repair', 'checker-defect': 'public-tests',
      'checker': 'checker-defect', 'apply-demo-defect': 'checker',
      'release-hold': 'reviewer-run',
    };
    const required = prerequisites[action];
    const passed = name => history.runs.some(run => run.action === name && ['PASS', 'EXPECTED_REJECTION', 'DEFECT_FOUND_AND_ROLLED_BACK'].includes(run.status));
    if (required && !passed(required)) return respond(response, 409, { error: `Перехід зупинено. Спочатку заверши етап ${required}.` });

    if (action === 'approve-plan') {
      const plan = await latestMakerPlan();
      if (!plan || plan.id !== payload.planId) return respond(response, 409, { error: 'Спочатку запусти Maker-а й перевір його план.' });
      history.approvedPlanId = plan.id;
      history.planApprovedAt = new Date().toISOString();
      history.approvalSource = 'Погодження натиснуто людиною в Factory walkthrough';
      await saveState();
      return respond(response, 200, { status: 'APPROVED', planId: plan.id, message: 'План погоджено людиною.' });
    }
    if (action === 'maker-implement') {
      const planId = payload.planId || history.approvedPlanId;
      if (!planId || planId !== history.approvedPlanId) return respond(response, 409, { error: 'Спочатку погодь показаний план.' });
      const demoStart = history.demoStartedAt ? Date.parse(history.demoStartedAt) : NaN;
      const attemptsUsed = (await allMakerRuns()).filter(item => ['MAKER_IMPLEMENTED', 'IMPLEMENT_FAILED'].includes(item.phase) && (!Number.isFinite(demoStart) || Date.parse(item.finished || '') >= demoStart)).length;
      if (attemptsUsed >= 3) return respond(response, 429, { error: 'Вичерпано ліміт 3 реалізацій Maker-а для цього навчального запуску.' });
      const planDirectory = join(root, 'runs/maker', planId);
      const planStatus = JSON.parse(await readFile(join(planDirectory, 'status.json'), 'utf8'));
      if (planStatus.phase !== 'PLAN_READY') return respond(response, 409, { error: 'План уже використаний або не готовий.' });
      const result = await runCommand(action, ['maker.mjs', 'implement', planId], 'Maker реалізує погоджений план', { planId });
      return respond(response, result.status, result.body);
    }
    if (action === 'maker-repair') {
      const planId = history.approvedPlanId;
      const failure = history.runs.findLast(run => ['public-tests-defect', 'public-tests'].includes(run.action));
      const snapshot = history.rollbackState;
      const currentSha = createHash('sha256').update(await readFile(join(root, 'target/projection.mjs'))).digest('hex');
      if (!planId || !failure?.log || failure.exitCode !== 1 || !['FAIL', 'EXPECTED_REJECTION'].includes(failure.status) || snapshot?.status !== 'SNAPSHOT_SAVED' || currentSha !== snapshot.candidateSha256) {
        return respond(response, 409, { error: 'Для виправлення потрібні актуальний дефектний код і невдалий публічний тест.' });
      }
      const demoStart = history.demoStartedAt ? Date.parse(history.demoStartedAt) : NaN;
      const attempts = (await allMakerRuns()).filter(r => ['MAKER_IMPLEMENTED', 'IMPLEMENT_FAILED'].includes(r.phase) && (!Number.isFinite(demoStart) || Date.parse(r.finished || '') >= demoStart)).length;
      if (attempts >= 3) return respond(response, 429, { error: 'Вичерпано ліміт 3 реалізацій Maker-а.' });
      const result = await runCommand(action, ['maker.mjs', 'repair', planId, failure.log.split('/').at(-1)], 'Maker повторно виправляє помилку тесту', { planId });
      return respond(response, result.status, result.body);
    }
    if (action === 'view-task') {
      const record = { id: new Date().toISOString(), action, title: 'Людина відкрила вимогу CALC-01', status: 'PASS', output: await readFile(join(root, 'target/task.md'), 'utf8') };
      history.runs.push(record);
      await saveState();
      return respond(response, 200, { record, output: record.output });
    }
    if (action === 'apply-candidate' || action === 'apply-repair') {
      if (typeof payload.runId !== 'string' || !/^[\w.-]+$/.test(payload.runId)) return respond(response, 400, { error: 'Некоректний ID запуску Maker-а.' });
      const runDirectory = join(root, 'runs/maker', payload.runId);
      const status = JSON.parse(await readFile(join(runDirectory, 'status.json'), 'utf8'));
      const expectedPath = join(status.workspace, 'target/projection.mjs');
      if (status.phase !== 'MAKER_IMPLEMENTED' || status.approvedPlan !== history.approvedPlanId || !existsSync(expectedPath) || (action === 'apply-repair' && !status.repairOf) || (action === 'apply-candidate' && status.repairOf)) {
        return respond(response, 409, { error: 'Немає готової реалізації Maker-а для перегляду.' });
      }
      if (existsSync(join(root, 'runs/dashboard/rollbacks', payload.runId, 'record.json'))) return respond(response, 409, { error: 'Для цього запуску вже збережено rollback snapshot.' });
      const source = await readFile(expectedPath);
      let baseline = null;
      if (action === 'apply-repair') {
        const snapshot = history.rollbackState;
        const sha = createHash('sha256').update(await readFile(join(root, 'target/projection.mjs'))).digest('hex');
        if (snapshot?.status !== 'SNAPSHOT_SAVED' || sha !== snapshot.candidateSha256) return respond(response, 409, { error: 'Код змінився після невдалого тесту.' });
        const previous = JSON.parse(await readFile(join(root, 'runs/dashboard/rollbacks', snapshot.appliedRunId, 'record.json'), 'utf8'));
        baseline = await readFile(join(root, 'runs/dashboard/rollbacks', snapshot.appliedRunId, 'before.mjs'));
        if (createHash('sha256').update(baseline).digest('hex') !== previous.baselineSha256) return respond(response, 409, { error: 'Резервна версія не збігається з SHA.' });
      }
      const { baselineSha256, candidateSha256 } = await createRollbackSnapshot(payload.runId, source, 'normal', baseline);
      const record = { id: new Date().toISOString(), action, title: action === 'apply-repair' ? 'Застосовано виправлення Maker-а' : 'Людина перенесла переглянутий файл Maker-а', status: 'PASS', sha256: candidateSha256, output: `Перенесено тільки target/projection.mjs · SHA ${candidateSha256} · збережено попередній SHA ${baselineSha256}` };
      history.runs.push(record);
      await saveState();
      return respond(response, 200, { record, output: record.output });
    }
    if (action === 'public-demo-inject') {
      const id = `public-demo-${Date.now()}-${randomUUID().slice(0, 8)}`;
      const source = await readFile(join(root, 'evidence/rejected-projection.mjs'));
      const { baselineSha256, candidateSha256 } = await createRollbackSnapshot(id, source, 'public-demo');
      const record = { id: new Date().toISOString(), action, title: 'Демо · внесено дефект для публічного тесту', status: 'PASS', sha256: candidateSha256, output: `Дефектний код SHA ${candidateSha256} · попередній SHA ${baselineSha256} збережено. Наступний тест перевірить цей код.` };
      history.runs.push(record);
      await saveState();
      return respond(response, 200, { record, output: record.output });
    }
    if (action === 'apply-demo-defect') {
      const challengeId = `review-challenge-${Date.now()}-${randomUUID().slice(0, 8)}`;
      const defectPath = join(root, 'evidence/rejected-projection.mjs');
      const source = await readFile(defectPath);
      const { baselineSha256, candidateSha256 } = await createRollbackSnapshot(challengeId, source, 'challenge');
      const record = { id: new Date().toISOString(), action, title: 'Демо: внесено відомий дефект', status: 'PASS', sha256: candidateSha256, output: `Тестовий дефект тимчасово застосовано · SHA ${candidateSha256} · попередня версія збережена ${baselineSha256}` };
      history.runs.push(record);
      await saveState();
      return respond(response, 200, { record, output: record.output, appliedRunId: challengeId });
    }
    if (action === 'reviewer-run') {
      const appliedRunId = history.lastAppliedRunId;
      if (!appliedRunId || history.rollbackState?.status !== 'SNAPSHOT_SAVED') return respond(response, 409, { error: 'Немає активного кандидата з rollback snapshot для рев’ю.' });
      const mode = history.rollbackState.mode === 'challenge' ? 'challenge' : 'normal';
      const result = await runCommand(action, ['reviewer.mjs', 'review', appliedRunId, mode], mode === 'challenge' ? 'Reviewer шукає відомий дефект і запускає rollback' : 'Незалежний Reviewer перевіряє кандидат', { appliedRunId, mode });
      return respond(response, result.status, result.body);
    }
    if (action === 'release-hold') {
      const candidate = join(root, 'target/projection.mjs');
      const sha = createHash('sha256').update(await readFile(candidate)).digest('hex');
      const decision = { id: new Date().toISOString(), action, sha256: sha, status: 'HOLD', title: 'Людина залишила реліз на незалежному рев’ю', output: `Рішення для SHA ${sha.slice(0, 12)}. Реліз очікує незалежного рев’юера; публікація не виконується.` };
      history.runs.push(decision);
      await saveState();
      return respond(response, 200, { record: decision, output: decision.output });
    }
    const spec = actions[action];
    if (!spec) return respond(response, 404, { error: 'Ця дія не налаштована.' });
    const result = await runCommand(action, spec.args, spec.title);
    return respond(response, result.status, result.body);
  } catch (error) {
    busy = false;
    return respond(response, 500, { error: error.message });
  }
});

server.listen(port, '127.0.0.1', () => console.log(`Factory walkthrough: http://127.0.0.1:${port}`));
