import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { digest, evaluateCandidate, loadCases } from './control/evaluate.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));

const [mode, argCost, argMaker] = process.argv.slice(2);
if (!['lock', 'check'].includes(mode)) {
  console.error('Usage: node factory.mjs lock | node factory.mjs check [USD|na] [maker]');
  process.exit(2);
}

const LOCK_PATH = 'control/lock.json';

if (mode === 'lock') {
  const lock = {
    task: 'WH-01',
    lockedAt: new Date().toISOString(),
    contract: digest(readFileSync('specs/WH-01.md')),
    publicTests: digest(readFileSync('src/intake.test.mjs')),
    oracle: digest(readFileSync('control/cases.json')),
  };
  writeFileSync(LOCK_PATH, JSON.stringify(lock, null, 2) + '\n');
  console.log('LOCKED', LOCK_PATH);
  console.log(JSON.stringify(lock, null, 2));
  process.exit(0);
}

if (!existsSync(LOCK_PATH)) {
  console.error('Missing control/lock.json. Run: node factory.mjs lock');
  process.exit(2);
}

let usd = null;
if (argCost !== undefined && argCost !== 'na') {
  if (!/^\d+(\.\d+)?$/.test(argCost) || !Number.isFinite(Number(argCost))) {
    throw new Error('Cost must be a non-negative number or "na"');
  }
  usd = Number(argCost);
}

const maker = argMaker ?? 'agent:external';
const lock = JSON.parse(readFileSync(LOCK_PATH, 'utf8'));
const cases = loadCases();
const stopped = () => existsSync('STOP');

const seriesDir = `runs/${lock.contract.slice(0, 12)}-${lock.oracle.slice(0, 12)}`;
mkdirSync(seriesDir, { recursive: true });

const id = randomUUID();
const sourcePath = resolve('src/intake.mjs');
const bytes = readFileSync(sourcePath);
const snapshotPath = resolve(seriesDir, `${id}.mjs`);
writeFileSync(snapshotPath, bytes, { flag: 'wx' });

const result = evaluateCandidate({
  candidatePath: snapshotPath,
  lock,
  cases,
  stopped,
});

const report = {
  id,
  started: new Date().toISOString(),
  task: lock.task,
  maker,
  contract: lock.contract,
  publicTests: lock.publicTests,
  oracle: lock.oracle,
  sha256: digest(bytes),
  usd,
  ...result,
};

writeFileSync(`${seriesDir}/${id}.json`, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });

const summary = report.gates
  .map(g => `${g.name} ${g.passed}/${g.total}${g.reason ? ` (${g.reason})` : ''}`)
  .join(' · ');
console.log(`${report.verdict} | ${summary} | sha=${report.sha256.slice(0, 12)} | release=${report.release}`);

if (report.verdict !== 'ACCEPTED') {
  const holdoutGate = report.gates.find(g => g.name === 'holdout');
  if (holdoutGate?.failedCategories?.length) {
    console.log(`Failed categories (no holdout values exposed): ${holdoutGate.failedCategories.join(', ')}`);
  }
  process.exitCode = 1;
}

// Rebuild HTML dashboard from all runs in this series
const reports = readdirSync(seriesDir)
  .filter(name => name.endsWith('.json'))
  .map(name => JSON.parse(readFileSync(`${seriesDir}/${name}`, 'utf8')))
  .sort((a, b) => a.started.localeCompare(b.started));

const uniqueAccepted = new Set(
  reports.filter(r => r.verdict === 'ACCEPTED').map(r => r.sha256),
).size;

const allHaveCost = reports.every(r => r.usd !== null);
const totalUsd = allHaveCost ? reports.reduce((sum, r) => sum + r.usd, 0) : null;
const costPerAccepted = uniqueAccepted > 0 && totalUsd !== null ? totalUsd / uniqueAccepted : null;
const fmtMoney = v => (v === null ? 'н/д' : `$${v.toFixed(4)}`);

const rows = reports
  .map(r => {
    const gateText = r.gates
      .map(g => `${g.name}: ${g.passed}/${g.total} (${g.ms}ms)${g.reason ? ` — ${g.reason}` : ''}`)
      .join('<br>');
    return `<tr>
      <td>${r.started.slice(0, 19)} UTC<br><small>${r.maker}</small></td>
      <td><a href="${r.id}.json">${r.sha256.slice(0, 12)}</a></td>
      <td>${gateText}</td>
      <td class="${r.verdict}">${r.verdict}</td>
      <td>${r.release}</td>
      <td>${fmtMoney(r.usd)}</td>
    </tr>`;
  })
  .join('\n');

const html = `<!doctype html>
<html lang="uk">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>WH-01 · Webhook Intake Factory</title>
<style>
  body{background:#0b1220;color:#eef5ff;font:15px/1.5 system-ui;margin:4% auto;width:min(1120px,92%)}
  h1{font-size:clamp(24px,3.6vw,40px);margin:.2em 0}
  .meta{color:#94b3ce;margin-bottom:1.5em}
  a,.ACCEPTED{color:#50e5ab;font-weight:600}
  .REJECTED{color:#ff7b8b;font-weight:600}
  .NOT_EARNED{color:#ffca73;font-weight:600}
  .wrap{overflow-x:auto}
  table{width:100%;border-collapse:collapse;text-align:left}
  th,td{padding:12px 10px;border-bottom:1px solid #26354d;vertical-align:top}
  th{color:#94b3ce;font-weight:600}
  small{color:#94b3ce}
</style>
<small>FWDAYS / WH-01 / WEBHOOK INTAKE FACTORY</small>
<h1>${uniqueAccepted} унікальних прийнятих версій · ${reports.length} запусків</h1>
<p class="meta">
  Контракт: <code>${lock.contract.slice(0, 12)}</code> ·
  Holdout oracle: <code>${lock.oracle.slice(0, 12)}</code> ·
  Витрати: ${fmtMoney(totalUsd)} ·
  На прийняту зміну: ${fmtMoney(costPerAccepted)} ·
  Реліз: лише після рішення людини
</p>
<div class="wrap">
  <table>
    <tr><th>Запуск</th><th>SHA → звіт</th><th>Ворота (gates)</th><th>Вердикт</th><th>Реліз</th><th>Модель</th></tr>
    ${rows}
  </table>
</div>
<p class="meta">Сума включає всі спроби (включно з відхиленими). Повтор того самого SHA не збільшує лічильник прийнятих змін.</p>
</html>
`;

const dashboardPath = resolve(seriesDir, 'index.html');
writeFileSync(dashboardPath, html);
console.log(`Dashboard: ${dashboardPath}`);
