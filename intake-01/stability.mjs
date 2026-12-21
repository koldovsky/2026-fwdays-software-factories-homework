// 7.3: нестабільність перевірки на незміненому коді — N повторів для відомого дефекту й прийнятого кандидата.
//   node stability.mjs [N=10]   → runs/stability/<час>.json
import { mkdirSync, realpathSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { digest, evaluate, sources } from './control/evaluate.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const n = Number(process.argv[2] || 10), src = sources();
const summary = {};
for (const file of ['control/naive.mjs', 'target/intake.mjs']) {
  const runs = Array.from({ length: n }, () => { const t = performance.now(); const r = evaluate(realpathSync(file), src);
    return { verdict: r.verdict, gates: r.gates.map(g => `${g.name} ${g.passed}/${g.total}`).join(' · '), ms: Math.round(performance.now() - t) }; });
  const outcomes = [...new Set(runs.map(r => `${r.verdict} · ${r.gates}`))];
  const ms = runs.map(r => r.ms).sort((a, b) => a - b);
  summary[file] = { sha256: digest(readFileSync(file)), runs: n, distinct_outcomes: outcomes, flaky: outcomes.length > 1, ms_min: ms[0], ms_median: ms[n >> 1], ms_max: ms.at(-1) };
  console.log(file, outcomes.length > 1 ? 'FLAKY' : 'stable', outcomes.join(' | '), `${ms[0]}–${ms.at(-1)} ms`);
}
mkdirSync('runs/stability', { recursive: true });
const out = `runs/stability/${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(out, JSON.stringify({ node: process.version, checker: src.checker, oracle: src.oracle, summary }, null, 2) + '\n');
console.log(out);
