import { mkdtempSync, rmSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { git, cloneAt } from '../workspace/git.mjs';
import { scan } from '../workspace/files.mjs';
import { applySnapshot } from '../workspace/index.mjs';
import { directory } from '../verification/control.mjs';
import { ensure } from '../verification/gates.mjs';
import { inspect } from '../storage/tasks.mjs';

const text = (repo, args, opts) => git(repo, args, opts).toString().trim();
export const identity = ['-c', 'user.name=Factory Lab', '-c', 'user.email=lab@example.invalid'];
export const branchFor = id => 'factory/' + id.toLowerCase();

export function temporary(fn) {
  const parent = resolve(tmpdir());
  const path = mkdtempSync(join(parent, 'factory-integration-'));
  function release() {
    ensure(dirname(path) === parent && inspect(path)?.isDirectory(), 'Невідома тимчасова тека.');
    scan(path);
    rmSync(path, { recursive: true, maxRetries: 3 });
  }
  let value;
  try { value = fn(path); }
  catch (error) { release(); throw error; }
  if (value instanceof Promise) return value.finally(release);
  release();
  return value;
}

function ref(repo, branch) {
  return text(repo, ['for-each-ref', '--format=%(objectname)', 'refs/heads/' + branch]) || null;
}

// Немає параметра URL чи вибору репозиторію з CLI. Git отримує лише локальний шлях стенда.
export function localGit(id, allowInit) {
  const parent = directory(['logs', 'integration', id], allowInit);
  const remote = join(parent, 'origin');
  const branch = branchFor(id);
  if (!inspect(remote) && !allowInit) throw new Error('Зник тестовий репозиторій.');
  function checkRepo() {
    ensure(inspect(remote)?.isDirectory() && text(remote, ['rev-parse', '--is-bare-repository']) === 'true'
      && !text(remote, ['remote']), 'Потрібне незалежне локальне сховище.');
  }
  function refs() {
    checkRepo();
    return { base: ref(remote, 'main'), head: ref(remote, branch) };
  }
  function prepare({ ref: snapshot, patch, run, binding }, parentHead, use) {
    return temporary(temp => {
      const source = join(temp, 'source');
      const base = binding.baseSha;
      cloneAt(directory(['logs', 'training', run.runId]), base, source);
      applySnapshot(source, patch, snapshot);
      const tree = text(source, ['write-tree']);
      ensure(tree !== text(source, ['rev-parse', base + '^{tree}']), 'Порожня зміна.');
      if (!inspect(remote)) {
        ensure(allowInit && !parentHead, 'Втрачено гілку.');
        const staging = mkdtempSync(join(parent, 'init-'));
        git(staging, ['init', '--bare', '--initial-branch=main']);
        git(source, ['push', '--no-verify', staging, base + ':refs/heads/main']);
        renameSync(staging, remote);
      }
      const current = refs();
      ensure(current.base === base, 'База змінилася. Повторіть перевірки та G8.');
      if (parentHead) {
        ensure(/^[a-f0-9]{40}$/.test(parentHead), 'Некоректний попередній SHA.');
        git(source, ['fetch', '--no-tags', remote, 'refs/heads/' + branch]);
        git(source, ['merge-base', '--is-ancestor', base, parentHead]);
      }
      const head = text(source, [...identity, 'commit-tree', tree, '-p', parentHead ?? base,
        '-m', id + ' · ' + run.runId + ' · ' + binding.candidateHash], { timestamp: run.finishedAt });
      ensure(current.head === parentHead || current.head === head, 'Гілка містить інший SHA. Повторіть перевірки.');
      const target = { branch, head, tree, base, parentHead, evidenceHash: binding.evidenceHash };
      return use(target, () => {
        const before = refs();
        ensure(before.base === base && (before.head === parentHead || before.head === head), 'База або гілка змінилася.');
        if (before.head !== head) git(source, ['push', '--no-verify', remote, head + ':refs/heads/' + branch]);
        verify(target);
      });
    });
  }
  function verify(target, mergeSha) {
    const current = refs();
    ensure(target.branch === branch && current.head === target.head
      && text(remote, ['rev-parse', target.head + '^{tree}']) === target.tree, 'Змінився SHA гілки PR.');
    if (!mergeSha) {
      ensure(current.base === target.base, 'База змінилася. Повторіть перевірки та G8.');
      return;
    }
    ensure(/^[a-f0-9]{40}$/.test(mergeSha) && current.base === mergeSha
      && text(remote, ['show', '-s', '--format=%P', mergeSha]) === target.base + ' ' + target.head
      && text(remote, ['rev-parse', mergeSha + '^{tree}']) === target.tree,
    'Git не підтвердив злиття погодженого SHA.');
  }
  return { prepare, verify };
}
