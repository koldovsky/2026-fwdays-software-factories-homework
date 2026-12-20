import { fork } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { control, execute, reconcile, stopAll } from '../runs/runtime.mjs';
import { owner } from '../runs/ownership.mjs';
import { elapsed, terminal, stopPath } from '../runs/budget.mjs';
import { existsSync } from 'node:fs';
import { ensure } from '../verification/gates.mjs';
import { listTasks } from '../tasks/manager.mjs';
import { report, runIds } from '../runs/manager.mjs';
import { inspectRun, replayAttempt } from '../runs/orchestrator.mjs';

function formatStatus(id) {
  const { state, task, history, context } = inspectRun(id);
  const live = context.mode === 'aichat-files';
  const lines = [
    `${id}  ${state.status} · ${state.taskId}  ${task.status} · ` +
      (live ? 'AiChat · Developer Codex · QA та Reviewer Claude Code' : 'навчальна імітація Developer, QA, Reviewer'),
  ];
  if (state.elapsedMs !== undefined) {
    const pid = terminal(state.status) ? null : owner(id);
    lines.push('Час ' + elapsed(state) + ' мс · спроб ' + state.attempt + ' · технічних повторів '
      + state.technicalRetries + ' · повторних рев’ю ' + state.reviewRetries + (pid ? ' · PID ' + pid : ''));
  }
  if (state.reason) lines.push(state.reason);
  if (state.interruptionReason) lines.push(state.interruptionReason);
  for (let n = 1; n <= state.attempt; n++) {
    const key = 'attempt-' + n + '/evidence.json';
    if (!history.some(e => Object.hasOwn(e.artifacts, key))) {
      lines.push(`Attempt ${n} · ${state.status}`);
      continue;
    }
    const { gates } = report(id, key);
    if (live) {
      lines.push('Attempt ' + n + ' · ' + Object.entries(gates).map(([gate, row]) =>
        gate + ' ' + row.status + (row.total ? ' ' + row.passed + '/' + row.total : '')).join(' · '));
      continue;
    }
    const { G4, G5 } = gates;
    lines.push(`Attempt ${n} · G4 ${G4.status} ${G4.passed}/${G4.total}` +
      (G5 ? ` · G5 ${G5.status} ${G5.passed}/${G5.total} · G6–G7 імітовано`
        : ' · AC-001 1 ≠ 3 · G5–G7 не запускали → REWORK'));
  }
  if (state.status === 'PASSED') {
    lines.push('SHA-256 ' + state.candidateHash, 'runs/' + id + '/proof-pack.md');
    if (task.lastRunId === id && task.g8) lines.push('G8 ' + task.g8);
  }
  return lines.join('\n');
}


async function status(id) {
  await reconcile(id);
  for (let i = 0; ; i++) {
    try { return formatStatus(id); }
    catch (error) {
      if (i === 4 || !owner(id)) throw error;
      await wait(30);
    }
  }
}

function launch(options) {
  return new Promise((resolve, reject) => {
    const child = fork(new URL('../runs/worker.mjs', import.meta.url), [], {
      detached: true, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    child.once('error', reject);
    child.once('exit', () => reject(new Error('Процес зупинився до підтвердження запуску.')));
    child.once('message', message => {
      child.unref();
      child.channel?.unref();
      if (message.error) reject(new Error(message.error));
      else resolve(message.id + ' · перегляд через node factory.mjs run status ' + message.id);
    });
    child.send(options);
  });
}

export async function runsCli(args) {
  const [group, action, id, flag, number] = args;
  if (group === 'run' && action === 'preflight') {
    ensure(args.length === 5 && flag === '--revision' && /^[1-9]\d*$/.test(number)
      && Number.isSafeInteger(Number(number)), 'Вкажіть run preflight TASK-NNN --revision N.');
    return import('../runs/aichat.mjs').then(m => m.rehearse(id, Number(number)));
  }
  if (group === 'stop' && args.length === 1) return stopAll();
  if (group === 'status' && args.length === 1) {
    const runs = [];
    for (const runId of runIds()) runs.push(await status(runId));
    const tasks = listTasks().map(t => t.id + '  ' + t.status + '  ' + t.title);
    if (existsSync(stopPath)) tasks.unshift('STOP активний');
    return [...tasks, ...runs].join('\n') || 'Завдань і запусків поки немає.';
  }
  if (group === 'run' && args.length === 3) {
    if (action === 'status') return status(id);
    if (['pause', 'cancel'].includes(action)) {
      await control(id, action);
      return status(id);
    }
  }
  if (group === 'run' && id && ['start', 'resume'].includes(action)) {
    const flags = args.slice(3);
    const foreground = flags.includes('--foreground');
    if (foreground) flags.splice(flags.indexOf('--foreground'), 1);
    let retry;
    if (action === 'start' && flags.length === 1 && flags[0] === '--clean') retry = {};
    else if (action === 'start' && flags.length === 4 && flags[0] === '--from' && flags[2] === '--attempt'
        && /^[1-9]\d*$/.test(flags[3])) retry = { runId: flags[1], attempt: Number(flags[3]) };
    else ensure(!flags.length, 'Перевірте параметри запуску через --help.');
    const options = { action, id, retry };
    return foreground ? status(await execute(options)) : launch(options);
  }
  if (group === 'run' && action === 'replay' && args.length === 5 && flag === '--attempt'
      && /^[1-9]\d*$/.test(number)) {
    ensure(!existsSync(stopPath), 'STOP активний.');
    return replayAttempt(id, Number(number));
  }
  throw new Error('Перевірте команду запуску через --help.');
}
