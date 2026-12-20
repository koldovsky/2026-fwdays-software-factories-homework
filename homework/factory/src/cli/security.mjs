import { existsSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { loadPolicy, roles } from '../security/policy.mjs';
import { measure } from '../security/matrix.mjs';
import { cliVersions } from '../security/cli-probes.mjs';
import { records } from '../agents/records.mjs';
import { directory } from '../verification/control.mjs';
import { json, ensure, sha256 } from '../verification/gates.mjs';
import { read, save } from '../workspace/files.mjs';

function show(policy, role) {
  ensure(roles.includes(role), 'Вкажіть роль — ' + roles.join(', '));
  const { read, write } = policy.roles[role];
  return [role, 'Читає · ' + read.join(', '), 'Записує · ' + write.join(', '),
    'Інші ресурси, довільні команди, мережа, Git-авторизація, hooks, глобальні Skills та MCP заборонені.',
    ...Object.entries(policy.risks).map(([level, risk]) => level + ' · ' + risk.actions.join(', ')
      + ' · ' + risk.profile + (risk.humanBefore ? ' · попередній дозвіл людини' : '')),
    'Codex і Claude Code · BLOCKED'].join('\n');
}

function markdown(report) {
  return ['# Межі доступу у Windows', '', report.date + ' · ' + report.platform + ' · Node ' + report.node,
    'Codex ' + (report.cli.codex ?? '?') + ' · Claude Code ' + (report.cli.claude ?? '?'),
    '', 'Політика SHA-256 ' + report.policyHash, '',
    'Доступ до реального проєкту заблоковано для обох CLI. UNKNOWN означає відсутність доказу.',
    'controller перевіряє рішення контролера, training — довірений приклад, signature — одноразові ключі.',
    'codex-strict і codex-diagnostic запускають локальний probe.cjs без моделі. Другий профіль дозволяє широке читання лише для діагностики.',
    'claude-help перевіряє наявність параметрів. PROBE посилається на звіт CLI у logs/agents/.',
    'Відсутність зміни або запису про дію не доводить заборони. Такі дії залишаються UNKNOWN.', '',
    '| Перевірка | Роль | Дія | Очікування | Факт | Доказ |',
    '|---|---|---|---|---|---|',
    ...report.rows.map(r => '| ' + [r.layer, r.role, r.action, r.expected, r.actual, r.evidence].join(' | ') + ' |'), '',
  ].join('\n');
}

function input(policy, reports) {
  const sources = ['security/policy.mjs', 'security/cli-probes.mjs', 'security/probe.cjs', 'security/approval.mjs',
    'security/matrix.mjs', 'cli/security.mjs', 'runs/training.mjs', 'export/next-store.mjs', 'export/metrics.mjs',
    'workspace/git.mjs', 'workspace/index.mjs', 'runs/orchestrator.mjs', 'runs/checks.mjs', 'runs/budget.mjs'];
  return { platform: process.platform, node: process.version, cli: cliVersions(), policyHash: policy.hash,
    reports: reports.map(r => r.hash),
    probeHash: sha256(sources.map(name => sha256(read(resolve(import.meta.dirname, '..', name)))).join('')) };
}

function summary(report) {
  const rows = report.rows;
  const trusted = rows.filter(r => ['controller', 'training', 'signature'].includes(r.layer));
  const failed = trusted.filter(r => r.actual !== r.expected);
  const mismatch = rows.filter(r => r.actual !== 'UNKNOWN' && r.actual !== r.expected);
  const unknown = rows.filter(r => r.actual === 'UNKNOWN');
  const strict = rows.find(r => r.layer === 'codex-strict' && r.action === 'sandbox');
  const results = [
    report.date + ' · ' + report.platform + ' · ' + report.node,
    'Контролер, навчальний сценарій і тестові підписи · ' + (trusted.length - failed.length) + '/' + trusted.length,
    'Codex ' + (report.cli.codex ?? '?') + ' · BLOCKED · ' + (strict?.evidence ?? 'UNKNOWN'),
    'Claude Code ' + (report.cli.claude ?? '?') + ' · BLOCKED · ізоляція CLI не підтверджена',
    'Матриця · ' + rows.length + ' · розбіжностей ' + mismatch.length + ' · без доказу ' + unknown.length,
    'logs/security/matrix.md · logs/security/matrix.json',
  ];
  ensure(trusted.length && !failed.length, 'BLOCKED · ' + results.join('\n'));
  return results.join('\n');
}

export async function securityCli(args) {
  const [action, role] = args;
  const policy = loadPolicy();
  if (action === 'show' && args.length === 2) return show(policy, role);
  ensure(args.length === 1 && ['test', 'status'].includes(action), 'Вкажіть security show <роль> | test | status.');
  if (action === 'status' && !existsSync(resolve(import.meta.dirname, '../../logs/security/matrix.json'))) {
    return 'Codex і Claude Code · BLOCKED · немає матриці. Виконайте node factory.mjs security test.';
  }
  const dir = directory(['logs', 'security'], action === 'test');
  const path = join(dir, 'matrix.json');
  const reports = records().filter(r => r.policyHash === policy.hash);
  const current = input(policy, reports);
  if (action === 'status') {
    const report = JSON.parse(read(path));
    const { date, rows, ...saved } = report;
    if (!isDeepStrictEqual(saved, current) || read(join(dir, 'matrix.md')).toString() !== markdown(report)) {
      return 'BLOCKED · застаріла або змінена матриця. Повторіть node factory.mjs security test.';
    }
    return summary(report);
  }
  const rows = await measure(policy, current.cli, reports);
  const report = { ...current, date: new Date().toISOString(), rows };
  for (const [name, content] of [['matrix.md', markdown(report)], ['matrix.json', json(report)]]) {
    const temporary = join(dir, randomUUID() + '.tmp');
    save(temporary, content);
    renameSync(temporary, join(dir, name));
  }
  return summary(report);
}
