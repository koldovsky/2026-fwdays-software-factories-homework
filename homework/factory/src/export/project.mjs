import { isDeepStrictEqual } from 'node:util';
import { listTaskIds } from '../storage/tasks.mjs';
import { verifiedTask } from '../tasks/verified.mjs';
import { audit, get, runIds } from '../runs/manager.mjs';
import { linkedRun } from '../runs/orchestrator.mjs';
import { owner } from '../runs/ownership.mjs';
import { readSealedControl } from '../verification/control.mjs';
import { ensure, sha256 } from '../verification/gates.mjs';
import { summarize } from './metrics.mjs';
import { digest, publicControl, nextRun, nextProbe, unavailable } from './next-store.mjs';
import { records } from '../agents/records.mjs';

function reader(id, history) {
  const seals = Object.assign({}, ...history.map(event => event.artifacts));
  return key => {
    const bytes = get(id, key);
    ensure(sha256(bytes) === seals[key], 'Непідтверджений доказ.');
    return JSON.parse(bytes);
  };
}

export function project() {
  const tasks = new Map();
  const controls = new Map();
  const ids = new Set(runIds(true));
  const files = {};
  const issues = [];
  const usage = [];
  const accepted = new Set();
  const summary = [];
  const revisions = [];

  for (const id of listTaskIds()) {
    try {
      const task = verifiedTask(id);
      tasks.set(id, task);
      revisions.push([id, task.state.lastEventHash]);
      for (const event of task.history) {
        if (event.type === 'START_RUN') ids.add(event.details.runId);
        if (event.details?.usage) usage.push({ taskId: id, usage: event.details.usage });
        if (event.type !== 'SEAL_CHECKS') continue;
        const { anchor } = event.details;
        const key = id + '-v' + anchor.version;
        try {
          const bundle = readSealedControl(id, anchor);
          const manifest = bundle['manifest.json'];
          ensure(manifest.version === anchor.version && manifest.binding.taskId === id
            && (manifest.profile.name === 'search-model'
              || manifest.adapter === 'aichat-files' && manifest.profile.name === 'feature'), 'Невідома версія Control.');
          const view = publicControl(id, anchor.version, bundle);
          controls.set(key, { view, anchor, binding: manifest.binding });
          files['control/' + key + '/task.json'] = view;
        } catch { issues.push(key + ' · не підтверджено Control'); }
      }
    } catch {
      tasks.delete(id);
      issues.push(id + ' · перевірте стан, документи й журнал Task');
    }
  }
  for (const id of [...ids].sort()) {
    let projected;
    try {
      const data = audit(id);
      const task = tasks.get(data.state.taskId);
      ensure(task, 'Немає підтвердженого Task.');
      const { state, context, history } = linkedRun(data, task);
      const { taskId } = state;
      const control = controls.get(taskId + '-v' + context.control.version);
      ensure(control && isDeepStrictEqual(control.anchor, context.control)
        && isDeepStrictEqual(control.binding.requirements, context.approvals.requirements)
        && isDeepStrictEqual(control.binding.plan, context.approvals.plan), 'Інша версія Control.');
      const load = reader(id, history);
      const calls = [];
      for (const e of history) {
        const saved = [e.details.usage];
        for (const path of Object.keys(e.artifacts)) {
          if (/^attempt-\d+\/(builder|review|gates\/G6)\.json$/.test(path)) saved.push(load(path).usage);
        }
        for (const item of saved.filter(Boolean)) {
          calls.push({ taskId, runId: id, attempt: e.attempt || null, usage: item });
        }
      }
      const pid = Number(owner(id)) || null;
      projected = nextRun({ ...data, task: task.state }, control.view, pid, load, summarize(calls, []).calls);
      revisions.push([id, state.lastHash]);
      usage.push(...calls);
      if (['ACCEPTED', 'INTEGRATING', 'COMPLETED'].includes(task.state.status)
          && task.state.lastRunId === id && state.status === 'PASSED'
          && task.state.candidateHash === state.candidateHash) accepted.add(taskId);
    } catch {
      issues.push(id + ' · журнал, стан або первинні докази не підтверджено');
      projected = unavailable(id);
    }
    for (const [key, item] of Object.entries(projected)) files['next-store/' + id + '/' + key] = item;
  }
  for (const [id, { state }] of tasks) {
    summary.push({ taskId: id, status: state.status, revision: state.revision, g8: state.g8 ?? null });
  }
  let metrics;
  try { metrics = summarize(usage, accepted); }
  catch {
    issues.push('Суперечливі дані витрат. Підсумок недоступний.');
    metrics = summarize([], accepted);
  }
  let probes = [];
  try { probes = records(); } catch { issues.push('Не підтверджено звіти CLI Lab.'); }
  for (const record of probes) {
    revisions.push([record.runId, record.hash]);
    for (const [key, value] of Object.entries(nextProbe(record))) files['lab/' + record.runId + '/' + key] = value;
  }
  const lab = summarize(probes.map(({ taskId, runId, attempt, usage }) => ({ taskId, runId, attempt, usage })), []);
  files['metrics.json'] = { ...metrics, incomplete: issues.length > 0, tasks: summary, lab };
  return { files, issues, count: ids.size, probes: probes.length, controls: [...controls.keys()],
    fingerprint: digest({ files, revisions, issues }) };
}
