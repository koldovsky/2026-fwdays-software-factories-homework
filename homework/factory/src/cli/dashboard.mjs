import { start, stop, running, health, url } from '../export/service.mjs';
import { publish, exportStatus } from '../export/publish.mjs';

export async function dashboardCli(args) {
  const [action] = args;
  if (args.length !== 1) throw new Error('Вкажіть dashboard start|status|stop|export.');
  if (action === 'start') return start();
  if (action === 'stop') return stop();
  if (!['status', 'export'].includes(action)) throw new Error('Вкажіть dashboard start|status|stop|export.');
  const lines = [];
  if (action === 'export') publish(true);
  const view = exportStatus();
  const active = running();
  if (active) {
    lines.push('Dashboard · ' + url + ' · PID ' + active.pid);
    if (action === 'status') {
      const snapshot = await health();
      lines.push('API · ' + snapshot.generatedAt + ' · Run ' + snapshot.runs.length);
      const old = snapshot.runs.length !== view.count + view.probes || snapshot.runs.some(run =>
        !run.integrity.ok || view.files[(run.source === 'CLI Lab' ? 'lab/' : 'next-store/') + run.id + '/run.json']?.state !== run.state);
      if (old) lines.push('Увага · сервер ще показує попередній знімок.');
    }
  } else lines.push('Dashboard зупинено.');
  lines.push('Експорт · ' + (view.stale ? 'застарілий або відсутній' : 'актуальний')
    + ' · Run ' + view.count + ' · Control ' + view.controls.length);
  if (view.probes) lines.push('CLI Lab · синтетичних проб ' + view.probes);
  lines.push('G8 · прийнято завдань ' + view.metrics.acceptedTasks
    + ' · фактичні USD на прийняте завдання ' + (view.metrics.totals.actualUsd.perAcceptedTask ?? 'невідомо'));
  for (const t of view.metrics.tasks) lines.push([t.taskId, t.status, t.g8 && 'G8 ' + t.g8].filter(Boolean).join(' · '));
  if (view.stale || view.issues.length) throw new Error([...lines, ...view.issues].join('\n'));
  return lines.join('\n');
}
