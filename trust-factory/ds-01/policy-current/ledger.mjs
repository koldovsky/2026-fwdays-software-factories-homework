// Cost of one accepted change (6.3): all spending in a period, failed attempts included, divided by accepted changes.
// Unknown cost stays unknown (never 0); zero accepted changes gives an undefined price.
// Usage: node tests/factory/ledger.mjs [--env .trust-factory/env.json] <attempt-*.json ...>
// Record fields: verdict, candidate_sha, model_cost_usd, review_cost_usd, human_minutes, gate_seconds (null = unknown).
// env.json "cost": { "human_rate_usd_per_hour": n|null, "manual_change_minutes": n|null }
//   turns human minutes into money and gives the baseline: what the same accepted change costs done by hand.
import { readFileSync } from 'node:fs';
const args = process.argv.slice(2);
let cfg = {};
const e = args.indexOf('--env');
if (e >= 0) { cfg = JSON.parse(readFileSync(args[e + 1], 'utf8')).cost ?? {}; args.splice(e, 2); }
const rows = args.map((f) => JSON.parse(readFileSync(f, 'utf8')));
const rate = cfg.human_rate_usd_per_hour ?? null;
let usd = 0, unknown = [], minutes = 0, gateS = 0;
const accepted = new Set();
for (const r of rows) {
  const at = String(r.candidate_sha ?? r.id).slice(0, 7);
  // Required items: a missing field is unknown, exactly like null (never silently 0). ci_cost_usd is optional.
  for (const k of ['model_cost_usd', 'review_cost_usd', 'ci_cost_usd']) {
    if (k === 'ci_cost_usd' && !(k in r)) continue;
    if (r[k] === null || r[k] === undefined) unknown.push(`${k}@${at}`); else usd += r[k];
  }
  if (r.human_minutes === null || r.human_minutes === undefined) unknown.push(`human_minutes@${at}`);
  else { minutes += r.human_minutes; if (rate === null) unknown.push('human_rate_usd_per_hour'); else usd += (r.human_minutes / 60) * rate; }
  gateS += r.gate_seconds ?? 0;
  if (String(r.verdict).startsWith('ACCEPTED')) accepted.add(r.candidate_sha ?? r.id);
}
const n = accepted.size;
const fmt = (x) => +x.toFixed(4);
const u = [...new Set(unknown)];
const price = n === 0 ? 'undefined (0 accepted)'
  : u.length ? `unknown (${u.length} item(s) unknown: ${u.slice(0, 4).join(', ')}${u.length > 4 ? ', ...' : ''}; known part ${fmt(usd)}/${n})`
  : `${fmt(usd / n)} per accepted change`;
console.log(`attempts ${rows.length} · accepted ${n} · known spend ${fmt(usd)} · unknown items ${u.length} · human ${minutes} min · gate ${fmt(gateS / 60)} min · price: ${price}`);
const manual = cfg.manual_change_minutes ?? null;
if (e >= 0) {
  const base = manual !== null && rate !== null ? (manual / 60) * rate : null;
  const verdict = base === null ? 'baseline unknown (set cost.manual_change_minutes and cost.human_rate_usd_per_hour)'
    : n === 0 || u.length ? `baseline ${fmt(base)} per change by hand; factory price not known yet, no comparison`
    : `baseline ${fmt(base)} per change by hand; factory ${fmt(usd / n)}: ${usd / n < base ? 'cheaper' : 'not cheaper'} (${fmt((usd / n / base) * 100)}% of manual)`;
  console.log(verdict);
}
