// Мутаційна перевірка checker (4.5, 9.3): мутанти будуються з прийнятого коду виконавця,
// кожен вносить один дефект. Очікування: кожен мутант REJECTED, і видно, який шар його спіймав.
//   node mutate.mjs   → runs/mutation/<час>.json
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { digest, evaluate, sources } from './control/evaluate.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const base = readFileSync('target/intake.mjs', 'utf8');
const src = sources();
const MUTANTS = [
  ['ключ склеєно без роздільника', "t.chat_id === event.chat_id && t.message_id === event.message_id",
    "`${t.chat_id}${t.message_id}` === `${event.chat_id}${event.message_id}`"],
  ['ключ без знака chat_id', "t.chat_id === event.chat_id && t.message_id === event.message_id",
    "Math.abs(t.chat_id) === Math.abs(event.chat_id) && t.message_id === event.message_id"],
  ['ключ лише message_id', "t.chat_id === event.chat_id && t.message_id === event.message_id", "t.message_id === event.message_id"],
  ['запис прямо в сховище без rename', "const tmp = join(dirname(storePath), `.${basename(storePath)}.tmp`);", 'const tmp = storePath;'],
  ['дубль оновлює текст заявки', "if (found) return { status: 'duplicate', ticket_id: found.ticket_id };",
    "if (found) { found.text = event.text; const fd0 = openSync(storePath, 'w'); writeSync(fd0, JSON.stringify(store)); closeSync(fd0); return { status: 'duplicate', ticket_id: found.ticket_id }; }"],
  ['ticket_id за порядковим номером', 'do { id = `T-${randomUUID()}`; } while (used.has(id));', 'id = `T-${store.tickets.length + 1}`;']
];
const tmp = mkdtempSync(join(realpathSync(tmpdir()), 'intake-mutants-'));
const results = [];
for (const [name, from, to] of MUTANTS) {
  if (!base.includes(from)) throw new Error(`Мутант «${name}» не застосовується до target/intake.mjs`);
  const code = base.replace(from, to);
  const file = join(tmp, `${digest(code).slice(0, 12)}.mjs`);
  writeFileSync(file, code);
  const r = evaluate(file, src);
  const caught = r.gates.find(g => g.passed !== g.total)?.name ?? null;
  results.push({ name, sha256: digest(code), verdict: r.verdict, caught_by: caught, gates: r.gates.map(g => `${g.name} ${g.passed}/${g.total}`).join(' · '), failures: r.failures });
  console.log(`${r.verdict.padEnd(10)} ${String(caught).padEnd(8)} ${name} · ${results.at(-1).gates}`);
}
// 9.3: вимикаємо шар crash (лише в пам’яті) і дивимося, які мутанти тоді пропущено.
const noCrash = { ...src, cases: { ...src.cases, holdout: src.cases.holdout.filter(c => !c.steps.some(s => s.crash === 'each')) } };
const ablation = results.filter(r => r.caught_by === 'crash').map(r => {
  const v = evaluate(join(tmp, `${r.sha256.slice(0, 12)}.mjs`), noCrash).verdict;
  console.log(`без шару crash: «${r.name}» → ${v}`);
  return { disabled: 'crash', mutant: r.name, verdict_without_layer: v };
});
mkdirSync('runs/mutation', { recursive: true });
const out = `runs/mutation/${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(out, JSON.stringify({ base_sha256: digest(base), contract: src.contract, oracle: src.oracle, checker: src.checker, results, ablation }, null, 2) + '\n');
console.log(out);
if (results.some(r => r.verdict !== 'REJECTED')) process.exitCode = 1;
