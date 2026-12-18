// Read-only dashboard (6.4): accepted, rejected and blocked attempts with time, from the run records and events.
// Usage: node tests/factory/dashboard.mjs <runs-dir> <out.html>
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const [dir, out] = process.argv.slice(2);
const tasks = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  .filter((t) => existsSync(join(dir, t, 'events.jsonl')) || readdirSync(join(dir, t)).some((f) => f.startsWith('attempt-')));
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
let rows = '', events = '', tally = { ACCEPTED_BY_GATE: 0, REJECTED: 0, BLOCKED: 0 };
for (const t of tasks) {
  for (const f of readdirSync(join(dir, t)).filter((f) => /^attempt-\d+\.json$/.test(f)).sort()) {
    const r = JSON.parse(readFileSync(join(dir, t, f), 'utf8'));
    tally[r.verdict] = (tally[r.verdict] ?? 0) + 1;
    const secs = r.started && r.finished ? (Date.parse(r.finished) - Date.parse(r.started)) / 1000 : '';
    rows += `<tr><td>${esc(t)}</td><td>${r.attempt}</td><td><code>${esc(r.candidate_sha?.slice(0, 7))}</code></td><td class="${esc(r.verdict)}">${esc(r.verdict)}</td><td>${esc(r.design)}</td><td>${secs}s</td><td>${r.model_cost_usd ?? 'н/д'}</td><td>${esc(r.reason ?? r.gate)}</td></tr>`;
  }
  const ev = join(dir, t, 'events.jsonl');
  if (existsSync(ev)) for (const l of readFileSync(ev, 'utf8').trim().split('\n').slice(-14)) {
    const e = JSON.parse(l);
    events += `<tr><td>${esc(e.ts)}</td><td>${esc(e.run)}</td><td>${esc(e.role)}</td><td>${esc(e.stage)}</td><td class="${esc(e.status)}">${esc(e.status)}</td><td><code>${esc(e.sha?.slice(0, 7))}</code></td><td>${esc(e.detail)}</td></tr>`;
  }
}
writeFileSync(out, `<!doctype html><meta charset="utf-8"><title>Trust Factory runs</title><style>body{font:14px system-ui;background:#0b0f17;color:#e4e4e7;padding:24px}table{border-collapse:collapse;width:100%;margin:12px 0 28px}td,th{border-bottom:1px solid #334155;padding:6px 8px;text-align:left;vertical-align:top}th{color:#94a3b8}.ACCEPTED_BY_GATE,.OK,.ADMITTED,.LINKED{color:#4ade80}.REJECTED,.REFUSED,.BROKEN{color:#f87171}.BLOCKED{color:#fbbf24}h1{font-size:22px}.k{display:inline-block;margin-right:24px;font-size:18px}</style>
<h1>Trust Factory · runs (read-only)</h1><div><span class="k ACCEPTED_BY_GATE">accepted ${tally.ACCEPTED_BY_GATE}</span><span class="k REJECTED">rejected ${tally.REJECTED}</span><span class="k BLOCKED">blocked ${tally.BLOCKED}</span></div>
<h2>Attempts</h2><table><tr><th>task</th><th>#</th><th>SHA</th><th>verdict</th><th>design</th><th>time</th><th>cost $</th><th>reason</th></tr>${rows}</table>
<h2>Last events</h2><table><tr><th>time</th><th>run</th><th>role</th><th>stage</th><th>status</th><th>SHA</th><th>detail</th></tr>${events}</table>`);
console.log(`dashboard: ${out} (${Object.entries(tally).map(([k, v]) => k + ' ' + v).join(', ')})`);
