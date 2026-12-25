// Незалежне рев'ю: окрема сесія, лише читання, без пояснень автора. Знахідку рушій відтворює сам.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import { inputList, inputs, launch, workspace } from './agent.mjs';
import { execute } from './cases.mjs';
import { readTree } from './hash.mjs';

const KEYS = ['requirement', 'contract', 'oracle'];
const file = ctx => join(ctx.evidence, 'reviews.json');
const list = ctx => existsSync(file(ctx)) ? JSON.parse(readFileSync(file(ctx), 'utf8')) : [];

function parse(text) {
  try {
    const value = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    const ok = ['pass', 'fail'].includes(value.verdict) && Array.isArray(value.findings) &&
      value.findings.every(x => x && 'input' in x && 'expected' in x) && (value.verdict === 'pass') === (value.findings.length === 0);
    return ok ? value : null;
  } catch { return null; }
}

export function review(ctx, run) {
  const saved = list(ctx).findLast(x => x.candidate === run.candidate && KEYS.every(key => x[key] === ctx.hashes[key]));
  if (saved) return { status: saved.status, findings: saved.findings, reviewedAt: saved.at, model: saved.model, usd: 0 };
  if (!ctx.allowModel) return { status: 'ERROR', reason: 'Для цієї версії немає рев\'ю; додайте --review, щоб запустити модель' };

  const cwd = workspace([...inputs(ctx), ...[...readTree(run.dir)].map(([path, bytes]) => [`candidate/${path}`, bytes])]);
  let answer;
  try {
    answer = launch(ctx, {
      cwd, tools: 'Read', model: ctx.contract.models.reviewer, usd: run.usdLeft ?? ctx.contract.limits.usd,
      ms: run.msLeft ?? ctx.contract.limits.minutes * 60000, log: run.log,
      prompt: `Ти незалежний рев'юер. Прочитай вимогу й приклади у файлах: ${inputList(ctx)}. Код: candidate/${ctx.order.entry}. Спробуй спростувати, що функція ${ctx.order.export} виконує вимогу. Вважай знахідкою лише порушення тексту вимоги, для якого є конкретний JSON-вхід. Стиль не оцінюй.
Відповідь: лише JSON {"verdict":"pass"|"fail","findings":[{"input":<вхід>,"expected":<результат за вимогою>,"why":"<правило>"}]}. Для pass список порожній.`
    });
  } finally { rmSync(cwd, { recursive: true, force: true }); }
  const cost = { usd: answer.usd };
  if (answer.error) return { status: 'ERROR', reason: `Рев'юер: ${answer.error}`, ...cost };
  const value = parse(answer.answer);
  if (!value) return { status: 'ERROR', reason: 'Відповідь рев\'юера не відповідає формату', ...cost };

  let findings = [];
  if (value.verdict === 'fail') {
    const check = execute(ctx, run.dir, value.findings.map(x => x.input));
    if (!check.results) return { status: 'ERROR', reason: check.reason, ...cost };
    findings = value.findings.map((x, i) => ({ input: x.input, expected: x.expected, why: String(x.why ?? ''), actual: check.results[i] }))
      .filter(x => x.actual.error || x.actual.mutated || !isDeepStrictEqual(x.actual.value, x.expected));
    if (!findings.length) return { status: 'ERROR', reason: 'Знахідки рев\'юера не відтворилися, потрібна людина', ...cost };
  }
  const status = findings.length ? 'FAIL' : 'PASS';
  mkdirSync(ctx.evidence, { recursive: true });
  const item = { candidate: run.candidate, ...Object.fromEntries(KEYS.map(key => [key, ctx.hashes[key]])), status, findings, model: ctx.contract.models.reviewer, at: new Date().toISOString() };
  writeFileSync(file(ctx), JSON.stringify([...list(ctx), item], null, 2) + '\n');
  return { status, findings, model: item.model, ...cost };
}
