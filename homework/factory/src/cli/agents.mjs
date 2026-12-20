import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { git } from '../workspace/git.mjs';
import { stopPath } from '../runs/budget.mjs';
import { roles, loadPolicy } from '../security/policy.mjs';
import { ensure } from '../verification/gates.mjs';
import { select, providers, diagnose } from '../agents/providers.mjs';
import { demo, replayProbe } from '../agents/probe.mjs';
import { records } from '../agents/records.mjs';
import { health } from '../export/service.mjs';
import { exportStatus } from '../export/publish.mjs';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { runPlanning } from '../agents/planning.mjs';

async function verify() {
  const data = records();
  const view = exportStatus();
  ensure(!view.stale && !view.issues.length, 'Оновіть Dashboard та перевірте первинні докази.');
  const lab = (await health()).runs.filter(r => r.source === 'CLI Lab');
  ensure(lab.length === data.length && data.length, 'Немає проб або Dashboard показує іншу версію.');
  const lines = [];
  for (const record of data) {
    const run = lab.find(r => r.id === record.runId);
    const usage = record.usage;
    const outcome = { PASSED: 'accepted', FAILED: 'rejected', BLOCKED: 'interrupted' }[record.verdict];
    const complete = Object.values(usage.tokens).every(Number.isSafeInteger);
    ensure(run?.integrity.ok && run.outcome === outcome && run.agent === record.provider && run.model === usage.model
      && (!complete || isDeepStrictEqual(run.cost.tokens, usage.tokens))
      && (usage.reportedUsd === null || run.cost.usd === usage.reportedUsd && run.cost.provenance === 'reported'),
    'Розбіжність з CLI Lab · ' + record.runId);
    const sizes = record.verdict === 'PASSED' ? await replayProbe(record) : null;
    lines.push(record.provider + ' · Dashboard OK · ' + record.verdict + ' · ' + record.channel
      + (sizes ? ' · ' + sizes.join(', ') : ''));
  }
  return lines.join('\n');
}

function doctor() {
  const parent = resolve(tmpdir());
  const root = mkdtempSync(join(parent, 'factory-doctor-'));
  try {
    loadPolicy();
    mkdirSync(join(root, 'write-test'));
    const lines = ['Node ' + process.version + ' · ' + git(root, ['--version']).toString().trim(),
      'Тимчасова тека · запис доступний · STOP ' + (existsSync(stopPath) ? 'активний' : 'відсутній')];
    for (const provider of providers) {
      const choice = select('developer', provider);
      const check = diagnose(choice, root);
      lines.push(provider + ' ' + (check.version ?? '?') + ' · ' + choice.model
        + ' · авторизація ' + (check.authenticated ? 'OK' : '?') + ' · параметри ' + (check.flags ? 'OK' : '?')
        + ' · проба ' + (check.ready && !existsSync(stopPath) ? 'READY' : 'BLOCKED'));
    }
    return [...lines, 'AiChat · BLOCKED · прямий доступ CLI до файлів. Стан стенда й текстового каналу — project status',
      ...roles.map(role => role + ' → ' + select(role).provider)].join('\n');
  } finally {
    if (dirname(root) === parent) rmSync(root, { recursive: true, force: true });
  }
}

export async function agentsCli(args) {
  if (args.length === 1 && args[0] === 'doctor') return doctor();
  if (args.length === 2 && args[0] === 'agent' && args[1] === 'verify') return verify();
  const [group, action, ...rest] = args;
  if (group === 'agent' && ['analyze', 'plan'].includes(action)) {
    const id = rest.shift();
    const { values, tokens } = parseArgs({ args: rest, tokens: true, options: {
      revision: { type: 'string' }, provider: { type: 'string' },
    } });
    ensure(id && tokens.length === Object.keys(values).length && /^[1-9]\d*$/.test(values.revision)
      && Number.isSafeInteger(Number(values.revision)), 'Вкажіть TASK та --revision N один раз.');
    return runPlanning(id, action, Number(values.revision), values.provider);
  }
  const role = action === 'show' ? rest.shift() : 'developer';
  ensure(group === 'agent' && ['show', 'demo'].includes(action) && (!rest.length ||
    (rest.length === 2 && rest[0] === '--provider')), 'Вкажіть agent show <роль> або agent demo [--provider codex|claude].');
  if (action === 'show') return JSON.stringify(select(role, rest[1]), null, 2);
  const { record: r, path } = await demo(rest[1]);
  const summary = [r.provider + ' · ' + r.usage.model + ' · ' + r.status + ' · ' + r.verdict + ' · ' + r.channel,
    (r.reason ?? 'OK') + ' · ' + r.durationMs + ' мс · exit ' + r.exitCode,
    'Токени · ' + JSON.stringify(r.usage.tokens) + ' · reported USD ' + (r.usage.reportedUsd ?? '?'),
    'AiChat · BLOCKED', path].join('\n');
  if (r.verdict !== 'PASSED') throw new Error(summary);
  return summary;
}
