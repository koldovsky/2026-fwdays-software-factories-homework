import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cases, digest, evaluate, uncovered } from './control/evaluate.mjs';
import { attempt, LIMITS } from './control/agent.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const [mode, argument] = process.argv.slice(2);
const usage = 'node factory.mjs approve "Ім’я" | demo | run [модель] | check [USD]';
if (!['approve', 'demo', 'run', 'check'].includes(mode) || (mode === 'approve' && !argument?.trim()) ||
  (mode === 'run' && argument !== undefined && !/^[a-z][\w.-]*$/.test(argument)) ||
  (mode === 'check' && argument !== undefined && !/^\d+(\.\d+)?$/.test(argument))) {
  throw new Error(usage);
}
const stopped = () => existsSync('STOP');
const card = readFileSync('task-card-booking.md', 'utf8');
// Версії всього, що погоджує людина: картка, контракт агента, приклади і сам перевіряльник.
const versions = {
  card: digest(card),
  contract: digest(readFileSync('target/task.md')),
  oracle: digest(readFileSync('control/cases.json')),
  checker: digest(readFileSync('control/evaluate.mjs'))
};

if (mode === 'approve') {
  writeFileSync('approval.json', JSON.stringify({ task: 'R-01', approvedBy: argument.trim(), approvedAt: new Date().toISOString(), ...versions }, null, 2) + '\n');
  console.log(`Погоджено: ${argument.trim()} · картка ${versions.card.slice(0, 12)} · еталон ${versions.oracle.slice(0, 12)}`);
  process.exit(0);
}

const folder = `runs/${mode}`;
const series = `${folder}/${versions.contract.slice(0, 12)}-${versions.oracle.slice(0, 12)}`;
mkdirSync(series, { recursive: true });
const run = randomUUID();
const event = (role, stage, status) =>
  appendFileSync(`${series}/events.jsonl`, JSON.stringify({ time: new Date().toISOString(), run, role, stage, status }) + '\n');

function admission() {
  if (stopped()) return 'є файл STOP';
  if (!existsSync('approval.json')) return `немає погодження. ${usage}`;
  const approval = JSON.parse(readFileSync('approval.json', 'utf8'));
  const stale = Object.keys(versions).filter(name => approval[name] !== versions[name]);
  if (stale.length) return `після погодження змінено: ${stale.join(', ')}`;
  const missing = uncovered(card, cases);
  return missing.length ? `критерії без перевірки: ${missing.join(', ')}` : null;
}

function judge(bytes, maker, usd, extra = {}) {
  const id = randomUUID();
  const candidate = resolve(series, `${id}.mjs`);
  writeFileSync(candidate, bytes, { flag: 'wx' });
  const result = extra.outside?.length ? { verdict: 'NOT_EARNED', gates: [], release: 'WAIT_FOR_HUMAN' } : evaluate(candidate, cases, stopped);
  const report = { id, run, started: new Date().toISOString(), maker, task: 'R-01', ...versions,
    sha256: digest(bytes), usd, ...extra, ...result };
  writeFileSync(`${series}/${id}.json`, JSON.stringify(report, null, 2), { flag: 'wx' });
  event('checker', 'verdict', `${report.verdict} ${report.sha256.slice(0, 12)}`);
  console.log(report.verdict, summary(report), `sha ${report.sha256.slice(0, 12)}`, report.release);
  return { ...report, candidate };
}
const summary = report => report.gates.map(gate => `${gate.name} ${gate.passed ?? '?'}/${gate.total}`).join(' · ') || '—';

function build() {
  let previous;
  let feedback;
  for (let number = 1; number <= LIMITS.attempts; number++) {
    if (stopped()) return 'STOPPED';
    event('agent', 'attempt', `started ${number}/${LIMITS.attempts}`);
    console.log(`Спроба ${number}/${LIMITS.attempts}: агент працює в одноразовій копії target/`);
    const { ok, bytes, usd, maker, changed, outside, denied, error } = attempt('target', previous, feedback, argument);
    event('agent', 'attempt', ok ? 'finished' : `failed ${error ?? ''}`.trim());
    // Збій середовища — не відмова за правилом і не привід витрачати другу спробу.
    if (!ok || !bytes) {
      console.log(`Агент не завершив роботу: ${error ?? 'немає book.mjs'}`);
      return 'NOT_EARNED';
    }
    const report = judge(bytes, maker, usd, { attempt: number, changed, outside, denied });
    if (report.verdict === 'ACCEPTED') {
      writeFileSync('target/book.mjs', bytes);
      console.log('Прийнятого кандидата записано в target/book.mjs. Реліз вирішує людина.');
      return 'ACCEPTED';
    }
    previous = outside.length ? undefined : report.candidate;
    feedback = outside.length ? 'змінено файли поза межами задачі' : `${report.verdict}, ${summary(report)}`;
  }
  return 'NEEDS_HUMAN';
}

const refusal = admission();
event('controller', 'admission', refusal ? `NOT_EARNED ${refusal}` : 'passed');
if (refusal) {
  console.log('NOT_EARNED', refusal);
  process.exitCode = 1;
} else if (mode === 'demo') {
  const bad = judge(readFileSync('control/broken.mjs'), 'scripted:duplicate', 0);
  const good = judge(readFileSync('control/fixed.mjs'), 'scripted:fixed', 0);
  if (bad.verdict !== 'REJECTED' || good.verdict !== 'ACCEPTED') process.exitCode = 1;
} else if (mode === 'run') {
  const outcome = build();
  event('controller', 'outcome', outcome);
  console.log('Підсумок:', outcome);
  if (outcome !== 'ACCEPTED') process.exitCode = 1;
} else if (judge(readFileSync('target/book.mjs'), 'external', argument === undefined ? null : Number(argument)).verdict !== 'ACCEPTED') {
  process.exitCode = 1;
}

const reports = readdirSync(series).filter(name => name.endsWith('.json')).map(name => JSON.parse(readFileSync(`${series}/${name}`))).sort((left, right) => left.started.localeCompare(right.started));
const accepted = new Set(reports.filter(report => report.verdict === 'ACCEPTED').map(report => report.sha256)).size;
const total = reports.every(report => report.usd !== null) ? reports.reduce((sum, report) => sum + report.usd, 0) : null;
const money = amount => amount === null ? 'н/д' : '$' + amount.toFixed(4);
const escape = text => String(text).replace(/[&<>"]/g, char => `&#${char.charCodeAt(0)};`);
const rows = reports.map(report => `<tr><td>${report.started.slice(0,19)} UTC<br>${escape(report.maker)}</td><td><a href="${report.id}.json">${report.sha256.slice(0,12)}</a></td><td>${report.gates.map(gate => `${gate.name} ${gate.passed ?? '?'}/${gate.total} · ${gate.ms} ms`).join('<br>') || '—'}</td><td class="${report.verdict}">${report.verdict}</td><td>${money(report.usd)}</td></tr>`).join('');
const label = { demo: 'СЦЕНАРНИЙ ЗАПУСК', run: 'ЗАПУСК АГЕНТА', check: 'ПЕРЕВІРКА TARGET' }[mode];
writeFileSync(`${series}/index.html`, `<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>R-01 · Factory</title>
<style>body{background:#0a111a;color:#eef5ff;font:17px/1.5 system-ui;margin:5% auto;width:min(1080px,92%)}h1{font-size:clamp(26px,4vw,48px);letter-spacing:-.04em}a,.ACCEPTED{color:#50e5ab}.REJECTED{color:#ff8292}small,.NOT_EARNED{color:#ffca73}div{overflow:auto}table{width:100%;text-align:left;border-collapse:collapse}td,th{padding:15px 10px;border-bottom:1px solid #304050;white-space:nowrap}th{color:#94b3ce}p{color:#aec5d7}</style>
<small>R-01 / БРОНЮВАННЯ БЕЗ ДУБЛІВ / ${label}</small><h1>Прийнятих версій: ${accepted} · Перевірок: ${reports.length}</h1>
<p>Витрати на модель: ${money(total)} · На прийняту версію: ${money(accepted && total !== null ? total / accepted : null)} · Реліз очікує рішення людини</p>
<div><table><tr><th>Запуск</th><th>SHA → звіт</th><th>Перевірки</th><th>Вердикт</th><th>Модель</th></tr>${rows}</table></div><p>Сума включає невдалі спроби. Повтор того самого коду не збільшує кількість прийнятих версій. Час стосується лише перевірок.</p></html>`);
console.log(resolve(series, 'index.html'));
