const html = value => String(value ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const money = value => value === null ? 'н/д' : `$${value.toFixed(4)}`;

export function summary(reports, releases) {
  const builds = reports.filter(r => r.kind === 'build');
  const costs = builds.flatMap(r => [r.build?.usd ?? null, ...(r.review ? [r.review.usd ?? null] : [])]);
  const total = costs.includes(null) ? null : costs.reduce((sum, usd) => sum + usd, 0);
  const accepted = new Set(builds.filter(r => r.verdict === 'ACCEPTED').map(r => r.sha256)).size;
  const firstTry = builds.filter(r => r.attempt === 1 && r.verdict === 'ACCEPTED').length;
  return { attempts: builds.length, accepted, firstTry, rejected: reports.filter(r => r.verdict === 'REJECTED').length, total, perAccepted: accepted && total !== null ? total / accepted : null, releases: releases.filter(r => r.action === 'release').length, rollbacks: releases.filter(r => r.action === 'rollback').length };
}

export function dashboard(reports, releases) {
  const s = summary(reports, releases);
  const rows = reports.map(r => {
    const folder = `runs/${r.run}/attempt-${r.attempt}`;
    const gates = r.gates.map(g => `${g.name} ${g.passed ?? '?'}/${g.total}`).join('<br>');
    const review = r.review ? `<br>review: ${r.review.findings.length} зауважень, ${r.review.findings.filter(f => f.status === 'CONFIRMED').length} підтверджено` : '';
    const usd = r.kind === 'build' ? money(r.build?.usd == null || (r.review && r.review.usd == null) ? null : r.build.usd + (r.review?.usd ?? 0)) : '—';
    return `<tr><td>${html(r.started.slice(0, 16).replace('T', ' '))}<br>${html(r.maker)}</td><td><a href="${folder}/candidate.mjs">${r.sha256.slice(0, 12)}</a><br><a href="${folder}/report.json">звіт</a> · <a href="${folder}/change.diff">diff</a></td><td>${gates}${review}</td><td><b class="${r.verdict}">${r.verdict}</b><br>${html(r.reason)}</td><td>${usd}</td></tr>`;
  }).join('\n');
  return `<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>INTAKE-01 · Фабрика</title>
<style>body{font:16px/1.5 system-ui;margin:40px auto;width:min(1080px,92%);color:#1b2420;background:#fbfcfa}h1{font-size:30px;margin:0 0 8px}p{color:#4d5a53;max-width:75ch}div{overflow:auto}table{width:100%;border-collapse:collapse}th,td{text-align:left;vertical-align:top;padding:12px 14px 12px 0;border-bottom:1px solid #d9dfda}a{color:#12603f}.ACCEPTED{color:#12703f}.REJECTED{color:#b3261e}.NOT_EARNED{color:#8a5a00}</style>
<h1>INTAKE-01: ${s.accepted} прийнято, ${s.rejected} відхилено</h1>
<p>Спроб агента: ${s.attempts}, з першої спроби прийнято ${s.firstTry}. Витрати на модель разом із рев’ю та невдалими спробами: ${money(s.total)}. На одну прийняту версію: ${money(s.perAccepted)}. Випусків: ${s.releases}, відкатів: ${s.rollbacks}.</p>
<p>Суми — оцінка Claude Code за тарифами API. За підпискою вони не списуються окремо.</p>
<div><table><tr><th>Запуск (UTC)</th><th>Версія</th><th>Перевірки</th><th>Вердикт</th><th>Модель</th></tr>
${rows}</table></div></html>\n`;
}
