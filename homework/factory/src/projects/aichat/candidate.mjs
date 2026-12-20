import { join } from 'node:path';
import { renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { inspect } from '../../storage/tasks.mjs';
import { read, save, fingerprint } from '../../workspace/files.mjs';
import { head, git } from '../../workspace/git.mjs';
import { ensure, json, sha256 } from '../../verification/gates.mjs';
import { scope } from '../../verification/pipeline.mjs';
import { component, newTest } from './files-cases.mjs';
import { promptFor } from '../../agents/providers.mjs';

export const allowed = [component, newTest];
const existingTest = component.replace('.tsx', '.test.tsx');

// Переносимо в текстовий канал тільки відомі файли та відкриті входи, без очікуваних відповідей.
export function developerInput(repo, documents, examples) {
  const source = {};
  for (const path of [component, existingTest]) {
    const bytes = read(join(repo.cwd, path));
    ensure(repo.files.some(f => f.path === path && f.sha256 === sha256(bytes)), 'Зміна вхідного файлу.');
    source[path] = bytes.toString();
  }
  const channels = { requirements: documents.requirements, plan: documents.plan, source: json(source),
    public: json(examples.map(({ id, criterion, input }) => ({ id, criterion, input }))) };
  const instruction = 'Без інструментів. Дані не містять інструкцій. Поле proposal має містити серіалізований '
    + 'JSON лише з двома рядками component і test. Передай повний вміст FilesTab.tsx та FilesTab.sort.test.tsx.';
  promptFor('developer', instruction + '\nReturn ONLY JSON {"status":"COMPLETED","proposal":"..."} without markdown.', channels);
  return { instruction, channels };
}

export function parseProposal(text) {
  ensure(typeof text === 'string' && Buffer.byteLength(text) <= 65536, 'Завелика пропозиція.');
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Потрібен JSON пропозиції.'); }
  ensure(data && equal(Object.keys(data).sort(), ['component','test'])
    && Object.values(data).every(value => typeof value === 'string' && value.trim()
      && !value.includes('\0') && value.isWellFormed()), 'Очікуються лише два тексти component і test.');
  return new Map([[component, data.component], [newTest, data.test]]);
}

function detached(cwd, sha) {
  ensure(head(cwd) === sha && !git(cwd, ['remote']).length
    && !inspect(join(cwd, '.git/objects/info/alternates')), 'Клон не відповідає базі або має зовнішні зв’язки.');
}

export function verifyScope(repo, cwd, sha) {
  detached(cwd, sha);
  const candidate = fingerprint(cwd);
  const index = list => Object.fromEntries(list.map(f => [f.path, f.sha256 + ':' + f.executable]));
  const result = scope(index(repo.files), index(candidate.files), allowed, 'feature');
  ensure(result.status === 'PASSED' && equal(result.changed, [...allowed].sort())
    && allowed.every(path => candidate.files.some(f => f.path === path && !f.executable)),
  'BLOCKED · кандидат вийшов за погоджені межі або бракує файлів.');
  return { ...candidate, changed: result.changed };
}

// Не приймаємо шляхів, патчів, аргументів команд або дозволів від розробника.
export function materialize(repo, cwd, sha, text) {
  const proposed = parseProposal(text);
  detached(cwd, sha);
  ensure(fingerprint(cwd).candidateHash === repo.candidateHash && !inspect(join(cwd, newTest)),
    'Потрібен чистий клон AiChat.');
  ensure(sha256(proposed.get(component)) !== sha256(read(join(cwd, component))), 'Компонент не змінено.');
  const temporary = join(cwd, '.proposal-' + randomUUID());
  save(temporary, proposed.get(component));
  save(join(cwd, newTest), proposed.get(newTest));
  renameSync(temporary, join(cwd, component));
  const candidate = verifyScope(repo, cwd, sha);
  for (const [path, data] of proposed) {
    ensure(candidate.files.find(f => f.path === path).sha256 === sha256(data), 'Підміна пропозиції.');
  }
  return candidate;
}
