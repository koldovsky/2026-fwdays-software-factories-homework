const escape = value => String(value ?? '—').replace(/[&<>"]/g, char => `&#${char.charCodeAt(0)};`);
const money = amount => amount === null ? 'не визначено' : `$${amount.toFixed(4)}`;

export function render(reports, events) {
  const accepted = new Set(reports.filter(report => report.verdict === 'ACCEPTED').map(report => report.sha256)).size;
  const rejected = reports.filter(report => report.verdict === 'REJECTED').length;
  // Рахуємо кожен платний виклик із журналу, включно з невдалими спробами.
  const paid = events.filter(event => typeof event.usd === 'number');
  const unknown = events.filter(event => event.usd === null).length;
  const total = paid.reduce((sum, event) => sum + event.usd, 0);
  const released = events.filter(event => event.status === 'RELEASED').at(-1);
  const rows = reports.map(report => `<tr><td>${escape(report.at.slice(0, 19).replace('T', ' '))}</td><td>${escape(report.maker)}</td>
<td><a href="runs/${escape(report.id)}/report.json">${escape(report.sha256.slice(0, 12))}</a> · <a href="runs/${escape(report.id)}/change.patch">diff</a></td>
<td>${report.gates.map(gate => `${escape(gate.name)} ${gate.passed ?? '?'}/${gate.total}`).join('<br>')}</td>
<td class="${escape(report.verdict)}">${escape(report.verdict)}<br><small>${escape(report.reason)}</small></td><td>${money(report.usd)}</td></tr>`).join('\n');
  return `<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RAG-01 · Фабрика</title>
<style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui;max-width:1100px;margin:40px auto;padding:0 20px}h1{font-size:28px;margin-bottom:4px}
dl{display:flex;flex-wrap:wrap;gap:12px 36px}dt{opacity:.7;font-size:14px}dd{margin:0;font-size:22px;font-variant-numeric:tabular-nums}
.wrap{overflow-x:auto}table{border-collapse:collapse;width:100%}th,td{text-align:left;vertical-align:top;padding:10px 12px 10px 0;border-bottom:1px solid #8886}
small{font-weight:400;opacity:.8}.ACCEPTED,.REJECTED,.NEEDS_HUMAN,.NOT_EARNED,.GATES_PASSED{font-weight:600}.ACCEPTED{color:light-dark(#08703f,#5fe0a4)}.REJECTED{color:light-dark(#b3202c,#ff8f98)}</style>
<h1>RAG-01 · Чанкер тексту для RAG</h1><p>Реліз: ${released ? `дозволено, SHA ${escape(released.sha256.slice(0, 12))}, ${escape(released.by)}` : 'очікує рішення людини'}</p>
<dl><div><dt>Перевірено версій</dt><dd>${reports.length}</dd></div><div><dt>Відхилено</dt><dd>${rejected}</dd></div><div><dt>Унікальних прийнятих</dt><dd>${accepted}</dd></div>
<div><dt>Оцінка витрат на моделі</dt><dd>${money(total)}${unknown ? ` + ${unknown} невідомо` : ''}</dd></div><div><dt>На прийняту версію</dt><dd>${money(accepted ? total / accepted : null)}</dd></div></dl>
<div class="wrap"><table><tr><th>Час, UTC</th><th>Хто зробив</th><th>Версія</th><th>Перевірки</th><th>Вердикт</th><th>Модель</th></tr>
${rows}</table></div><p><small>Витрати — оцінка Claude Code за тарифами API, включно з невдалими спробами. Запуски йшли за підпискою. Час людини й Docker не враховано.</small></p></html>\n`;
}
