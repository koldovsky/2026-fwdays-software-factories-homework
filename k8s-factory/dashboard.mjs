// Таблиця запусків. Невідому ціну показуємо як «н/д», а не як нуль.
const money = value => value === null ? 'н/д' : `$${value.toFixed(4)}`;
const sum = values => values.some(value => value === null || value === undefined) ? null : values.reduce((total, value) => total + value, 0);
const escape = value => String(value ?? '—').replace(/[&<>"]/g, char => `&#${char.charCodeAt(0)};`);

function metrics(factory) {
  const reports = factory.reports(), controls = factory.controls();
  const accepted = new Set(reports.filter(item => item.verdict === 'ACCEPTED').map(item => item.sha256)).size;
  const total = sum([...reports.flatMap(item => [item.usd.builder, item.usd.reviewer]), ...controls.map(item => item.review.usd)]);
  return { reports, controls, accepted, total, each: accepted && total !== null ? money(total / accepted) : 'не визначено', refused: reports.filter(item => item.verdict !== 'ACCEPTED').length };
}
export function totals(factory) {
  const { reports, controls, accepted, total, each, refused } = metrics(factory);
  return `Запусків: ${reports.length} · прийнято версій: ${accepted} · не прийнято запусків: ${refused} · випущено: ${factory.releases().length}
Модель з урахуванням відмов і контролю рев’юера (${controls.length}): ${money(total)} · на одну прийняту версію: ${each}`;
}
export function page(factory) {
  const rows = metrics(factory).reports.map(item => `<tr><td>${item.started.slice(0, 19)}<br>${escape(item.maker)}</td><td><a href="${item.path.slice(5)}">${item.sha256.slice(0, 12)}</a></td><td>${item.gates.map(gate => `${gate.name} ${gate.passed}/${gate.total} · ${gate.ms} мс`).join('<br>') || '—'}<br>рев’ю ${escape(item.review?.status)}</td><td class="${item.verdict}">${item.verdict}<br><small>${escape(item.reason)}</small></td><td>${money(sum([item.usd.builder, item.usd.reviewer]))}</td></tr>`).join('\n');
  return `<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>K8S-01 · Фабрика</title>
<style>body{font:16px/1.5 system-ui;margin:4% auto;width:min(1080px,92%);color:#1c2430;background:#fbfbf9}table{width:100%;border-collapse:collapse}td,th{text-align:left;vertical-align:top;padding:12px 8px;border-bottom:1px solid #d8d8d0}.ACCEPTED{color:#12693c}.REJECTED{color:#a32020}.NOT_EARNED,.NEEDS_HUMAN{color:#8a5a00}small{color:#5a6472}</style>
<h1>K8S-01 · запуски фабрики</h1><p>${escape(totals(factory)).replace('\n', '<br>')}</p>
<table><tr><th>Запуск (UTC)</th><th>SHA → звіт</th><th>Шари</th><th>Вердикт</th><th>Модель</th></tr>
${rows}
</table></html>
`;
}
