import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { approvalMatches, contractHashes, digest, evaluate } from './control/evaluate.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const [mode, arg] = process.argv.slice(2);
if (!['demo', 'check', 'approve', 'release'].includes(mode)) {
  throw new Error('node factory.mjs demo | check [USD] | approve | release <sha256>');
}

const stopped = () => existsSync('STOP') || existsSync('../STOP');
const approvalPath = 'approval.json';

if (mode === 'approve') {
  const approval = { task: 'COUPON-01', version: 'v1', approvedBy: 'human', hashes: contractHashes() };
  writeFileSync(approvalPath, JSON.stringify(approval, null, 2));
  console.log('APPROVED', approval.hashes.task.slice(0, 12));
  process.exit(0);
}

const approval = existsSync(approvalPath) ? JSON.parse(readFileSync(approvalPath, 'utf8')) : null;
if (mode !== 'release' && !approvalMatches(approval)) {
  console.error('NOT_EARNED contract is not approved');
  process.exit(1);
}

if (mode === 'release') {
  const sha = arg ?? '';
  if (!/^[a-f0-9]{64}$/.test(sha)) throw new Error('node factory.mjs release <sha256>');
  const reports = existsSync('runs')
    ? readdirSync('runs', { recursive: true }).filter(name => String(name).endsWith('.json')).map(name => {
      try { return JSON.parse(readFileSync(`runs/${name}`, 'utf8')); } catch { return null; }
    }).filter(Boolean)
    : [];
  const accepted = reports.find(report => report.verdict === 'ACCEPTED' && report.sha256 === sha);
  if (!accepted) {
    console.log('RELEASE_REFUSED', sha.slice(0, 12));
    process.exit(1);
  }
  writeFileSync('release.json', JSON.stringify({ sha256: sha, release: 'WAIT_FOR_HUMAN', note: 'human must confirm this SHA' }, null, 2));
  console.log('WAIT_FOR_HUMAN', sha.slice(0, 12));
  process.exit(0);
}

const cost = arg;
if (cost !== undefined && (!/^\d+(\.\d+)?$/.test(cost) || !Number.isFinite(Number(cost)))) {
  throw new Error('node factory.mjs check [USD]');
}

const folder = `runs/${mode}`;
const hashes = contractHashes();
const series = `${folder}/${hashes.task.slice(0, 12)}-${hashes.holdout.slice(0, 12)}`;
mkdirSync(series, { recursive: true });

function run(source, maker, usd) {
  const id = randomUUID();
  const bytes = readFileSync(source);
  const candidate = resolve(series, `${id}.mjs`);
  writeFileSync(candidate, bytes, { flag: 'wx' });
  const report = {
    id, started: new Date().toISOString(), maker, task: 'COUPON-01',
    contract: hashes.task, oracle: hashes.holdout, sha256: digest(bytes), usd,
    ...evaluate(candidate, { stopped, approval, source: bytes.toString('utf8') }),
  };
  writeFileSync(`${series}/${id}.json`, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(report.verdict, report.gates.map(gate => `${gate.name} ${gate.passed ?? '?'}/${gate.total}`).join(' · '), report.release);
  return report.verdict;
}

if (mode === 'demo') {
  const bad = run('control/broken.mjs', 'scripted:repeat-discount', 0);
  const good = stopped() ? null : run('control/fixed.mjs', 'scripted:once', 0);
  if (bad !== 'REJECTED' || good !== 'ACCEPTED') process.exitCode = 1;
} else if (run('target/coupon.mjs', 'external', cost === undefined ? null : Number(cost)) !== 'ACCEPTED') {
  process.exitCode = 1;
}

const reports = readdirSync(series).filter(name => name.endsWith('.json')).map(name => JSON.parse(readFileSync(`${series}/${name}`))).sort((left, right) => left.started.localeCompare(right.started));
const accepted = new Set(reports.filter(report => report.verdict === 'ACCEPTED').map(report => report.sha256)).size;
const total = reports.every(report => report.usd !== null) ? reports.reduce((sum, report) => sum + report.usd, 0) : null;
const money = amount => amount === null ? 'н/д' : '$' + amount.toFixed(4);
const rows = reports.map(report => `<tr><td>${report.started.slice(0, 19)} UTC<br>${report.maker}</td><td><a href="${report.id}.json">${report.sha256.slice(0, 12)}</a></td><td>${report.gates.map(gate => `${gate.name} ${gate.passed ?? '?'}/${gate.total} · ${gate.ms} ms`).join('<br>') || '—'}</td><td class="${report.verdict}">${report.verdict}</td><td>${money(report.usd)}</td></tr>`).join('');
writeFileSync(`${series}/index.html`, `<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>COUPON-01 · Factory</title>
<style>body{background:#0a111a;color:#eef5ff;font:17px/1.5 system-ui;margin:5% auto;width:min(1080px,92%)}h1{font-size:clamp(26px,4vw,48px);letter-spacing:-.04em}a,.ACCEPTED{color:#50e5ab}.REJECTED{color:#ff8292}small,.NOT_EARNED{color:#ffca73}div{overflow:auto}table{width:100%;text-align:left;border-collapse:collapse}td,th{padding:15px 10px;border-bottom:1px solid #304050;white-space:nowrap}th{color:#94b3ce}p{color:#aec5d7}</style>
<small>FWDAYS / COUPON-01 / ${mode === 'demo' ? 'СЦЕНАРНИЙ ЗАПУСК' : 'ЗОВНІШНІЙ ВИКОНАВЕЦЬ'}</small><h1>${accepted} унікальних прийнятих версій · ${reports.length} запусків</h1>
<p>Витрати на модель: ${money(total)} · На прийняту версію: ${money(accepted && total !== null ? total / accepted : null)} · Реліз очікує рішення людини</p>
<div><table><tr><th>Запуск</th><th>SHA → звіт</th><th>Перевірки</th><th>Вердикт</th><th>Модель</th></tr>${rows}</table></div><p>Сума включає невдалі спроби. Повтор того самого коду не збільшує кількість прийнятих версій. Час стосується лише перевірок. Holdout на панель не потрапляє.</p></html>`);
console.log(resolve(series, 'index.html'));
