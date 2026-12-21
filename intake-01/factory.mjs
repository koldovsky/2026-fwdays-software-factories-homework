// Контролер фабрики INTAKE-01. Потрібен Node.js 24+.
//   node factory.mjs check [USD|na] [maker]        перевірити target/intake.mjs
//   node factory.mjs approve requirement --by ІМ'Я  людина погоджує вимогу й публічні кейси
//   node factory.mjs approve holdout --by ІМ'Я      людина погоджує приховані кейси
//   node factory.mjs release <report-id> --by ІМ'Я  людина дозволяє реліз конкретного SHA
//   node factory.mjs released                       чи дозволено поточний SHA (код 0/1)
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { digest, evaluate, sources } from './control/evaluate.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const TASK = 'INTAKE-01';
const TARGET = 'target/intake.mjs';
const args = process.argv.slice(2);
const [mode] = args;
const flag = name => { const i = args.indexOf(name); return i > 0 ? args[i + 1] : undefined; };
const usage = () => { throw new Error('node factory.mjs check [USD|na] [maker] | approve requirement|holdout --by NAME | release <report-id> --by NAME | released'); };
const stopped = () => existsSync('STOP');
const now = () => new Date().toISOString();
const log = entry => { mkdirSync('runs', { recursive: true }); appendFileSync('runs/log.jsonl', JSON.stringify({ at: now(), ...entry }) + '\n'); };
const allReports = () => !existsSync('runs/check') ? [] : readdirSync('runs/check').flatMap(series =>
  readdirSync(`runs/check/${series}`).filter(f => f.endsWith('.json')).map(f => ({ series, ...JSON.parse(readFileSync(`runs/check/${series}/${f}`)) })));

if (mode === 'approve') {
  const what = args[1], by = flag('--by');
  if (!['requirement', 'holdout'].includes(what) || !by) usage();
  const src = sources();
  mkdirSync('approvals', { recursive: true });
  const record = what === 'requirement'
    ? { task: TASK, contract: src.contract, publicCases: src.publicCases, approved_by: by, at: now() }
    : { task: TASK, holdout: src.holdout, count: src.cases.holdout.length, approved_by: by, at: now() };
  if (Object.values(record).some(v => v === null)) throw new Error('Немає файла для погодження');
  writeFileSync(`approvals/${what}.json`, JSON.stringify(record, null, 2) + '\n');
  log({ role: 'human', stage: `approve:${what}`, status: 'APPROVED', by, ...(record.contract ? { contract: record.contract } : { holdout: record.holdout }) });
  console.log(`approvals/${what}.json`, JSON.stringify(record));
} else if (mode === 'release') {
  const id = args[1], by = flag('--by');
  if (!id || !by) usage();
  const report = allReports().find(r => r.id === id);
  const sha = digest(readFileSync(TARGET)), src = sources();
  const problems = [
    !report && 'звіт не знайдено',
    report && report.verdict !== 'ACCEPTED' && `вердикт ${report.verdict}`,
    report && report.sha256 !== sha && 'SHA у target відрізняється від перевіреного',
    report && (report.contract !== src.contract || report.oracle !== src.oracle || report.checker !== src.checker) && 'вимога, кейси або checker змінилися після перевірки'
  ].filter(Boolean);
  log({ role: 'human', stage: 'release', status: problems.length ? 'DENIED' : 'RELEASED', by, report: id, sha256: sha });
  if (problems.length) { console.error('DENIED:', problems.join('; ')); process.exitCode = 1; }
  else {
    writeFileSync('approvals/release.json', JSON.stringify({ task: TASK, report: id, sha256: sha, contract: src.contract, oracle: src.oracle, checker: src.checker, released_by: by, at: now() }, null, 2) + '\n');
    console.log('RELEASED', sha);
  }
} else if (mode === 'released') {
  const rel = existsSync('approvals/release.json') ? JSON.parse(readFileSync('approvals/release.json')) : null;
  const sha = digest(readFileSync(TARGET));
  const ok = rel?.sha256 === sha;
  console.log(ok ? `RELEASED ${sha} by ${rel.released_by}` : `NOT_RELEASED ${sha}${rel ? ` (дозвіл є лише для ${rel.sha256.slice(0, 12)})` : ''}`);
  process.exitCode = ok ? 0 : 1;
} else if (mode === 'check') {
  const [, cost = 'na', maker = 'external'] = args;
  if (cost !== 'na' && !/^\d+(\.\d+)?$/.test(cost)) usage();
  const src = sources();
  const series = `runs/check/${(src.contract || 'none').slice(0, 12)}-${(src.oracle || 'none').slice(0, 12)}-${(src.checker || 'none').slice(0, 12)}`;
  mkdirSync(series, { recursive: true });
  const id = randomUUID();
  const bytes = readFileSync(TARGET);
  writeFileSync(`${series}/${id}.mjs`, bytes, { flag: 'wx' });
  log({ id, role: 'controller', stage: 'check', status: 'STARTED', maker });
  const started = now();
  const result = evaluate(resolve(series, `${id}.mjs`), src, { stopped });
  const report = { id, task: TASK, started, finished: now(), maker, role: 'controller', node: process.version,
    sha256: digest(bytes), contract: src.contract, publicCases: src.publicCases, oracle: src.oracle, checker: src.checker,
    usd: cost === 'na' ? null : Number(cost), ...result };
  writeFileSync(`${series}/${id}.json`, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  for (const g of result.gates) log({ id, role: 'controller', stage: g.name, status: g.passed === g.total ? 'PASS' : 'FAIL', passed: g.passed, total: g.total, ms: g.ms });
  log({ id, role: 'controller', stage: 'verdict', status: result.verdict, sha256: report.sha256, release: result.release });
  console.log(result.verdict, result.gates.map(g => `${g.name} ${g.passed ?? '?'}/${g.total}`).join(' · '), result.release,
    result.failures.length ? `\n  ${result.failures.join('\n  ')}` : '', result.reason && result.verdict !== 'ACCEPTED' ? `\n  причина: ${result.reason}` : '');
  console.log(`${series}/${id}.json`);
  dashboard(series);
  if (result.verdict !== 'ACCEPTED') process.exitCode = 1;
} else usage();

function dashboard(series) {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const reports = readdirSync(series).filter(n => n.endsWith('.json')).map(n => JSON.parse(readFileSync(`${series}/${n}`))).sort((a, b) => a.started.localeCompare(b.started));
  const accepted = new Set(reports.filter(r => r.verdict === 'ACCEPTED').map(r => r.sha256)).size;
  const total = reports.every(r => r.usd !== null) ? reports.reduce((s, r) => s + r.usd, 0) : null;
  const money = v => v === null ? 'н/д' : '$' + v.toFixed(4);
  const rel = existsSync('approvals/release.json') ? JSON.parse(readFileSync('approvals/release.json')) : null;
  const rows = reports.map(r => `<tr><td>${esc(r.started.slice(0, 19))} UTC<br>${esc(r.maker)}</td><td><a href="${r.id}.json">${r.sha256.slice(0, 12)}</a></td><td>${r.gates.map(g => `${g.name} ${g.passed ?? '?'}/${g.total} · ${g.ms} ms`).join('<br>')}</td><td class="${r.verdict}">${r.verdict}${r.failures.length ? `<br><small>${r.failures.map(esc).join('<br>')}</small>` : ''}</td><td>${money(r.usd)}</td><td>${rel?.sha256 === r.sha256 ? `RELEASED<br><small>${esc(rel.released_by)}</small>` : r.release}</td></tr>`).join('');
  writeFileSync(`${series}/index.html`, `<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>INTAKE-01 · Factory</title>
<style>body{background:#0a111a;color:#eef5ff;font:17px/1.5 system-ui;margin:5% auto;width:min(1180px,94%)}h1{font-size:clamp(26px,4vw,44px);letter-spacing:-.03em}a,.ACCEPTED{color:#50e5ab}.REJECTED{color:#ff8292}small,.NOT_EARNED{color:#ffca73}div{overflow:auto}table{width:100%;text-align:left;border-collapse:collapse}td,th{padding:14px 10px;border-bottom:1px solid #304050;vertical-align:top}th{color:#94b3ce}p{color:#aec5d7}</style>
<small>FWDAYS / INTAKE-01 / ПРИЙМАННЯ ЗАЯВОК БЕЗ ДУБЛІВ</small><h1>${accepted} унікальних прийнятих версій · ${reports.length} запусків</h1>
<p>Серія: ${series.split('/').pop().split('-').map((h, i) => ['контракт', 'кейси', 'checker'][i] + ' ' + h).join(' · ')} · Витрати на модель: ${money(total)} · На прийняту версію: ${money(accepted && total !== null ? total / accepted : null)} · Реліз лише за рішенням людини</p>
<div><table><tr><th>Запуск</th><th>SHA → звіт</th><th>Етапи</th><th>Вердикт</th><th>Модель</th><th>Реліз</th></tr>${rows}</table></div><p>Сума включає невдалі спроби; «н/д», якщо вартість хоча б однієї спроби невідома. Деталі прихованих кейсів не показуються. Час стосується лише перевірок.</p></html>`);
  console.log(resolve(series, 'index.html'));
}
