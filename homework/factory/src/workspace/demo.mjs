import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync, cpSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { git, head } from './git.mjs';
import { folder, save, scan } from './files.mjs';
import { ensure, json } from '../verification/gates.mjs';
import { prepareWorkspace, captureSnapshot, verifySnapshot, cleanupWorkspace, runTests } from './index.mjs';

export function trainingProject(root) {
  const repository = join(root, 'Навчальний проєкт');
  mkdirSync(repository);
  git(repository, ['init', '--initial-branch=main']);
  writeFileSync(join(repository, 'message.txt'), 'Привіт\n');
  writeFileSync(join(repository, 'old.txt'), 'old\n');
  writeFileSync(join(repository, 'icon.bin'), Buffer.from([0, 255, 10, 2]));
  writeFileSync(join(repository, 'message.test.mjs'), [
    "import { readFileSync } from 'node:fs';",
    "import assert from 'node:assert/strict';",
    "assert.ok(readFileSync('message.txt', 'utf8').startsWith('Привіт'));",
    '',
  ].join('\n'));
  git(repository, ['add', '-A']);
  git(repository, ['-c', 'user.name=Factory', '-c', 'user.email=demo@example.invalid',
    'commit', '-m', 'Synthetic baseline']);
  const baseSha = head(repository);
  writeFileSync(join(repository, 'message.txt'), 'Локальну чернетку збережено\n');
  return {
    root, repository, baseSha, testCommand: [process.execPath, '--test', 'message.test.mjs'],
    context: { 'instructions.md': 'Оновити навчальне привітання.' },
  };
}

export function changeExample(dir) {
  writeFileSync(join(dir, 'message.txt'), 'Привіт, світе!\n');
  writeFileSync(join(dir, 'новий файл.txt'), 'новий\r\n');
  writeFileSync(join(dir, 'icon.bin'), Buffer.from([0, 1, 2, 0, 255]));
  unlinkSync(join(dir, 'old.txt'));
}

export async function workspaceDemo() {
  const parent = resolve(tmpdir());
  const root = mkdtempSync(join(parent, 'factory-workspace-'));
  try {
    const project = trainingProject(root);
    const runId = 'RUN-001';
    const ws = prepareWorkspace({ ...project, runId });
    const source = join(root, 'workspaces', runId, 'source');
    const evidence = join(root, 'runs', runId);
    const baseline = JSON.parse(readFileSync(join(evidence, 'baseline.json')));
    ensure(baseline.tests.status === 'PASSED' && readFileSync(join(source, 'message.txt'), 'utf8') === 'Привіт\n',
      'Не підтверджено початковий стан клону.');
    changeExample(source);
    const ref = captureSnapshot(ws, 1);
    const tests = await verifySnapshot(ws, ref, target => {
      ensure(target !== source, 'Для перевірки потрібна незалежна копія.');
      return runTests(target, project.testCommand);
    });
    ensure(tests.status === 'PASSED', 'Тест відновленої версії не пройдено.');
    save(join(evidence, 'restored-tests.json'), json(tests));
    // Оригінал навчального проєкту тимчасовий. Для повторення залишаємо файли його базового коміту.
    save(join(evidence, 'base.zip'), git(project.repository, ['archive', '--format=zip', ws.baseSha]));
    cleanupWorkspace(ws, [ref]);
    ensure(readFileSync(join(project.repository, 'message.txt'), 'utf8') === 'Локальну чернетку збережено\n',
      'Змінено вихідну чернетку.');
    const id = randomUUID();
    const logs = folder(resolve(import.meta.dirname, '../..'), 'logs', true);
    const out = folder(folder(logs, 'workspace', true), id, true);
    cpSync(evidence, out, { recursive: true });
    save(join(out, 'summary.json'), json({
      example: true, ...ref, baselineTests: baseline.tests.status, restoredTests: tests.status,
      originalPreserved: true, workspaceCleaned: true,
    }));
    return [
      'Навчальний Git-клон · базові тести PASSED · ' + ws.baseSha,
      'Знімок відтворено · тести PASSED · SHA-256 ' + ref.candidateHash,
      'Чернетку оригіналу збережено · робочу копію очищено',
      'logs/workspace/' + id + '/summary.json',
    ].join('\n');
  } finally {
    ensure(dirname(root) === parent && root.startsWith(join(parent, 'factory-workspace-')), 'Помилка шляху стенда.');
    folder(parent, basename(root));
    scan(root);
    rmSync(root, { recursive: true, maxRetries: 3 });
  }
}
