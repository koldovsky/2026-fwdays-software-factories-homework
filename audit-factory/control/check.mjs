// Перевірка кандидата. Вирішує ця програма, а не слова агента.
//   node check.mjs <поточна сторінка> <кандидат .json або .html> <holdout.json> <scope.json>
// scope.json – список ключів, які product owner дозволив і просить змінити.
// Замість holdout.json можна передати «-»: приховані слова тоді не перевіряються, і звіт це каже.
// Код виходу: 0 – ACCEPTED, 1 – REJECTED, 2 – ERROR (збій, а не відмова за правилом).
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { buildPage, checkRecords, holdoutProblems, readRecords } from './checks.mjs';
import { renderProblems } from './render.mjs';

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const error = (reason) => ({ report: { verdict: 'ERROR', reason }, code: 2 });

async function check([baselinePath, candidatePath, holdoutPath, scopePath]) {
  // Holdout завжди називають явно, шляхом або «-»: помилка в шляху не повинна тихо вимикати перевірку.
  if (!scopePath) return error('виклик: check.mjs <поточна сторінка> <кандидат> <holdout.json> <scope.json>');
  const page = await readFile(baselinePath, 'utf8');
  const baseline = readRecords(page);

  const scopeText = await readFile(scopePath, 'utf8');
  const scope = JSON.parse(scopeText);
  const known = new Set(baseline.map(({ key }) => key));
  if (!Array.isArray(scope) || !scope.length || !scope.every((key) => known.has(key))) {
    return error('scope має бути непорожнім списком відомих ключів');
  }

  const holdoutText = holdoutPath === '-' ? null : await readFile(holdoutPath, 'utf8');
  let holdout = {};
  if (holdoutText !== null) {
    try {
      holdout = JSON.parse(holdoutText);
    } catch {
      // Повідомлення JSON.parse цитує вміст файла, тому його не виводимо.
      return error('holdout не читається як JSON');
    }
    const problems = holdoutProblems(holdout, baseline);
    if (problems.length) return error(`holdout: ${problems.join('; ')}`);
  }

  const candidateText = await readFile(candidatePath, 'utf8');
  let candidate = null;
  try {
    candidate = candidatePath.endsWith('.html') ? readRecords(candidateText) : JSON.parse(candidateText);
  } catch {
    // Зіпсований кандидат – це відмова «format», а не збій.
  }

  const errors = checkRecords(baseline, candidate, holdout, scope);
  if (!errors.format) {
    // Сторінка збирається з нашого коду та текстів кандидата: чужий HTML чи JS у неї не потрапляє.
    const render = await renderProblems(buildPage(page, candidate), baseline.length);
    if (render.length) errors.render = render;
  }
  const verdict = Object.keys(errors).length ? 'REJECTED' : 'ACCEPTED';
  const hashes = {
    baseline: sha256(page), candidate: sha256(candidateText), scope: sha256(scopeText),
    holdout: holdoutText === null ? 'немає' : sha256(holdoutText),
  };
  return { report: { verdict, sha256: hashes, errors }, code: verdict === 'ACCEPTED' ? 0 : 1 };
}

const { report, code } = await check(process.argv.slice(2))
  // Без повних шляхів: звіт потрапляє в store, а той – у публічний PR.
  .catch((failure) => error(failure.path ? `${failure.code} ${basename(failure.path)}` : failure.message));
console.log(JSON.stringify(report, null, 2));
process.exitCode = code;
