#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadContext } from './engine/context.mjs';
import { approveCandidate, approveRequirement, requirementApproved } from './engine/approvals.mjs';
import { build } from './engine/build.mjs';
import { evaluate } from './engine/evaluate.mjs';
import { probe } from './engine/agent.mjs';
import { review } from './engine/review.mjs';
import { hashDir } from './engine/hash.mjs';

const USAGE = `node factory.mjs <команда>
  status                         хеші, погодження й останні запуски
  approve-order --by "Ім'я"      людина погоджує вимогу разом із контрактом
  probe                          перевірити ізоляцію агента (викликає модель)
  build                          запустити агента й приймання (викликає модель)
  check <тека> [--review]        перевірити готового кандидата; без --review модель не викликається
  review <тека>                  лише незалежне рев'ю (викликає модель)
  approve <хеш> --by "Ім'я"      людина погоджує кандидата, який на неї чекає`;
const money = usd => usd === null || usd === undefined ? 'н/д' : `$${usd.toFixed(4)}`;
const usage = message => { console.error(message ? `${message}\n\n${USAGE}` : USAGE); process.exit(2); };

let values, positionals;
try { ({ values, positionals } = parseArgs({ allowPositionals: true, options: { by: { type: 'string' }, review: { type: 'boolean' } } })); } catch (error) { usage(error.message); }
const [command, target] = positionals;

function print(report) {
  console.log(`${report.verdict} · ризик ${report.risk} · кандидат ${report.candidate.slice(0, 12)} · контракт ${report.contract.slice(0, 12)}`);
  for (const x of report.checks) console.log(`  ${x.status.padEnd(5)} ${x.name}${x.total ? ` ${x.passed ?? '?'}/${x.total}` : ''}${x.rules ? ` · порушено: ${x.rules.join(', ')}` : ''}${x.reason ? ` · ${x.reason}` : ''}`);
  if (report.reason) console.log(`  ${report.reason}`);
  console.log(`  звіт: runs/${report.id}/report.json · реліз: рішення людини`);
}
const load = () => loadContext(import.meta.dirname);
const folder = () => target && existsSync(target) ? resolve(target) : usage('Вкажіть теку кандидата');

try {
  if (command === 'status') {
    const ctx = load();
    for (const [name, key] of [['вимога', 'requirement'], ['контракт', 'contract'], ['приклади', 'oracle'], ['рушій', 'engine']]) console.log(`${name.padEnd(9)} ${ctx.hashes[key].slice(0, 12)}`);
    console.log(`погодження вимоги: ${requirementApproved(ctx) ? 'діє' : 'немає для цієї версії'}`);
    const runs = existsSync(ctx.runs) ? readdirSync(ctx.runs).flatMap(id => ['report.json', 'build.json'].map(x => join(ctx.runs, id, x)).filter(existsSync)).map(x => JSON.parse(readFileSync(x, 'utf8'))) : [];
    for (const x of runs.sort((a, b) => a.started < b.started ? -1 : 1).slice(-10))
      console.log(`${x.started.slice(0, 19)}  ${(x.verdict ?? x.status).padEnd(13)} ${x.candidate ? `перевірка ${x.candidate.slice(0, 12)}` : `запуск, спроб: ${x.attempts.length}`}  ${money(x.usd)}`);
  } else if (command === 'approve-order') {
    if (!values.by) usage('Потрібно --by "Ім\'я"');
    const item = approveRequirement(load(), values.by);
    console.log(`Погоджено вимогу ${item.requirement.slice(0, 12)} і контракт ${item.contract.slice(0, 12)}: ${item.by}`);
  } else if (command === 'approve') {
    if (!values.by || !target) usage('Потрібні хеш кандидата і --by "Ім\'я"');
    const item = approveCandidate(load(), target, values.by);
    console.log(`Погоджено кандидата ${item.candidate.slice(0, 12)}: ${item.by}. Повторіть check для цієї версії.`);
  } else if (command === 'probe') {
    const result = probe(load());
    console.log(`${result.status} · ${result.reason} · ${money(result.usd)}`);
    if (result.status !== 'DENIED') process.exitCode = 1;
  } else if (command === 'build') {
    const ctx = Object.assign(load(), { allowModel: true });
    const result = await build(ctx, line => console.log(line));
    for (const x of result.attempts.filter(x => x.report)) print(JSON.parse(readFileSync(join(ctx.runs, x.report, 'report.json'), 'utf8')));
    console.log(`Витрати: ${money(result.usd)} · runs/${result.id}/build.json`);
    const last = result.attempts.at(-1);
    if (result.status === 'WAITING_HUMAN') console.log(`Кандидат: runs/${last.report}/candidate\nХеш для погодження: ${last.candidate}`);
    if (!['ACCEPTED', 'WAITING_HUMAN'].includes(result.status)) process.exitCode = 1;
  } else if (command === 'check') {
    const report = await evaluate(Object.assign(load(), { allowModel: values.review }), folder());
    print(report);
    if (report.verdict !== 'ACCEPTED') process.exitCode = 1;
  } else if (command === 'review') {
    const dir = folder();
    const ctx = Object.assign(load(), { allowModel: true });
    const log = join(ctx.runs, `review-${new Date().toISOString().replace(/[:.]/g, '-')}`, 'review.jsonl');
    const result = review(ctx, { dir, candidate: hashDir(dir), log });
    console.log(JSON.stringify(result, null, 2));
    if (result.status !== 'PASS') process.exitCode = 1;
  } else usage();
} catch (error) { console.error(error.message); process.exitCode = 1; }
