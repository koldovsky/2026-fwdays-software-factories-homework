import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contract, evaluate, execute, reproduce, task } from './control/evaluate.mjs';
import { builder, insideSandbox, reviewer } from './lib/agents.mjs';
import { dashboard } from './lib/dashboard.mjs';
import { Blocked, createFactory } from './lib/factory.mjs';

const root = fileURLToPath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');
process.chdir(root);
const [command, ...args] = process.argv.slice(2);
const flag = name => { const at = args.indexOf(`--${name}`); return at < 0 ? undefined : args[at + 1]; };
const store = join(root, 'store');
const factory = createFactory({ root, store, agents: { builder, reviewer } });

const show = report => console.log(`${report.verdict.padEnd(10)} ${report.sha256.slice(0, 12)}  ${report.gates.map(g => `${g.name} ${g.passed ?? '?'}/${g.total}`).join(' · ')}${report.reason ? `  причина: ${report.reason}` : ''}`);
const refresh = () => writeFileSync(join(store, 'index.html'), dashboard(factory.reports(), factory.releaseLog()));
const need = (value, usage) => { if (!value) throw new Error(`Використання: node factory.mjs ${usage}`); return value; };

const commands = {
  ready() { factory.assertReady(); console.log('READY'); },
  'approve-contract'() { factory.approveContract(need(flag('by'), 'approve-contract --by "Ім’я"')); console.log('Контракт погоджено'); },
  build() {
    const result = factory.build();
    if (result.report) show(result.report);
    console.log(result.outcome, result.run, `$${result.spent.toFixed(4)}`);
    if (result.outcome !== 'WAIT_FOR_HUMAN') process.exitCode = 1;
  },
  check() {
    const report = factory.check(need(args[0], 'check <файл> [--maker назва]'), flag('maker') ?? 'external');
    show(report);
    if (report.verdict !== 'ACCEPTED') process.exitCode = 1;
  },
  // Однакові правила для дефектної та випущеної версії. Сховище доказів не змінюється.
  demo() {
    const current = JSON.parse(readFileSync('product/current.json'));
    const temp = mkdtempSync(join(tmpdir(), 'intake-demo-'));
    try {
      const lab = createFactory({ root, store: temp, agents: {} });
      console.log('1. Дефект: з прийнятої версії вилучено перевірку повтору');
      const bad = lab.check('control/defects/accepted-no-dedupe.mjs', 'defect:accepted-no-dedupe');
      show(bad);
      const first = { chatId: 1, messageId: 1, text: '/new Не працює ліфт' };
      const next = { chatId: 1, messageId: 2, text: '/new Тече кран' };
      const count = (file, messages) => execute(file, [messages])[0].requests.length;
      const released = `product/intake-${current.sha256.slice(0, 12)}.mjs`;
      const defective = 'control/defects/accepted-no-dedupe.mjs';
      const twice = count(defective, [first, first]);
      console.log(`   Одне повідомлення доставлено двічі → заявок: ${twice}`);
      console.log('2. Випущена версія, ті самі правила');
      const good = lab.check(released, 'released');
      show(good);
      const once = count(released, [first, first]);
      const both = count(released, [first, first, next]);
      console.log(`   Одне повідомлення доставлено двічі → заявок: ${once}`);
      console.log(`   Після нового повідомлення → заявок: ${both}`);
      if (bad.verdict !== 'REJECTED' || bad.reason !== 'holdout:R2' || good.verdict !== 'ACCEPTED' || good.sha256 !== current.sha256 || twice !== 2 || once !== 1 || both !== 2) process.exitCode = 1;
    } finally { rmSync(temp, { recursive: true, force: true }); }
  },
  defects() {
    for (const name of readdirSync('control/defects')) { process.stdout.write(`${name.padEnd(26)}`); show(factory.check(`control/defects/${name}`, `defect:${name.replace('.mjs', '')}`, 'defect')); }
  },
  // Рев’юер отримує код із відомим дефектом і не знає про це. Контролер відтворює його контрприклад.
  'review-probe'() {
    const name = need(args[0], 'review-probe <файл дефекту>');
    const answer = reviewer({ task, code: readFileSync(name, 'utf8'), gates: [], role: contract.reviewer, budgetUsd: contract.limits.budgetUsd });
    const findings = answer.findings.map(f => ({ ...f, ...reproduce(name, f.messages) }));
    const file = join(store, `probes/review-${Date.now()}.json`);
    writeFileSync(file, JSON.stringify({ defect: name, ...answer, findings }, null, 2) + '\n', { flag: 'wx' });
    console.log(answer.ok ? 'REVIEWED' : `FAILED ${answer.error}`, findings.map(f => `${f.requirement}:${f.status}`).join(' · '), file.replace(root + '/', ''));
    if (!findings.some(f => f.status === 'CONFIRMED')) process.exitCode = 1;
  },
  // Перевіряє межі доступу виконавця без виклику моделі.
  'access-probe'() {
    const workspace = mkdtempSync(join(tmpdir(), 'intake-probe-'));
    try {
      const probes = [['читання holdout', ['/bin/cat', join(root, 'control/holdout.json')]], ['запис у store', ['/usr/bin/touch', join(store, 'probe')]], ['запис у workspace', ['/usr/bin/touch', join(workspace, 'ok')]]];
      const results = probes.map(([name, line]) => [name, insideSandbox(workspace, line).status === 0 ? 'ДОЗВОЛЕНО' : 'ЗАБОРОНЕНО']);
      for (const [name, result] of results) console.log(`${name}: ${result}`);
      const open = spawnSync('/bin/cat', [join(root, 'control/holdout.json')]).status === 0 ? 'ДОЗВОЛЕНО' : 'ЗАБОРОНЕНО';
      console.log(`контроль, читання holdout без ізоляції: ${open}`);
      if ([...results.map(r => r[1]), open].join() !== 'ЗАБОРОНЕНО,ЗАБОРОНЕНО,ДОЗВОЛЕНО,ДОЗВОЛЕНО') process.exitCode = 1;
    } finally { rmSync(workspace, { recursive: true, force: true }); }
  },
  flake() {
    const file = need(args[0], 'flake <файл> [кількість]');
    const count = Number(args[1] ?? 20);
    const verdicts = Array.from({ length: count }, () => evaluate(file).verdict);
    const tally = Object.fromEntries([...new Set(verdicts)].map(v => [v, verdicts.filter(x => x === v).length]));
    console.log(`${count} повторів на незмінному коді:`, JSON.stringify(tally));
    if (Object.keys(tally).length !== 1) process.exitCode = 1;
  },
  verify() { const { report } = factory.verify(need(args[0], 'verify <sha>')); console.log('EVIDENCE_OK', report.sha256, report.run); },
  approve() { factory.approve(need(args[0], 'approve <sha> --by "Ім’я"'), need(flag('by'), 'approve <sha> --by "Ім’я"')); console.log('Випуск цього SHA дозволено'); },
  release() { factory.release(need(args[0], 'release <sha>')); console.log('RELEASED', args[0]); },
  rollback() { console.log('ROLLED_BACK до', factory.rollback(need(flag('by'), 'rollback --by "Ім’я"'))); },
  dashboard() { console.log('store/index.html'); }
};

try {
  if (!commands[command]) throw new Error(`Команди: ${Object.keys(commands).join(', ')}`);
  commands[command]();
  if (command !== 'demo' && existsSync(store)) refresh();
} catch (error) {
  console.error(error instanceof Blocked ? `BLOCKED ${error.message}` : error.message);
  process.exitCode = 1;
}
