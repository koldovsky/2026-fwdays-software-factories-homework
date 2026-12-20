import { command } from '../runs/budget.mjs';
import { join, resolve } from 'node:path';
import { inspect } from '../storage/tasks.mjs';
import { ensure } from '../verification/gates.mjs';

// Git for Windows розуміє /dev/null і не приймає шлях пристрою Node.js.
const devNull = '/dev/null';

// Навчальному Git потрібні лише системні шляхи, без токенів, Git/SSH-агентів і користувацьких фільтрів.
export function workspaceEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => /^(path|pathext|systemroot|windir|temp|tmp|comspec)$/i.test(key)));
}

export function git(cwd, args, { input, index, timestamp } = {}) {
  const result = command('git', [
    '-c', 'core.hooksPath=' + devNull, '-c', 'core.autocrlf=false', '-c', 'core.fsmonitor=false',
    '-c', 'credential.helper=',
    ...args,
  ], {
    cwd, input, windowsHide: true, timeout: 60000, maxBuffer: 64 * 1024 * 1024,
    env: {
      ...workspaceEnv(), GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
      GIT_ALLOW_PROTOCOL: 'file', ...(index ? { GIT_INDEX_FILE: index } : {}),
      ...(timestamp ? { GIT_AUTHOR_DATE: timestamp, GIT_COMMITTER_DATE: timestamp } : {}),
    },
  });
  if (result.error) throw result.error;
  ensure(result.status === 0, 'Git ' + args[0] + ' — ' + result.stderr.toString().trim());
  return result.stdout;
}

export function head(dir) {
  return git(dir, ['rev-parse', '--verify', 'HEAD']).toString().trim();
}

export function cloneAt(repository, sha, target) {
  ensure(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha), 'Потрібен повний SHA базового коміту.');
  ensure(inspect(repository)?.isDirectory() && !inspect(target), 'Перевірте джерело та ціль клону.');
  git(repository, ['clone', '--no-local', '--no-checkout', '--no-recurse-submodules',
    '--', resolve(repository), resolve(target)]);
  git(target, ['remote', 'remove', 'origin']);
  ensure(!git(target, ['remote']).length && !inspect(join(target, '.git', 'objects', 'info', 'alternates')),
    'Клон має remote чи спільне сховище об’єктів.');
  const tree = git(target, ['ls-tree', '-r', '-z', sha]).toString().split('\0');
  ensure(tree.every(row => !row || /^100(644|755) blob /.test(row)),
    'Навчальний профіль не підтримує посилання й підмодулі.');
  git(target, ['checkout', '--detach', sha]);
  ensure(head(target) === sha, 'Базовий SHA не збігається.');
}

// Тимчасовий індекс починається з бази, незалежно від staged-змін розробника.
export function binaryPatch(source, baseSha, index) {
  git(source, ['read-tree', baseSha], { index });
  git(source, ['add', '-A', '--', '.'], { index });
  ensure(!git(source, ['ls-files', '--others', '-z'], { index }).length,
    'У джерелі є файли поза знімком Git. Приберіть згенеровані файли перед фіксацією.');
  return git(source, ['diff', '--cached', '--binary', '--full-index', '--no-renames',
    '--no-ext-diff', '--no-textconv', baseSha, '--'], { index });
}
