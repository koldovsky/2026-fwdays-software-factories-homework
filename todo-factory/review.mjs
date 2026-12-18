// Незалежний ревьюер: окремий агент з чистим контекстом бачить лише task.md, код і патч.
// Його зауваження зараховується, тільки якщо відтворюється запуском. Запуск:
//   node review.mjs <назва> <база.mjs> <кандидат.mjs>
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runScenario, validScenario } from './control/evaluate.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const [name, base, candidate] = process.argv.slice(2);
if (!name || !base || !candidate) throw new Error('node review.mjs <name> <base.mjs> <candidate.mjs>');

const workspace = mkdtempSync(join(tmpdir(), 'todo-reviewer-'));
copyFileSync('target/task.md', join(workspace, 'task.md'));
copyFileSync(candidate, join(workspace, 'candidate.mjs'));
writeFileSync(join(workspace, 'patch.diff'), spawnSync('diff', ['-u', base, candidate], { encoding: 'utf8' }).stdout);

const prompt = `Ти незалежний рев'юер. У теці: task.md (вимоги), patch.diff (зміна) і candidate.mjs (код після зміни). Ти не бачив, як автор це писав.
Знайди відхилення коду від вимог task.md. Не вигадуй: кожне твердження має бути відтворюваним.
Наприкінці виведи ОДИН JSON-об'єкт і більше нічого після нього:
{"verdict":"APPROVE"|"REJECT","summary":"одне речення","repro":{"name":"...","steps":[{"user":"alice","method":"GET","path":"/tasks","body":{},"expect":{"status":200,"json":[],"empty":false}}]}}
repro потрібен лише для REJECT. Це послідовність HTTP-кроків на ЧИСТОМУ сервері (id починаються з 1). У кожному кроці "expect" описує, що має повернути сервер ЗА task.md (status обов'язковий; json і empty за потреби). Поля user, body, raw необов'язкові.`;
const run = spawnSync('claude', ['-p', prompt, '--output-format', 'json', '--allowedTools', 'Read', '--permission-mode', 'dontAsk'],
  { cwd: workspace, encoding: 'utf8', timeout: 400000, maxBuffer: 16 * 1024 * 1024 });
let out = {};
try { out = JSON.parse(run.stdout); } catch { /* keep empty */ }
const text = out.result ?? '';
let review = null;
try { review = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { /* unparsable */ }

const result = { name, candidate, usd: out.total_cost_usd ?? null, reviewer_verdict: review?.verdict ?? 'UNPARSABLE', summary: review?.summary ?? null, repro: review?.repro ?? null };
if (review?.verdict === 'REJECT' && validScenario(review.repro)) {
  // Відтворення: на кандидаті й на еталонній виправленій версії (еталон є лише в цьому навчальному стенді).
  result.reproduced_on_candidate = (await runScenario(resolve(candidate), review.repro)) === 'fail';
  result.passes_on_reference = (await runScenario(resolve('control/fixed.mjs'), review.repro)) === 'pass';
  result.outcome = result.reproduced_on_candidate && result.passes_on_reference ? 'DEFECT_CONFIRMED'
    : result.reproduced_on_candidate ? 'REPRO_FAILS_ON_REFERENCE_TOO (needs human)' : 'NOT_REPRODUCED_IGNORED';
} else {
  result.outcome = review?.verdict === 'APPROVE' ? 'APPROVED_NO_FINDINGS' : 'REJECT_WITHOUT_VALID_REPRO_IGNORED';
}
mkdirSync('evidence/review', { recursive: true });
writeFileSync(`evidence/review/${name}.json`, JSON.stringify(result, null, 2));
console.log(JSON.stringify({ name, verdict: result.reviewer_verdict, outcome: result.outcome, usd: result.usd, summary: result.summary }, null, 1));
