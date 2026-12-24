// One page for all runs, always at runs/index.html. The newest run is on top.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TASK, acceptances, reports, reviews, same, short, words } from './store.mjs';

const escape = text => String(text).replace(/[&<>"]/g, char => `&#${char.charCodeAt(0)};`);
const time = iso => new Date(iso).toLocaleString('uk-UA', { dateStyle: 'short', timeStyle: 'short' });
const link = path => escape(path.replace(/^runs\//, '').replace(/^accepted\//, '../accepted/'));
const gates = report => report.gates.map(gate => `${gate.name === 'public' ? 'відкриті' : 'приховані'} ${gate.passed ?? '?'}/${gate.total}`).join(' · ') || 'перевірка не відбулася';
const money = usd => usd === null ? 'н/д' : `$${usd.toFixed(2)}`;

export function writePage() {
  const all = [...reports('check').map(report => ({ ...report, mode: 'check' })), ...reports('demo').map(report => ({ ...report, mode: 'demo' }))];
  const reviewed = reviews();
  const accepted = acceptances();
  const reviewOf = report => reviewed.find(item => same(item, report)) ?? accepted.find(item => same(item, report))?.review;
  const decision = report => {
    if (report.mode === 'demo') return 'демо';
    const record = accepted.find(item => same(item, report));
    if (record) return `<a href="${link(record.file)}">прийнято</a><br>${escape(record.by)}, ${time(record.accepted)}`;
    return report.verdict === 'ACCEPTED' ? 'чекає людину' : '—';
  };
  const reviewLine = review => review ? (review.verdict === 'defect found' ? 'знайшов дефект' : 'дефектів немає') : '—';

  // A series is one version of the requirement and the examples: only its runs can be compared.
  const series = new Map();
  for (const report of all.sort((left, right) => right.started.localeCompare(left.started))) {
    const key = `${report.contract}-${report.oracle}`;
    series.set(key, [...(series.get(key) ?? []), report]);
  }
  const reasons = report => {
    const failures = report.gates.flatMap(gate => gate.failures ?? []);
    return failures.length ? `<details><summary>причини: ${failures.length}</summary><ul>${failures.map(({ title, expected, actual }) =>
      `<li><b>${escape(title)}</b><br>очікували ${escape(words(expected))}<br>отримали ${escape(words(actual))}</li>`).join('')}</ul></details>` : '';
  };
  // The cost of an accepted change includes failed attempts. Unknown cost stays unknown.
  const cost = items => {
    const paid = items.filter(report => report.mode === 'check');
    const total = paid.length && paid.every(report => report.usd !== null) ? paid.reduce((sum, report) => sum + report.usd, 0) : null;
    const count = new Set(paid.filter(report => report.verdict === 'ACCEPTED').map(report => report.sha256)).size;
    return `<p>Витрати на модель з невдалими спробами: ${money(total)} · на одну версію, що пройшла перевірку: ${money(total !== null && count ? total / count : null)}</p>`;
  };
  const table = items => `<div><table><tr><th>Коли</th><th>Код (SHA)</th><th>Перевірки</th><th>Вердикт</th><th>Reviewer</th><th>Рішення</th><th>Модель</th></tr>${items.map(report =>
    `<tr><td>${time(report.started)}<br><small>${escape(report.maker)}</small></td><td><a href="${link(report.file)}">${short(report.sha256)}</a></td><td>${gates(report)}</td><td class="${report.verdict}">${report.verdict}${reasons(report)}</td><td>${reviewLine(reviewOf(report))}</td><td>${decision(report)}</td><td>${money(report.usd)}</td></tr>`).join('')}</table></div>${cost(items)}`;
  const sections = [...series.values()].map((items, index) => `<details${index ? '' : ' open'}><summary>${index ? '' : 'Поточна серія · '}${escape(items[0].task)} · вимога ${short(items[0].contract)} · приклади ${short(items[0].oracle)} · запусків ${items.length}</summary>${table(items)}</details>`).join('');

  const last = all.find(report => report.mode === 'check');
  const lastReview = last && reviewOf(last);
  const top = last ? `<h1><span class="${last.verdict}">${last.verdict}</span> · ${gates(last)}</h1>
<p>Останній запуск: ${time(last.started)} · код <a href="${link(last.file)}">${short(last.sha256)}</a> · reviewer: ${reviewLine(lastReview)} · рішення: ${decision(last).replace('<br>', ' ')}</p>
${lastReview ? `<details><summary>Висновок reviewer</summary><pre>${escape(lastReview.text)}</pre></details>` : ''}` : '<h1>Запусків ще не було</h1>';

  mkdirSync('runs', { recursive: true });
  writeFileSync('runs/index.html', `<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escape(TASK)} · Factory</title>
<style>body{background:#0a111a;color:#eef5ff;font:17px/1.5 system-ui;margin:4% auto;width:min(1180px,92%)}h1{font-size:clamp(24px,3.4vw,40px);letter-spacing:-.02em}a,.ACCEPTED{color:#50e5ab}.REJECTED{color:#ff8292}.NOT_EARNED{color:#ffca73}small,p{color:#aec5d7}div{overflow:auto}table{width:100%;text-align:left;border-collapse:collapse}td,th{padding:12px 10px;border-bottom:1px solid #304050;white-space:nowrap;vertical-align:top}th{color:#94b3ce}details{margin:20px 0}summary{cursor:pointer;color:#94b3ce}li{white-space:normal;min-width:420px;margin:8px 0}pre{white-space:pre-wrap;background:#111c29;padding:16px;font-size:15px}</style>
<small>FWDAYS / ${escape(TASK)}</small>${top}${sections}
<p>Порівнювати можна запуски лише всередині однієї серії: у них однакові вимога та приклади. Вердикт ставить перевірка, рішення ухвалює людина.</p></html>`);
  return resolve('runs/index.html');
}
