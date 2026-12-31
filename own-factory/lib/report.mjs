// What a human reads: the price of an accepted task and one page per series.

// Every attempt is paid for, a repeated acceptance is not a new result, and an unknown cost makes the sum unknown.
export function cost(reports) {
  const accepted = new Set(reports.filter(report => report.verdict === 'ACCEPTED').map(report => report.task)).size;
  const known = reports.every(report => Number.isInteger(report.costCents));
  const total = known ? reports.reduce((sum, report) => sum + report.costCents, 0) : null;
  return { total, accepted, perAccepted: known && accepted ? Math.ceil(total / accepted) : null };
}

const VERDICTS = ['ACCEPTED', 'REJECTED', 'NOT_EARNED', 'BLOCKED'];
const sum = numbers => numbers.every(Number.isInteger) ? numbers.reduce((total, number) => total + number, 0) : null;

export const summary = (reports, { released = 0, rolledBack = 0 } = {}) => ({
  runs: reports.length,
  ...Object.fromEntries(VERDICTS.map(name => [name, reports.filter(report => report.verdict === name).length])),
  ...cost(reports),
  checkMs: sum(reports.flatMap(report => report.gates.map(gate => gate.ms))),
  released, rolledBack,
});

// The same numbers from the event logs, without the reports.
export function recount(events) {
  const verdicts = events.filter(event => event.stage === 'verdict');
  const finished = new Set(verdicts.map(event => event.run));
  const unfinished = new Set(events.map(event => event.run).filter(run => !finished.has(run))).size;
  const complete = events.filter(event => finished.has(event.run));
  const total = unfinished ? null : sum(complete.filter(event => ['maker', 'gate:review'].includes(event.stage)).map(event => event.cents));
  const accepted = new Set(verdicts.filter(event => event.status === 'ACCEPTED').map(event => event.task)).size;
  return {
    runs: verdicts.length + unfinished,
    ...Object.fromEntries(VERDICTS.map(name => [name, verdicts.filter(event => event.status === name).length + (name === 'NOT_EARNED' ? unfinished : 0)])),
    total, accepted, perAccepted: total !== null && accepted ? Math.ceil(total / accepted) : null,
    checkMs: sum(complete.filter(event => event.stage.startsWith('gate:')).map(event => event.ms)),
    released: events.filter(event => event.stage === 'release').length,
    rolledBack: events.filter(event => event.stage === 'rollback').length,
  };
}

const text = value => String(value).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
const money = cents => cents === null ? 'н/д' : `$${(cents / 100).toFixed(2)}`;
const STYLE = `body{background:#0d131b;color:#e9f0f8;font:16px/1.5 system-ui;margin:4vh auto;width:min(1180px,94%)}
h1{font-size:clamp(24px,3.4vw,40px);margin:.3em 0}p,th,small{color:#9fb6ca}a{color:#7cc7ff}div{overflow:auto}
table{width:100%;border-collapse:collapse;text-align:left}th,td{padding:12px 10px;border-bottom:1px solid #2a3a4a;vertical-align:top}
.ACCEPTED{color:#55e0a8}.REJECTED{color:#ff8a98}.NOT_EARNED,.BLOCKED{color:#ffcb77}code{font-size:.92em}`;

export function dashboard(series, reports, releases) {
  const { total, accepted, perAccepted, runs, REJECTED, NOT_EARNED, BLOCKED, checkMs, released, rolledBack } = summary(reports, releases);
  const gate = ({ name, passed, total: all, failed, ms }) =>
    `${text(name)} ${passed ?? '?'}/${all}${failed.length ? ` · не пройшли: ${text(failed.join(', '))}` : ''} · ${ms} мс`;
  const rows = reports.map(report => `<tr>
<td>${text(report.started.slice(0, 19).replace('T', ' '))} UTC<br>${text(report.maker)}</td>
<td><a href="${text(report.id)}/report.json"><code>${report.candidate ? text(report.candidate.slice(0, 12)) : 'без кандидата'}</code></a>${report.candidate
    ? `<br><a href="${text(report.id)}/manifest.json">маніфест</a> · <a href="${text(report.id)}/snapshot/guard.mjs">код</a>` : ''}</td>
<td>${text(report.oracle)}</td>
<td>${report.gates.map(gate).join('<br>') || '—'}</td>
<td class="${text(report.verdict)}">${text(report.verdict)}<br><small>${text(report.reason)}</small></td>
<td>${money(report.costCents)}</td></tr>`).join('\n');
  return `<!doctype html>
<html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${text(series)} · own-factory</title><style>${STYLE}</style>
<small>own-factory · серія ${text(series)}</small>
<h1>Прийнятих задач: ${accepted} · запусків: ${runs}</h1>
<p>Відхилено: ${REJECTED} · без рішення: ${NOT_EARNED} · заблоковано: ${BLOCKED} · час перевірок: ${checkMs} мс · дозволів на випуск: ${released} · відкатів: ${rolledBack}</p>
<p>Витрати на модель: ${money(total)} · на одну прийняту задачу: ${money(perAccepted)} · випуск завжди чекає на рішення людини</p>
<div><table><tr><th>Запуск</th><th>Кандидат → звіт</th><th>Оракул</th><th>Перевірки</th><th>Вердикт</th><th>Модель</th></tr>
${rows}</table></div>
<p>published — приклади, які бачать усі. private — ті самі приклади й закритий набір, якого немає в репозиторії. Сума містить і відхилені спроби. н/д — вартість невідома.</p></html>
`;
}
